import React, { useEffect, useRef, useState } from 'react'
import { Check, Copy, Download, X } from 'lucide-react'
import type { Asset } from '../../../stores/asset.store'
import type { ExportFailure, ExportFormat } from '../../../../shared/contracts/asset-export.contract'
import type { WorkScope } from '../../../../shared/contracts/work-set.contract'
import { LibraryMedia } from './LibraryMedia'
import { dragOut, exportApi, onDesktop, readChoice, rememberChoice, startDownload, valueOf } from './asset-export'
import './export-dialog.css'

const FORMATS: Array<[ExportFormat, string]> = [['original', '原件'], ['png', 'PNG'], ['jpeg', 'JPEG'], ['webp', 'WebP']]
const SIZES: Array<[number | undefined, string]> = [[undefined, '原始尺寸'], [4096, '4096'], [2048, '2048'], [1024, '1024']]
const NOTES: Record<ExportFormat, string> = {
  original: '原样复制，文件内容不变。',
  png: '无损，保留透明。拍摄信息会去掉。',
  jpeg: '文件较小，透明处填白。拍摄信息会去掉。',
  webp: '文件最小，保留透明。拍摄信息会去掉。'
}

interface Outcome { text: string; failed: ExportFailure[]; receipt?: string }

export default function ExportDialog({ scope, ids, assets, close }: {
  scope: WorkScope
  ids: string[]
  assets: ReadonlyMap<string, Asset>
  close(): void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [choice, setChoice] = useState(readChoice)
  const [busy, setBusy] = useState(false)
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null)
  const [outcome, setOutcome] = useState<Outcome | null>(null)
  const [error, setError] = useState('')
  const desktop = onDesktop()
  const known = ids.map(id => assets.get(id)).filter((asset): asset is Asset => Boolean(asset))
  const videos = known.filter(asset => asset.fileType?.toLowerCase() === 'mp4').length
  const single = ids.length === 1 ? known[0] : undefined
  const converting = choice.format !== 'original'
  const request = { ...scope, assetIds: ids, format: choice.format, ...(converting && choice.maxEdge ? { maxEdge: choice.maxEdge } : {}) }

  useEffect(() => {
    const surface = dialog.current!
    surface.showModal()
    const stop = exportApi().onProgress(setProgress)
    return () => { stop(); surface.close() }
  }, [])

  const choose = (next: typeof choice) => { setChoice(next); rememberChoice(next); setOutcome(null); setError('') }
  const run = async (work: () => Promise<Outcome | null>) => {
    if (busy) return
    setBusy(true); setError(''); setOutcome(null); setProgress(null)
    try { setOutcome(await work()) }
    catch (reason) { setError(reason instanceof Error ? reason.message : '导出没有完成，请重试。') }
    finally { setBusy(false); setProgress(null) }
  }
  const save = () => run(async () => {
    if (!desktop) {
      const { fileName, failed } = await startDownload(request)
      return { text: `已开始下载 ${fileName}`, failed }
    }
    const result = valueOf(await exportApi().save(request))
    if (result.cancelled && !result.saved) return null
    const text = result.cancelled ? `已停止，导出了 ${result.saved} 份到“${result.place}”`
      : !result.saved ? '没有导出任何素材'
      : result.total === 1 ? `已导出“${result.place}”` : `已导出 ${result.saved} 份到“${result.place}”`
    return { text, failed: result.failed, receipt: result.receipt }
  })
  const copy = () => run(async () => {
    const { width, height } = valueOf(await exportApi().copy({ ...scope, assetIds: ids, format: 'png' }))
    return { text: `已复制图片，${width} × ${height}`, failed: [] }
  })

  return <dialog ref={dialog} className="organization-modal export-dialog glass" aria-label="导出素材"
    onCancel={event => { event.preventDefault(); if (!busy) close() }}
    onClose={() => {
      // A browser closes a dialog on the second Escape without asking. A running export keeps it, so its result can be read.
      if (dialog.current?.open) return
      if (busy) dialog.current?.showModal()
      else close()
    }}
    onPointerDown={event => { if (event.target === dialog.current && !busy) close() }}>
    <div className="export-body">
      <header><h2>{single ? '导出' : `导出 ${ids.length} 份`}</h2>
        <button className="icon" aria-label="关闭导出" disabled={busy} onClick={close}><X size={16} /></button></header>
      <div className="export-stack" data-count={Math.min(known.length, 4)} draggable={desktop && !busy}
        title={desktop ? '拖到其他应用或文件夹，直接放下原件' : undefined}
        onDragStart={event => { event.preventDefault(); void dragOut(scope, ids).catch(reason => setError(reason.message)) }}>
        {known.slice(0, 4).map(asset => <LibraryMedia key={asset.id} asset={asset} />)}
      </div>
      {single && <p className="export-name">{single.title}</p>}
      <div className="export-choice" role="radiogroup" aria-label="导出格式">
        {FORMATS.map(([value, label]) => <label key={value}><input type="radio" name="export-format" checked={choice.format === value} disabled={busy}
          onChange={() => choose({ ...choice, format: value })} /><span>{label}</span></label>)}
      </div>
      {converting && <div className="export-choice" role="radiogroup" aria-label="最长边">
        {SIZES.map(([value, label]) => <label key={label}><input type="radio" name="export-size" checked={choice.maxEdge === value} disabled={busy}
          onChange={() => choose({ format: choice.format, ...(value ? { maxEdge: value } : {}) })} /><span>{label}</span></label>)}
      </div>}
      <p className="export-note">{NOTES[choice.format]}{converting && choice.maxEdge ? ` 最长边 ${choice.maxEdge} 像素，小图不放大。` : ''}{converting && videos > 0 ? ` ${videos} 份视频需要选“原件”。` : ''}</p>
      {busy && progress && progress.total > 1 && <div className="export-progress"><progress aria-label="导出进度" value={progress.done} max={progress.total} />
        <span>{progress.done} / {progress.total}</span>
        <button onClick={() => void exportApi().cancel()}>停止</button></div>}
      <div role="status">{outcome && <p className="export-done"><Check size={15} aria-hidden />{outcome.text}
        {outcome.receipt && <button onClick={() => void exportApi().reveal(outcome.receipt!).then(valueOf).catch(reason => setError(reason.message))}>打开所在位置</button>}</p>}</div>
      {outcome && outcome.failed.length > 0 && <details className="export-failed" open><summary>{outcome.failed.length} 份没有导出</summary>
        <ul>{outcome.failed.map((item, index) => <li key={index}><strong>{item.title}</strong>{item.reason}</li>)}</ul></details>}
      {error && <p role="alert">{error}</p>}
      <footer>
        {desktop && single && !videos && <button disabled={busy} onClick={() => void copy()}><Copy size={14} aria-hidden />复制图片</button>}
        <button className="export-primary" autoFocus disabled={busy} onClick={() => void save()}><Download size={14} aria-hidden />{busy ? '正在导出…' : desktop ? '导出到…' : '下载'}</button>
      </footer>
    </div>
  </dialog>
}
