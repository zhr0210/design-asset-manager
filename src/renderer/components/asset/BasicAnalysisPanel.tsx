import { canStartOnClick } from '../../../shared/contracts/inference-host.contract'
import { useEffect, useRef, useState } from "react";
import { getWorkspaceClient } from "../../workspace-client";
import type {
  BasicAnalysisApi,
  BasicReview,
  BasicJob,
  CaptionEvidence,
  BasicAttempts,
  BasicAttempt,
} from "../../../shared/contracts/basic-analysis.contract";
import type {
  BackgroundScope,
  BasicCapability,
} from "../../../shared/contracts/background-analysis.contract";
const names = { tags: "标签", caption: "描述", ocr: "文字" },
  states = {
    queued: "等待",
    running: "执行中",
    succeeded: "已保存",
    failed: "未完成",
    cancelled: "已取消",
    unknown: "结果待确认",
  };
export default function BasicAnalysisPanel({
  scope,
  assetIds,
  onConfigure,
  onChanged,
}: {
  scope: BackgroundScope;
  assetIds: string[];
  onConfigure?: () => void;
  onChanged?: () => void;
}) {
  const api = getWorkspaceClient()?.basicAnalysis as
      | BasicAnalysisApi
      | undefined,
    key = JSON.stringify([scope, assetIds]),
    life = useRef(0),
    receipt = useRef<string | null>(null),
    [review, setReview] = useState<BasicReview | null>(null),
    [job, setJob] = useState<BasicJob | null>(null),
    [captions, setCaptions] = useState<CaptionEvidence[]>([]),
    [attempts, setAttempts] = useState<BasicAttempts | null>(null),
    [abandon, setAbandon] = useState<BasicAttempt | null>(null),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const running = !!job && ["queued", "running"].includes(job.state);
  const read = async (version: number) => {
    if (api && assetIds.length === 1) {
      const s = { ...scope, assetId: assetIds[0] },
        results = await Promise.all([api.captions(s), api.attempts(s)]);
      if (version !== life.current) return;
      if (results[0].ok) setCaptions(results[0].value);
      if (results[1].ok) setAttempts(results[1].value);
    }
  };
  useEffect(() => {
    const version = ++life.current;
    setReview(null);
    setJob(null);
    setCaptions([]);
    setAttempts(null);
    setAbandon(null);
    setBusy(false);
    setError("");
    void read(version).catch(() => {});
    return () => {
      life.current++;
      if (receipt.current) void api?.discard(receipt.current);
      receipt.current = null;
    };
  }, [key, api]);
  useEffect(() => {
    if (!running || !api || !job) return;
    let gone = false,
      timer: ReturnType<typeof setTimeout>,
      saved = 0;
    const version = life.current,
      poll = async () => {
        try {
          const r = await api.inspect(job.id);
          if (gone || version !== life.current) return;
          if (r.ok) {
            setJob(r.value);
            const count = r.value.items.filter(
              (i) => i.state === "succeeded",
            ).length;
            if (count > saved) {
              saved = count;
              onChanged?.();
              void read(version).catch(() => {});
            }
            if (!["queued", "running"].includes(r.value.state)) {
              void read(version).catch(() => {});
              return;
            }
          } else setError(r.error);
        } catch {
          if (!gone && version === life.current)
            setError("状态暂时不可用，将继续检查。");
        }
        if (!gone) timer = setTimeout(poll, 800);
      };
    timer = setTimeout(poll, 100);
    return () => {
      gone = true;
      clearTimeout(timer);
    };
  }, [running, job?.id, api, key]);
  const operate = async (action: () => Promise<void>) => {
    if (busy) return;
    const version = life.current;
    setBusy(true);
    setError("");
    try {
      await action();
    } catch {
      if (version === life.current)
        setError("操作未完成，请检查当前素材和模型。");
    } finally {
      if (version === life.current) setBusy(false);
    }
  };
  const start = async (plan: BasicReview, version: number) => {
    receipt.current = null;
    setReview(null);
    const result = await api!.run(plan.receipt);
    if (version !== life.current) return;
    if (result.ok) setJob(result.value);
    else setError(result.error);
  };
  const prepare = (capabilities: BasicCapability[], rerun = false) =>
    void operate(async () => {
      const version = life.current;
      const choices = capabilities.includes("ocr") ? undefined : await getWorkspaceClient()?.visualAi?.backends();
      if (version !== life.current) return;
      const only = choices?.ok && choices.value.length===1 ? choices.value[0] : undefined;
      const fallback = only?.location === "local" && capabilities.every(c=>!only.taskModels?.[c==='tags'?'tags':'analyze'])
        ? {backendId: only.id, model: only.defaultModel} : {};
      const r = await api!.prepare({
          ...fallback,
          ...scope,
          assetIds,
          capabilities,
        });
      if (version !== life.current) {
        if (r.ok) void api!.discard(r.value.receipt);
        return;
      }
      if (r.ok) {
        receipt.current = r.value.receipt;
        if (canStartOnClick(r.value)) await start(r.value, version);
        else if (r.value.destination === 'external' || r.value.requiresUpgrade)
          setReview({...r.value, notice: rerun ? '上次请求可能已计费。' : ''});
        else {
          void api!.discard(r.value.receipt);
          setError('无法确定图片将发往哪里，请检查设置。');
        }
      } else setError(r.error);
    });
  const recover = (
    item: BasicAttempt,
    action: "reconcile" | "keep" | "abandon",
  ) =>
    void operate(async () => {
      const version = life.current,
        r = await api!.recover({
          ...scope,
          assetId: assetIds[0],
          sessionToken: attempts!.sessionToken,
          requestId: item.requestId,
          attemptId: item.attemptId,
          action,
        });
      if (version !== life.current) return;
      if (r.ok) {
        setAttempts(r.value);
        setAbandon(null);
        onChanged?.();
        void read(version).catch(() => {});
      } else setError(r.error);
    });
  if (!api) return null;
  return (
    <section aria-label="基础 AI 分析">
      <div className="section-actions">
        <button className="quiet" disabled={busy || running || !!review || assetIds.length > 8}
          onClick={() => prepare(["tags", "caption"])}>
          {assetIds.length>1 ? '分析所选 '+assetIds.length+' 张图片' : '生成标签和描述'}
        </button>
        {(["tags","caption"] as const).map(c => <button key={c} className="quiet"
          disabled={busy || running || !!review || assetIds.length>8}
          onClick={()=>prepare([c])}>仅{names[c]}</button>)}
      </div>
      {review && (
        <div
          className="visual-ai-review"
          role="region"
          aria-label="确认基础分析"
        >
          {review.destination === 'external' && <p>将把图片预览发送给 {review.serviceNames.join('、')}，可能产生费用。</p>}
          {review.requiresUpgrade && <p>保存前需要备份并升级素材库，旧版应用将无法打开。</p>}
          <div className="visual-ai-actions">
            <button
              disabled={busy}
              onClick={() => {
                const id = review.receipt;
                receipt.current = null;
                setReview(null);
                void api.discard(id);
              }}
            >
              取消
            </button>
            <button
              disabled={busy}
              onClick={() =>
                void operate(() => start(review, life.current))
              }
            >
              {review.destination==='external'?'同意发送':'升级并继续'}
            </button>
          </div>
        </div>
      )}
      {busy && <p role="status">正在准备…</p>}
      {job && (
        <div role="status">
          <p>
            {running
              ? "基础分析进行中"
              : job.state === "completed"
                ? "基础分析已保存"
                : job.state === "partial"
                  ? "部分已保存"
                  : job.state === "cancelled"
                    ? "已取消"
                    : "有项目未完成"}{" "}
            · {job.items.filter((i) => i.state === "succeeded").length}/
            {job.items.length}
          </p>
          {running && (
            <button
              onClick={() =>
                void operate(async () => {
                  const version = life.current,
                    r = await api.cancel(job.id);
                  if (version !== life.current) return;
                  if (r.ok) setJob(r.value);
                  else setError(r.error);
                })
              }
            >
              停止分析
            </button>
          )}
          {job.items.filter(i=>i.error).map((i, n) => (
            <p key={n}>
              {names[i.capability]} · {states[i.state]}
              {i.error ? " · " + i.error : ""}
            </p>
          ))}
        </div>
      )}
      {captions.length>0 && <details><summary>查看 AI 描述</summary>
        {captions.slice(0,3).map(c=><p key={c.id}>{c.caption}</p>)}</details>}
      {error && <p role="alert">{error} {onConfigure&&<button onClick={onConfigure}>设置模型</button>}</p>}
      {attempts?.items.some((i) =>
        ["unknown", "failed", "paused", "cancelled"].includes(i.state),
      ) && (
        <details aria-label="基础分析中断记录">
          <summary>查看中断与未完成记录</summary>
          {attempts.items
            .filter((i) =>
              ["unknown", "failed", "paused", "cancelled"].includes(i.state),
            )
            .map((i) => (
              <article key={i.requestId} className="visual-ai-result">
                <p>
                  {names[i.capability]} ·{" "}
                  {i.state === "unknown"
                    ? "结果不确定"
                    : i.state === "paused"
                      ? "发送前中断"
                      : "未完成"}
                  {i.disposition ? " · 已放弃等待" : ""} ·{" "}
                  {new Date(i.updatedAt).toLocaleString()}
                </p>
                <p>
                  {i.sourceMatches
                    ? "图片未改变"
                    : "图片已改变"}
                </p>
                <div className="visual-ai-actions">
                  <button
                    disabled={busy || running}
                    onClick={() => recover(i, "reconcile")}
                  >
                    查看保存结果
                  </button>
                  <button
                    disabled={busy || running}
                    onClick={() => recover(i, "keep")}
                  >
                    保留记录
                  </button>
                  <button
                    disabled={
                      busy || running || !!i.disposition || !i.attemptId
                    }
                    onClick={() => setAbandon(i)}
                  >
                    放弃等待…
                  </button>
                  <button
                    disabled={busy || running}
                    onClick={() => prepare([i.capability], true)}
                  >
                    重试
                  </button>
                </div>
              </article>
            ))}
        </details>
      )}
      {abandon && (
        <div className="visual-ai-review" aria-label="确认基础分析中断处置">
          <p>
            放弃只表示停止等待，不代表此前模型没有执行或云端用量为零。原不确定记录会保留。
          </p>
          <button disabled={busy} onClick={() => setAbandon(null)}>
            取消
          </button>
          <button disabled={busy} onClick={() => recover(abandon, "abandon")}>
            确认放弃等待
          </button>
        </div>
      )}
    </section>
  );
}
