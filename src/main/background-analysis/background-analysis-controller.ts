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
import { INFERENCE_HOST_ID, processingPlace } from "../../shared/contracts/inference-host.contract";
import {
  backgroundResourceWait,
  reservedCalls,
  withinDailyBudget,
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

/** One line per place and model, so three jobs on the same machine read as one decision. */
function describeRules(rules: BackgroundExecutionRule[], serviceName?: (id: string) => string | undefined) {
  const lines = new Map<string, string[]>();
  for (const rule of rules) {
    const name = rule.backendId === INFERENCE_HOST_ID || rule.capability === "ocr"
      ? "" : serviceName?.(rule.backendId) || rule.backendId;
    const where = `${processingPlace(rule.location, rule.backendId)} · ${name ? name + " / " : ""}${rule.model}`;
    lines.set(where, [...(lines.get(where) ?? []), capabilityNames[rule.capability]]);
  }
  return [...lines].map(([where, names]) => `${names.join("、")} · ${where}`).join("\n");
}

export function createBackgroundAnalysisController(deps: {
  host: ActiveLibraryHost;
  admission: VisualAdmission;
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
  /** Services that just refused work for lack of room, or went away. Their queue continues later. */
  const resting = new Map<string, { until: number; times: number }>();
  const rests = (backendId: string) => now() < (resting.get(backendId)?.until ?? -Infinity);
  const project = async (
    owner: string,
    s: BackgroundSnapshot,
    scope: BackgroundScope,
  ): Promise<BackgroundView> => {
    const execution = await deps.host.readBackgroundExecution(scope),
      capabilityReadiness = [];
    for (const capability of BASIC_CAPABILITIES) {
      const rule = execution.policy.rules.find(
        (r) => r.capability === capability,
      );
      let status: { ready: boolean; reason: string; needsReview?: boolean };
      if (!rule?.enabled || !deps.basic)
        status = { ready: false, reason: "尚未开启。" };
      else if (!execution.policy.enabled || !s.policy.enabled || !s.policy.capabilities[capability])
        status = { ready: false, reason: "自动整理已暂停。" };
      else if (!withinDailyBudget(rule, execution))
        status = { ready: false, reason: "每项需预留 2 次外部调用，今日剩余额度不足。" };
      else {
        status = await deps.basic.readiness(rule);
        if (status.ready && rests(rule.backendId))
          status = { ready: false, reason: "推理服务正忙、内存不足或暂时离线，稍后自动继续。" };
      }
      capabilityReadiness.push({ capability, ...status });
    }
    const status = deps.admission.resourceStatus();
    const waiting = backgroundResourceWait(status);
    return {
      ...s,
      execution,
      capabilityReadiness,
      dispatchAvailable: capabilityReadiness.some(r => r.ready),
      canConfigure: isWorkspaceOwner(owner),
      resourceReasons: waiting ? [waiting] : [],
      availableMemoryMiB: status.sample.kind === "known"
        ? Math.floor(status.sample.freeRamBytes / 1048576)
        : null,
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
    let progressed = false;
    work = (async () => {
      await deps.flush?.(scope);
      const session = await deps.host.readVisualSession(scope),
        snapshot = await deps.host.readBackgroundExecution(scope);
      if (version !== epoch || !snapshot.policy.enabled) return;
      for (let n = 0; n < 3; n++) {
        const cap = BASIC_CAPABILITIES[round++ % 3],
          rule = snapshot.policy.rules.find((r) => r.capability === cap);
        if (
          !rule?.enabled ||
          !withinDailyBudget(rule, snapshot) ||
          rests(rule.backendId) ||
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
          progressed = true;
          resting.delete(rule.backendId);
        } catch (e) {
          const refused = !abort.signal.aborted && e instanceof Error && /HOST_(BUSY|MEMORY_LOW|UNREACHABLE|MODEL_CHANGED|KEY_REJECTED)$/.test(e.message);
          if (refused) {
            const times = resting.get(rule.backendId)?.times ?? 0;
            resting.set(rule.backendId, { until: now() + Math.min(300_000, 5_000 * 2 ** times), times: times + 1 });
          }
          const finish = (state: "failed" | "cancelled" | "unknown" | "deferred") => deps.host.finishBackgroundExecution(claim, state);
          const outcome = e instanceof Error && /UNKNOWN|UNCONFIRMED/.test(e.message)
            ? "unknown"
            : abort.signal.aborted
              ? "cancelled"
              : refused || e instanceof Error &&
                  /BUSY|ADMISSION|MEMORY_WAIT|COOLDOWN/.test(e.message)
                ? "deferred"
                : "failed";
          try {
            // Quitting, pausing or changing the plan puts the work back. The library refuses that once a paid service was asked.
            if (abort.signal.aborted) await finish("deferred").catch(() => finish(outcome));
            else await finish(outcome);
          } catch {
            // An attempt left open would block every later one.
            await finish("failed").catch(() => {});
          }
        }
        break;
      }
    })()
      .catch(() => {})
      .finally(() => {
        work = undefined;
        if (workAbort === abort) workAbort = undefined;
        // Keep going while there is work; look again at the usual pace after a wait or a failure.
        enqueue(progressed ? 50 : 2000);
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
              "includeExisting",
              "keepServices",
            ].includes(k),
        ) ||
        typeof input.enabled !== "boolean" ||
        (input.includeExisting !== undefined && typeof input.includeExisting !== "boolean") ||
        (input.keepServices !== undefined && typeof input.keepServices !== "boolean") ||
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
          const basic = deps.basic, chosen = () => basic.resolveRule(capability, input.backendId, input.model);
          const prior = input.keepServices && existing.policy.rules.find(r => r.capability === capability && r.enabled && r.backendId);
          // A service that is gone cannot be kept; the review then names the default one. The host itself decides which model it runs.
          rules.push(await (prior ? basic.resolveRule(capability, prior.backendId, prior.backendId === INFERENCE_HOST_ID ? undefined : prior.model).catch(chosen) : chosen()));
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
          includeExisting: input.enabled && input.includeExisting === true,
          policy: {
            enabled: input.enabled,
            dailyCallLimit,
            rules,
          },
        },
      });
      return {
        receipt,
        ownerHostOnly: rules.every(r => !r.enabled || r.backendId === INFERENCE_HOST_ID || (r.capability === "ocr" && r.location === "local")),
        requiresUpgrade: s.schemaVersion < 14,
        notice:
          (s.schemaVersion < 14 ? "将先备份素材库，再升级资料库；旧版应用不能打开升级后的库。\n" : "") +
          (input.enabled
            ? (input.includeExisting
                ? "会处理库中已有的图片，之后新收录的也会自动处理。"
                : "只处理之后新收录的图片，以及此前保存的计划。") +
              "重新打开素材库后继续生效。结果只作为建议，不覆盖你确认的标签和写的描述。\n" +
              describeRules(rules.filter(r => r.enabled), deps.basic?.serviceName) +
              (rules.some(r => r.enabled && r.location === "external" && r.backendId === INFERENCE_HOST_ID)
                ? "\n会把图片预览交给你自己的推理服务，不产生服务费用。"
                : "") +
              (rules.some(r => r.enabled && reservedCalls(r) > 0)
                ? `\n将发送图片预览到云服务。每天最多预留 ${dailyCallLimit} 次调用，每项预留 2 次。可能计费，取消后远端仍可能完成计算。`
                : rules.every(r => !r.enabled || r.location === "local") ? "\n所选能力只在本机处理。" : "")
            : "暂停自动整理，并取消正在进行的后台任务。已选服务、模型、调用上限和历史记录都会保留。"),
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
            ? "将先备份资料库，暂停看图任务后升级。旧版应用不能打开升级后的资料库。请等待文字识别完成。 "
            : "") +
          (input.enabled ? "只为新入库的素材收集计划，不补扫历史库。" : "停止为新入库的素材收集计划。") +
          (applicable.length
            ? "已授权的持续规则可继续处理相应计划，包括此前暂停的计划。" +
              describeRules(applicable, deps.basic?.serviceName).replaceAll("\n", "、") +
              (applicable.some(r => reservedCalls(r) > 0)
                ? `。会发送图片预览到外部服务，可能计费。每日调用上限 ${execution.policy.dailyCallLimit} 次。`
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
      workAbort?.abort();
      let release: (() => void) | undefined,
        ocrRelease: (() => void) | undefined;
      try {
        await work;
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
    /** Stops the running item without suspending the queue. Free work starts over once its service is ready again. */
    interrupt() {
      workAbort?.abort();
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
    return "设置已过期，请重新读取计划。";
  if (code === "BACKGROUND_CONFLICT")
    return "计划状态已变化，请重新读取后操作。";
  if (code === "TAG_INTENT_BACKUP_UNSUPPORTED")
    return `${process.platform === "win32" ? "当前 Windows 环境" : "当前存储环境"}尚未通过安全备份验证。计划未保存、资料库未升级；现有素材与手工编辑仍可使用。`;
  if (code === "TAG_INTENT_SETTINGS_RESTORE_FAILED")
    return "资料库需要恢复检查，已停止写入。";
  if (code === "TAG_INTENT_ACK_UNCERTAIN")
    return "设置可能已保存，请重新读取。";
  return basicMessage(error);
}
