import { randomUUID } from "node:crypto";
import { isWorkspaceOwner } from "../local-host/client-context";
import type { ActiveLibraryHost } from "../../shared/contracts/active-library.contract";
import { BASIC_CAPABILITIES } from "../../shared/contracts/background-analysis.contract";
import type {
  BackgroundScope,
  BackgroundConfig,
  BackgroundConfigCommit,
  BackgroundDecision,
  BackgroundView,
  BackgroundSnapshot,
} from "../../shared/contracts/background-analysis.contract";
import type { VisualAdmission } from "../visual-ai/visual-admission";
import {
  evaluateBackgroundReadiness,
  withinDailyBudget,
  type BackgroundTelemetry,
} from "./background-resource-policy";
import type {
  BackgroundExecutionPrepare,
  BackgroundExecutionConfiguration,
  BackgroundExecutionRule,
  BackgroundRecoveryDecision,
} from "../../shared/contracts/background-analysis.contract";
import {
  basicMessage,
  type createBasicAnalysisController,
} from "./basic-analysis-controller";

const capabilityNames = { tags: "标签", caption: "短描述", ocr: "OCR" };

function describeRule(rule: BackgroundExecutionRule) {
  const where = rule.location === "external" ? "外部服务" : "本机";
  return `${capabilityNames[rule.capability]} · ${where} · ${rule.backendId} / ${rule.model}`;
}

