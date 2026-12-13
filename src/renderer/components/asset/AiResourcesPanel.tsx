import React, { useEffect, useState } from "react";
import { requireWorkspaceClient } from "../../workspace-client";
import type { AdmissionWaitReason, LocalWorkStatus, ResidentPhase } from '../../../shared/contracts/local-ai-resources.contract'

const workload = { vision: '视觉分析', retrieval: '图文检索', ocr: '文字识别', local: '本机工作' }
const phaseLabels: Record<ResidentPhase, string> = {
  loading: '装载中', executing: '执行中', idle: '空闲驻留', releasing: '释放中',
}
const waitLabels: Record<AdmissionWaitReason, string> = {
  'exit-unconfirmed': '等待进程退出', inference: '等待当前推理完成', 'memory-unknown': '等待有效内存采样',
  memory: '等待内存余量', pressure: '系统压力较高，暂停新批次', capacity: '等待可用名额',
}
const gib = (bytes: number) => (bytes / 1024 ** 3).toFixed(1) + ' GiB'
const peak = (bytes: number) => bytes > 0 ? '实测峰值 ' + gib(bytes) : '峰值未测'
type Resident = { owner: string; phase: ResidentPhase; unconfirmed: boolean; bytes: number; peakBytes: number }

function LocalWork({ work, residents }: { work: LocalWorkStatus; residents: Resident[] }) {
  return <section aria-label="本机推理与释放">
    <h3>本机推理与释放</h3>
    <p>{work.active ? workload[work.active] + '占用推理名额' : '推理名额空闲'} · 同时最多一项重型推理</p>
    {work.active !== 'ocr' && work.ocrRequests > 0 && <p>独立文字识别 · {work.ocrRequests} 项</p>}
    {residents.map(item => {
      const kind = item.owner === 'retrieval-runtime' ? 'retrieval' : item.owner.startsWith('managed-vision:') ? 'vision' : null
      if (!kind) return null
      return <p key={item.owner}>{workload[kind]} · {item.unconfirmed ? '退出未确认，仍保留预算' : phaseLabels[item.phase]} ·
        驻留许可 {gib(item.bytes)} · {peak(item.peakBytes)}</p>
    })}
    {work.queue.map((item, i) => <p key={i}>{item.priority === 'foreground' ? '前台' : '后台'} · {workload[item.kind]} ·
      排队 {item.waitMs} 毫秒 · {waitLabels[item.reason]}</p>)}
    <p>本次启动已获准任务最长排队时间 · 前台 {work.peakWaitMs.foreground} 毫秒 · 后台 {work.peakWaitMs.background} 毫秒</p>
    {work.recentReleases.map((item, i) => <p key={i}>{workload[item.kind]} · 已释放 · {peak(item.peakBytes)} ·
      持有许可 {item.heldMs} 毫秒 · {new Date(item.releasedAt).toLocaleTimeString()}</p>)}
  </section>
}

export default function AiResourcesPanel() {
  const [status, setStatus] = useState<any>(null),
    [reserve, setReserve] = useState(10),
    [mode, setMode] = useState<"quiet" | "normal" | "accelerated">("normal"),
    [busy, setBusy] = useState(false),
    [readError, setReadError] = useState(""),
    [saveError, setSaveError] = useState("");
  useEffect(() => {
    let live = true;
    const read = (initial = false) => {
      void requireWorkspaceClient()
        .aiResources.read()
        .then((value) => {
          if (!live) return;
          setStatus(value);
          setReadError("");
          if (initial) {
            setReserve(Math.round(value.policy.reserveFraction * 100));
            setMode(value.policy.mode);
          }
        })
        .catch(() => {
          if (live) setReadError("资源状态暂时不可读。");
        });
    };
    read(true);
    const timer = setInterval(() => read(), 2000);
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, []);
  const save = async () => {
    setBusy(true);
    setSaveError("");
    try {
      setStatus(
        await requireWorkspaceClient().aiResources.configure({
          mode,
          reserveFraction: reserve / 100,
        }),
      );
    } catch {
      setSaveError("资源策略未保存，请核对后重试。");
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="ui-card" aria-label="AI 资源预算">
      <h2>资源与忙闲策略</h2>
      <p>
        为其他应用保留内存余量。预算影响新准入；正在计算和尚未退出的模型继续计入占用。
      </p>
      <label>
        运行策略{" "}
        <select
          aria-label="运行策略"
          value={mode}
          onChange={(e) => setMode(e.target.value as typeof mode)}
        >
          <option value="quiet">最省资源</option>
          <option value="normal">平衡</option>
          <option value="accelerated">最快响应</option>
        </select>
      </label>
      <label>
        为其他应用预留 {reserve}%{" "}
        <input
          aria-label="其他应用内存预留"
          type="range"
          min={5}
          max={80}
          step={5}
          value={reserve}
          onChange={(e) => setReserve(Number(e.target.value))}
        />
      </label>
      <button
        className="ui-button ui-button-primary"
        disabled={busy}
        onClick={() => void save()}
      >
        保存资源策略
      </button>
      <button className="ui-button ui-button-secondary" disabled={busy} onClick={()=>{
        setBusy(true);setSaveError('');void requireWorkspaceClient().aiResources.releaseIdle().then(setStatus,
          ()=>setSaveError('空闲资源释放尚未确认。活跃执行与未退出的实例保持占用。')).finally(()=>setBusy(false))
      }}>释放空闲模型与准备缓存</button>
      {status && (
        <p role="status">
          可用内存 {status.sample.kind === 'known' ? gib(status.sample.freeRamBytes) : '暂未取得有效采样'} · 模型驻留许可{" "}
          {gib(status.residentBytes)} · 准备与计算许可{" "}
          {gib(status.materialBytes + status.computeBytes)} · 等待{" "}
          {status.waiting} 项 ·{" "}
          {status.activity === "active"
            ? "正在交互"
            : status.activity === "idle"
              ? "系统空闲"
              : "交互状态未知"}{" "}
          · 后续计算 {status.computeThreads} 线程 / 通用请求名额 {status.concurrency}
          {status.reason && `。${status.reason}`}
        </p>
      )}
      {status?.work && <LocalWork work={status.work} residents={status.residents} />}
      {status?.devices?.map((device: any) => <p key={device.id}>{device.name} · {device.topology === 'dedicated' ? '独立显存' : device.topology === 'shared' ? 'Metal · 统一内存（计入 RAM）' : '未知拓扑'} ·
        {device.state === 'known' ? `空闲 ${gib(device.freeBytes)} / 总量 ${gib(device.totalBytes)}` : device.state === 'stale' ? '内存采样已过期，暂停新 GPU 准入' : '空闲内存量未知'} ·
        {device.source}{device.sampledAt != null ? ` · ${new Date(device.sampledAt).toLocaleTimeString()}` : ''}</p>)}
      {status?.preparedCache&&<p>受控预览准备缓存 {gib(status.preparedCache.bytes)} · {status.preparedCache.entries} 项 · 复用 {status.preparedCache.hits} 次。仅复用兼容输入，明确重跑仍产生新的模型执行。</p>}
      {!status?.devices?.length && <p>未取得可用的 GPU 计量；CPU 能力继续按 RAM 预算工作。</p>}
      <p>每张 GPU 单独核对，显存不跨卡相加，共享内存不重复记账。预留属于 DAM 准入策略，不会锁定其他程序的系统资源。</p>
      {(saveError || readError) && <p role="alert">{saveError || readError}</p>}
    </section>
  );
}
