import React, { useEffect, useRef, useState } from 'react'
import { assistantModel, type AssistantCapability, type AssistantQuant } from '../../../shared/contracts/assistant.contract'
import type { AssistantCatalog, AssistantCheckResult } from '../../../shared/contracts/assistant-models.contract'
import './assistant.css'
import { getWorkspaceClient } from '../../workspace-client'

const bytes = (n: number | null) =>
  n === null ? '未知' : n < 1024 ** 2 ? n.toLocaleString() + ' 字节' : (n / 1024 ** 3).toFixed(2) + ' GiB'
const roles = {
  weights: '主分片',
  ple: 'PLE 表',
  projector: '视觉投影',
  'draft-config': '草稿模型配置',
  draft: 'DFlash2 草稿模型',
}
const results = {
  missing: '缺少文件',
  unsafe: '位置异常或链接',
  mismatch: '长度或摘要不符',
  unreadable: '不可读取',
  verified: '一致',
}
export default function AssistantSettings() {
  const api = getWorkspaceClient()?.assistant
  const [catalog, setCatalog] = useState<AssistantCatalog>()
  const [current, setCurrent] = useState<AssistantCapability>()
  const [error, setError] = useState(false)
  const [checking, setChecking] = useState(false)
  const [quant, setQuant] = useState<AssistantQuant>('UD-IQ3_XXS')
  const [outcome, setOutcome] = useState<AssistantCheckResult | 'failed'>()
  const id = useRef('')
  const epoch = useRef(0)
  const read = async () => {
    const key = ++epoch.current
    setError(false)
    setCatalog(undefined)
    setOutcome(undefined)
    try {
      const [data, status] = await Promise.all([api?.models(), api?.status()])
      if (!data) throw Error()
      if (epoch.current === key) {
        setCatalog(data)
        setCurrent(status)
      }
    } catch {
      if (epoch.current === key) setError(true)
    }
  }
  function cancel() {
    if (id.current) void api?.check({ kind: 'cancel', requestId: id.current }).catch(() => {})
  }
  useEffect(() => {
    void read()
    return () => {
      epoch.current++
      cancel()
      id.current = ''
    }
  }, [api])
  const b = catalog?.bundles.find(x => x.quant === quant)
  async function verify() {
    if (!api || !b || id.current) return
    const key = 'check:' + crypto.getRandomValues(new Uint32Array(4)).join('-')
    id.current = key
    setChecking(true)
    setOutcome(undefined)
    try {
      const result = await api.check({ kind: 'verify', quant, requestId: key })
      if (
        result.state === 'finished' &&
        (result.fingerprint !== b.fingerprint ||
          result.files.length !== b.files.length ||
          result.files.some((v, i) => b.files[i].role !== v.role))
      )
        throw Error()
      if (id.current === key) setOutcome(result)
    } catch {
      if (id.current === key) setOutcome('failed')
    } finally {
      if (id.current === key) {
        id.current = ''
        setChecking(false)
      }
    }
  }
  const report = outcome && outcome !== 'failed' && outcome.state === 'finished' ? outcome.files : null
  const mac = catalog?.engine === 'Splash'
  return (
    <section className="ui-card assistant-catalog" aria-label="助手模型">
      <h3>助手模型</h3>
      {error ? (
        <>
          <p role="alert">暂时无法读取助手状态。</p>
          <button className="ui-button" onClick={read}>
            重新读取助手状态
          </button>
        </>
      ) : !catalog ? (
        <p role="status">正在读取设备信息…</p>
      ) : (
        <>
          <p role="status">
            {current?.engine === 'Host' ? (
              <>
                <strong>{current.ready ? '助手已就绪' : '助手暂不可用'}</strong> · 在推理主机上运行 {current.quant ?? assistantModel}
                {!current.ready && '。' + current.reason}
              </>
            ) : (
              <>
                <strong>{current?.ready ? '助手已就绪' : '助手尚未启用'}</strong>
                {current?.ready ? ` · 在本机运行 ${current.quant ?? assistantModel}` : '。连接推理主机即可使用；也可以在这台设备上准备模型。'}
              </>
            )}
          </p>
          <details className="assistant-local-check">
          <summary>在这台设备上运行的条件</summary>
          <p>
            {catalog.engine ? `${catalog.engine} ${catalog.engineVersion}。` : ''}
            {catalog.reason || '硬件初筛通过。尚未核实运行余量和本机读图能力。'}
          </p>
          <p>
            {catalog.processor} · {mac ? 'macOS' : catalog.engine ? 'Windows' : '系统'} {catalog.version} ·{' '}
            {mac ? '统一内存' : '系统内存'} {bytes(catalog.memory)}
          </p>
          {!mac &&
            catalog.devices.map((d, i) => (
              <p key={i}>
                {d.name} · 驱动 {d.driver || '未知'} · {d.topology === 'dedicated' ? '独立显存' : '共享内存'}{' '}
                {bytes(d.totalBytes)}，可用 {bytes(d.freeBytes)}
              </p>
            ))}
          {b && (
            <>
              <div className="ui-actions">
                <label className="ui-label">
                  核对量化版本{' '}
                  <select
                    className="ui-input"
                    value={quant}
                    disabled={checking}
                    onChange={e => {
                      setQuant(e.target.value as AssistantQuant)
                      setOutcome(undefined)
                    }}
                  >
                    {catalog.bundles.map(x => (
                      <option key={x.quant}>{x.quant}</option>
                    ))}
                  </select>
                </label>
                <button className="ui-button ui-button-secondary" disabled={checking} onClick={verify}>
                  核对本地文件
                </button>
                {checking && (
                  <button className="ui-button" onClick={cancel}>
                    停止核对
                  </button>
                )}
              </div>
              <p>
                {!mac && (b.standard ? 'Strata 标准清单 · ' : '自定义试验，未确认支持 · ')}模型文件合计{' '}
                {bytes(b.bytes)}。引擎、准备文件、运行峰值另计，所需完整空间待测。
              </p>
              <p>从本机选择未改名的文件夹，只读核对。离开此页会停止核对，不下载、安装或启动模型。</p>
              {checking && <p role="status">请在本机选择文件夹。正在核对时可停止，读取大文件可能需要几分钟。</p>}
              {outcome === 'failed' ? (
                <p role="alert">核对未完成。请检查文件夹权限和本机连接后重试。</p>
              ) : outcome?.state === 'cancelled' ? (
                <p role="status">已取消本次核对。</p>
              ) : (
                report && (
                  <div role="status">
                    <p>
                      {report.every(v => v.state === 'verified')
                        ? '本次模型文件一致。读图待验，尚不能发送图片。'
                        : '部分文件未通过核对。'}
                    </p>
                    {report
                      .filter(x => x.state !== 'verified')
                      .map(x => (
                        <div key={x.role}>
                          {roles[x.role]} · {results[x.state]}
                        </div>
                      ))}
                  </div>
                )
              )}
              <details>
                <summary>文件清单与版本</summary>
                <p>
                  {b.repository} · {b.revision} · PLE {b.ple}
                </p>
                {mac ? (
                  <p>另需 RadixArk/Qwen4-35B-A3B-Dflash2 · {catalog.draftRevision}。</p>
                ) : (
                  <p>仅核对原始分片和视觉组件，未包含加速草稿模型和转换产物。</p>
                )}
                <ol>
                  {b.files.map(f => (
                    <li key={f.role}>
                      <strong>{roles[f.role]}</strong> · {bytes(f.bytes)}
                      <br />
                      {f.folder && f.folder + '/'}
                      {f.name}
                      <br />
                      <code>SHA-256 {f.sha256}</code>
                    </li>
                  ))}
                </ol>
                <p>引擎参考构建（未核对安装） · {catalog.engineRevision}</p>
                {catalog.archives.map(a => (
                  <p key={a.name}>
                    {a.name} · {bytes(a.bytes)}
                    <br />
                    <code>SHA-256 {a.sha256}</code>
                  </p>
                ))}
              </details>
            </>
          )}
          </details>
        </>
      )}
    </section>
  )
}