export function createBackgroundAnalysisController(deps: {
  host: ActiveLibraryHost;
  admission: VisualAdmission;
  telemetry(): BackgroundTelemetry;
  visuals: { suspendAndDrain(): Promise<void>; resume(): void };
  holdOcr(): () => void;
  basic?: ReturnType<typeof createBasicAnalysisController>;
  flush?(scope: BackgroundScope): Promise<unknown>;
  now?: () => number;
}) {
  const plans = new Map<
      string,
      { owner: string; expires: number; input: BackgroundConfigCommit }
    >(),
    owners = new Map<string, number>(),
    active = new Map<string, { owner: string; abort: AbortController }>();
  let epoch = 0;
  const now = deps.now ?? (() => performance.now());
  const stamp = (owner: string) => ({
    epoch,
    ownerVersion: owners.get(owner) ?? 0,
  });
  const fence = async (
    owner: string,
    s: ReturnType<typeof stamp>,
    scope: BackgroundScope,
    session: string,
  ) => {
    const current = await deps.host.readVisualSession(scope);
    if (
      epoch !== s.epoch ||
      s.ownerVersion !== (owners.get(owner) ?? 0) ||
      current.sessionToken !== session
    )
      throw Error("BACKGROUND_SCOPE_EXPIRED");
  };
  const executionPlans = new Map<
    string,
    { owner: string; expires: number; input: BackgroundExecutionConfiguration }
  >();
  let suspended = false,
    scheduled: ReturnType<typeof setTimeout> | undefined,
    work: Promise<void> | undefined,
    workAbort: AbortController | undefined,
    round = 0;
  const project = async (
    owner: string,
    s: BackgroundSnapshot,
    scope: BackgroundScope,
  ): Promise<BackgroundView> => {
    const resource = evaluateBackgroundReadiness(
        deps.telemetry(),
        null,
        performance.now(),
      ),
      execution = await deps.host.readBackgroundExecution(scope),
      capabilityReadiness = [];
    for (const capability of BASIC_CAPABILITIES) {
      const rule = execution.policy.rules.find(
        (r) => r.capability === capability,
      );
      let status: { ready: boolean; reason: string };
      if (!rule?.enabled || !deps.basic)
        status = { ready: false, reason: "尚未建立该能力的持续执行规则。" };
      else if (!execution.policy.enabled || !s.policy.enabled || !s.policy.capabilities[capability])
        status = { ready: false, reason: "当前计划或执行规则已暂停。" };
      else if (!withinDailyBudget(rule, execution))
        status = { ready: false, reason: "每项需预留 2 次外部调用，今日剩余额度不足。" };
      else
        status = await deps.basic.readiness(rule);
      capabilityReadiness.push({ capability, ...status });
    }
    const status = deps.admission.resourceStatus();
    return {
      ...s,
      execution,
      capabilityReadiness,
      dispatchAvailable: capabilityReadiness.some(r => r.ready),
      canConfigure: isWorkspaceOwner(owner),
      resourceReasons: [...(status.reason ? [status.reason] : [])],
      availableMemoryMiB: resource.availableMemoryMiB,
    };
  };
  const enqueue = (ms = 2000) => {
    clearTimeout(scheduled);
    if (!suspended && deps.basic) {
      scheduled = setTimeout(() => {
        scheduled = undefined;
        void tick();
      }, ms);
      scheduled.unref?.();
    }
  };
  const tick = () => {
    if (work) return work;
    if (suspended || !deps.basic) return Promise.resolve();
    if (active.size) {
      enqueue();
      return Promise.resolve();
    }
    const current = deps.host.inspect();
    if (current.state !== "ready" || !current.identity || !current.generation) {
      enqueue();
      return Promise.resolve();
    }
    const scope = {
        libraryIdentity: current.identity,
        generation: current.generation,
      },
      version = epoch,
      abort = new AbortController();
    workAbort = abort;
    work = (async () => {
      await deps.flush?.(scope);
      const session = await deps.host.readVisualSession(scope),
        snapshot = await deps.host.readBackgroundExecution(scope);
      if (version !== epoch || !snapshot.policy.enabled) return;
      if (deps.admission.resourceStatus().reason) return;
      for (let n = 0; n < 3; n++) {
        const cap = BASIC_CAPABILITIES[round++ % 3],
          rule = snapshot.policy.rules.find((r) => r.capability === cap);
        if (
          !rule?.enabled ||
          !withinDailyBudget(rule, snapshot) ||
          !(await deps.basic!.readiness(rule)).ready
        )
          continue;
        abort.signal.throwIfAborted();
        const claim = await deps.host.claimBackgroundExecution({
          ...scope,
          sessionToken: session.sessionToken,
          capability: cap,
        });
        if (!claim) continue;
        try {
          await deps.basic!.runBackground(claim, abort.signal);
        } catch (e) {
          try {
            await deps.host.finishBackgroundExecution(
              claim,
              e instanceof Error && /UNKNOWN|UNCONFIRMED/.test(e.message)
                ? "unknown"
                : abort.signal.aborted
                  ? "cancelled"
                  : e instanceof Error &&
                      /BUSY|ADMISSION|MEMORY_WAIT|COOLDOWN/.test(e.message)
                    ? "deferred"
                    : "failed",
            );
          } catch {}
        }
        break;
      }
    })()
      .catch(() => {})
      .finally(() => {
        work = undefined;
        if (workAbort === abort) workAbort = undefined;
        enqueue();
      });
    return work;
  };
  enqueue();
  return {
    async read(owner: string, scope: BackgroundScope) {
      const token = stamp(owner),
        s = await deps.host.readBackgroundAnalysis(scope);
      await fence(owner, token, scope, s.sessionToken);
      return project(owner, s, scope);
    },
    async prepareExecution(owner: string, input: BackgroundExecutionPrepare) {
      if (
        !isWorkspaceOwner(owner) ||
        !input ||
        Object.keys(input).some(
          (k) =>
            ![
              "libraryIdentity",
              "generation",
              "sessionToken",
              "enabled",
              "capabilities",
              "backendId",
              "model",
              "dailyCallLimit",
              "expectedPlanRevision",
              "expectedRevision",
            ].includes(k),
        ) ||
        typeof input.enabled !== "boolean" ||
        !Number.isSafeInteger(input.dailyCallLimit) ||
        input.dailyCallLimit < 1 ||
        input.dailyCallLimit > 1000 ||
        !input.capabilities ||
        Object.keys(input.capabilities).length !== 3 ||
        BASIC_CAPABILITIES.some(
          (c) => typeof input.capabilities[c] !== "boolean",
        )
      )
        throw Error("BACKGROUND_INPUT_INVALID");
      const token = stamp(owner),
        s = await deps.host.readBackgroundAnalysis(input),
        existing = await deps.host.readBackgroundExecution(input);
      if (input.sessionToken !== s.sessionToken)
        throw Error("BACKGROUND_SCOPE_EXPIRED");
      if (existing.policy.revision !== input.expectedRevision || s.policy.revision !== input.expectedPlanRevision)
        throw Error("BACKGROUND_CONFLICT");
      if (!input.enabled && !existing.policy.enabled)
        throw Error("BACKGROUND_CONFLICT");
      if (input.enabled && !BASIC_CAPABILITIES.some(c => input.capabilities[c]))
        throw Error("BACKGROUND_INPUT_INVALID");
      if (input.enabled && (input.capabilities.tags || input.capabilities.caption) &&
          (typeof input.backendId !== "string" || !input.backendId.trim() ||
           typeof input.model !== "string" || !input.model.trim()))
        throw Error("BACKGROUND_INPUT_INVALID");
      const rules: BackgroundExecutionRule[] = input.enabled ? [] : existing.policy.rules;
      const dailyCallLimit = input.enabled ? input.dailyCallLimit : existing.policy.dailyCallLimit;
      for (const capability of input.enabled ? BASIC_CAPABILITIES : []) {
        const enabled = input.capabilities[capability];
        if (enabled) {
          if (!deps.basic) throw Error("BASIC_MODEL_UNAVAILABLE");
          const rule = await deps.basic.resolveRule(
            capability,
            input.backendId,
            input.model,
          );
          rules.push(rule);
        } else
          rules.push({
            capability,
            enabled: false,
            backendId: "",
            model: "",
            bindingSha256: "0".repeat(64),
            location: "local",
            recipe:
              capability === "tags"
                ? "independent-tags-v1"
                : capability === "caption"
                  ? "caption-v1"
                  : "rapidocr-onnxruntime-1.4.4",
          });
      }
      await fence(owner, token, input, s.sessionToken);
      const receipt = randomUUID();
      for (const [id, p] of executionPlans)
        if (p.owner === owner || p.expires < now()) executionPlans.delete(id);
      executionPlans.set(receipt, {
        owner,
        expires: now() + 300000,
        input: {
          libraryIdentity: input.libraryIdentity,
          generation: input.generation,
          sessionToken: s.sessionToken,
          expectedRevision: input.expectedRevision,
          expectedPlanRevision: input.expectedPlanRevision,
          allowUpgrade: true,
          policy: {
            enabled: input.enabled,
            dailyCallLimit,
            rules,
          },
        },
      });
      return {
        receipt,
        requiresUpgrade: s.schemaVersion < 14,
        notice:
          (s.schemaVersion < 14 ? "将备份并升级至 v14；旧版不能打开。\n" : "") +
          (input.enabled
            ? "仅处理启用后新入库的适用素材以及此前明确保存的计划。规则在重开库后继续生效，每次执行仍复核新会话、模型与资源。不会整库回填或生成反推提示词。\n" +
              rules.filter(r => r.enabled).map(describeRule).join("\n") +
              (rules.some(r => r.enabled && r.location === "external")
                ? `\n将发送受控预览到外部服务。每天最多预留 ${dailyCallLimit} 次调用，每项预留 2 次。可能计费，取消后远端仍可能完成计算。`
                : "\n所选能力只在本机处理。")
            : "暂停收集新计划与派发任务，并取消本次正在执行的后台任务。保留原有服务、模型、调用上限、结果和待核对记录。"),
      };
    },
    async confirmExecution(owner: string, receipt: string) {
      const p = executionPlans.get(receipt);
      if (!p || p.owner !== owner || p.expires < now() || active.size)
        throw Error("BACKGROUND_SCOPE_EXPIRED");
      const token = stamp(owner),
        id = randomUUID(),
        abort = new AbortController();
      active.set(id, { owner, abort });
      executionPlans.delete(receipt);
      workAbort?.abort();
      let release: (() => void) | undefined,
        ocrRelease: (() => void) | undefined;
      try {
        await work;
        abort.signal.throwIfAborted();
        await fence(owner, token, p.input, p.input.sessionToken);
        const s = await deps.host.readBackgroundAnalysis(p.input);
        if (s.schemaVersion < 14) {
          ocrRelease = deps.holdOcr();
          release = deps.admission.hold();
          await deps.visuals.suspendAndDrain();
        }
        if (p.input.policy.enabled) {
          if (!deps.basic) throw Error("BASIC_MODEL_UNAVAILABLE");
          for (const rule of p.input.policy.rules)
            if (rule.enabled) await deps.basic.verifyBinding(rule);
          await fence(owner, token, p.input, p.input.sessionToken);
        }
        abort.signal.throwIfAborted();
        await deps.host.configureBackgroundExecution(p.input, abort.signal);
        await fence(owner, token, p.input, p.input.sessionToken);
        enqueue(0);
        return project(
          owner,
          await deps.host.readBackgroundAnalysis(p.input),
          p.input,
        );
      } finally {
        try {
          if (release && deps.host.inspect().state === "ready") {
            const current = await deps.host.readVisualSession(p.input);
            if (current.sessionToken === p.input.sessionToken)
              deps.visuals.resume();
          }
        } finally {
          ocrRelease?.();
          release?.();
          active.delete(id);
        }
      }
    },
    async recover(owner: string, input: BackgroundRecoveryDecision) {
      if (
        !isWorkspaceOwner(owner) ||
        !input ||
        Object.keys(input).some(
          (k) =>
            ![
              "libraryIdentity",
              "generation",
              "assetId",
              "sessionToken",
              "intentId",
              "attemptId",
              "action",
              ...(input.action === "rerun" ? ["expectedRevision", "expectedPlanRevision"] : []),
            ].includes(k),
        )
      )
        throw Error("BACKGROUND_INPUT_INVALID");
      await deps.host.recoverBackgroundExecution(input);
      enqueue(0);
      return project(
        owner,
        await deps.host.readBackgroundAnalysis(input),
        input,
      );
    },
    async prepare(owner: string, input: BackgroundConfig) {
      if (
        !isWorkspaceOwner(owner) ||
        !input ||
        Object.keys(input).some(
          (k) =>
            ![
              "libraryIdentity",
              "generation",
              "sessionToken",
              "enabled",
              "capabilities",
              "expectedRevision",
            ].includes(k),
        )
      )
        throw Error("BACKGROUND_INPUT_INVALID");
      if (
        typeof input.enabled !== "boolean" ||
        !Number.isSafeInteger(input.expectedRevision) ||
        input.expectedRevision < 0 ||
        input.expectedRevision >= Number.MAX_SAFE_INTEGER ||
        !input.capabilities ||
        Object.keys(input.capabilities).length !== 3 ||
        BASIC_CAPABILITIES.some(
          (c) => typeof input.capabilities[c] !== "boolean",
        )
      )
        throw Error("BACKGROUND_INPUT_INVALID");
      const token = stamp(owner),
        s = await deps.host.readBackgroundAnalysis(input),
        execution = await deps.host.readBackgroundExecution(input);
      await fence(owner, token, input, s.sessionToken);
      if (input.sessionToken !== s.sessionToken)
        throw Error("BACKGROUND_SCOPE_EXPIRED");
      if (input.expectedRevision !== s.policy.revision)
        throw Error("BACKGROUND_CONFLICT");
      const applicable = execution.policy.enabled && input.enabled
        ? execution.policy.rules.filter(r => r.enabled && input.capabilities[r.capability])
        : [];
      for (const [id, p] of plans)
        if (p.owner === owner || p.expires < now()) plans.delete(id);
      if (plans.size >= 4) throw Error("BACKGROUND_BUSY");
      const receipt = randomUUID();
      plans.set(receipt, {
        owner,
        expires: now() + 300000,
        input: {
          ...structuredClone(input),
          sessionToken: s.sessionToken,
          expectedSchemaVersion: s.schemaVersion,
          allowUpgrade: true,
        },
      });
      return {
        receipt,
        requiresUpgrade: s.schemaVersion < 12,
        notice:
          (s.schemaVersion < 12
            ? "将备份数据库、暂停当前视觉任务并启用 v12；旧版本不能打开。OCR 忙时需先完成该任务。 "
            : "") +
          (input.enabled ? "只为新入库的素材收集计划，不补扫历史库。" : "停止为新入库的素材收集计划。") +
          (applicable.length
            ? "已授权的持续规则可继续处理相应计划，包括此前暂停的计划。" +
              applicable.map(describeRule).join("、") +
              (applicable.some(r => r.location === "external")
                ? `。会发送受控预览到外部服务，可能计费。每日调用上限 ${execution.policy.dailyCallLimit} 次。`
                : "。")
            : "此设置不授予模型执行权限。"),
      };
    },
    async confirm(owner: string, receipt: string) {
      const p = plans.get(receipt);
      if (!p || p.owner !== owner || p.expires < now() || active.size)
        throw Error("BACKGROUND_SCOPE_EXPIRED");
      const token = stamp(owner),
        abort = new AbortController();
      active.set(receipt, { owner, abort });
      plans.delete(receipt);
      let release: (() => void) | undefined,
        ocrRelease: (() => void) | undefined;
      try {
        if (p.input.expectedSchemaVersion < 12) {
          ocrRelease = deps.holdOcr();
          release = deps.admission.hold();
          await deps.visuals.suspendAndDrain();
        }
        abort.signal.throwIfAborted();
        const s = await deps.host.configureBackgroundAnalysis(
          p.input,
          abort.signal,
        );
        await fence(owner, token, p.input, p.input.sessionToken);
        return project(owner, s, p.input);
      } finally {
        try {
          if (release && deps.host.inspect().state === "ready") {
            const current = await deps.host.readVisualSession(p.input);
            if (current.sessionToken === p.input.sessionToken)
              deps.visuals.resume();
          }
        } finally {
          ocrRelease?.();
          release?.();
          active.delete(receipt);
        }
      }
    },
    discard(owner: string, receipt: string) {
      const p = plans.get(receipt) ?? executionPlans.get(receipt);
      if (!p) return;
      if (p.owner !== owner) throw Error("BACKGROUND_SCOPE_EXPIRED");
      plans.delete(receipt);
      executionPlans.delete(receipt);
    },
    async change(owner: string, input: BackgroundDecision) {
      if (active.size >= 4) throw Error("BACKGROUND_BUSY");
      const token = stamp(owner),
        id = randomUUID(),
        abort = new AbortController();
      active.set(id, { owner, abort });
      try {
        workAbort?.abort();
        const s = await deps.host.changeBackgroundIntent(input, abort.signal);
        await fence(owner, token, input, input.sessionToken);
        enqueue(0);
        return project(owner, s, input);
      } finally {
        active.delete(id);
      }
    },
    cancelOwner(owner: string) {
      owners.set(owner, (owners.get(owner) ?? 0) + 1);
      for (const [id, p] of plans) if (p.owner === owner) plans.delete(id);
      for (const [id, p] of executionPlans)
        if (p.owner === owner) executionPlans.delete(id);
      for (const a of active.values()) if (a.owner === owner) a.abort.abort();
    },
    invalidate() {
      epoch++;
      suspended = true;
      clearTimeout(scheduled);
      workAbort?.abort();
      plans.clear();
      executionPlans.clear();
      for (const a of active.values()) a.abort.abort();
    },
    async suspendAndDrain() {
      suspended = true;
      clearTimeout(scheduled);
      workAbort?.abort();
      await work;
    },
    resume() {
      suspended = false;
      enqueue(0);
    },
    tick,
  };
}
export function backgroundMessage(error: unknown) {
  const code = error instanceof Error ? error.message : "";
  if (code === "OCR_BUSY")
    return "OCR 正在准备或运行，请完成后再启用计划存储。";
  if (code === "BACKGROUND_SCOPE_EXPIRED")
    return "会话或核对已失效，请重新读取计划后操作。";
  if (code === "BACKGROUND_CONFLICT")
    return "计划状态已变化，请重新读取后操作。";
  if (code === "TAG_INTENT_BACKUP_UNSUPPORTED")
    return `${process.platform === "win32" ? "当前 Windows 环境" : "当前存储环境"}尚未通过安全备份验证。计划未保存、资料库未升级；现有素材与手工编辑仍可使用。`;
  if (code === "TAG_INTENT_SETTINGS_RESTORE_FAILED")
    return "资料库需要恢复检查，已停止写入。";
  if (code === "TAG_INTENT_ACK_UNCERTAIN")
    return "配置可能已保存，请重新读取核对。";
  return basicMessage(error);
}
