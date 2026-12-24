import { randomUUID } from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import type { ActiveLibraryHost } from '../../shared/contracts/active-library.contract'
import { EXPORT_DOWNLOAD_LIMIT, parseExportRequest, type ExportDownload, type ExportFailure, type ExportRequest, type ExportResult } from '../../shared/contracts/asset-export.contract'
import { workZipEntryNames } from '../../shared/contracts/work-delivery-names'
import { createBoundedWorkZip, WORK_ZIP_MAX_BYTES } from '../work-mode/bounded-work-zip'
import { convertPicture } from './convert'

const DOWNLOAD_LIFETIME = 5 * 60_000
const DRAG_LIMIT = 20
const TYPES: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', webp: 'image/webp', svg: 'image/svg+xml', mp4: 'video/mp4', zip: 'application/zip' }

interface Copy { title: string; fileName: string; bytes: Uint8Array }

export interface AssetExportDesktop {
  /** Null when the user closes the panel. */
  chooseFile(fileName: string): Promise<string | null>
  chooseFolder(): Promise<string | null>
  reveal(file: string): void
  startDrag(files: string[]): Promise<void>
  copyPicture(png: Uint8Array): void
}

/** Hands library files to the user as independent copies. Originals are only ever read. */
export function createAssetExport(deps: {
  host: Pick<ActiveLibraryHost, 'inspect' | 'readOriginalFile' | 'readAssetContext'>
  desktop: AssetExportDesktop
  /** Emptied at start, and holds only copies made for dragging out. */
  dragDirectory: string
  progress(owner: string, value: { done: number; total: number }): void
}) {
  const active = new Map<string, AbortController>()
  let cleared: Promise<void> = Promise.resolve()
  const revealable = new Map<string, { owner: string; file: string }>()
  const downloads = new Map<string, { owner: string; expires: number; type: string; fileName: string; bytes: Uint8Array }>()

  const assertCurrent = (request: ExportRequest) => {
    const state = deps.host.inspect()
    if (state.state !== 'ready' || state.identity !== request.libraryIdentity || state.generation !== request.generation)
      throw Error('资料库已切换，请重新选择素材。')
  }

  const produce = async (request: ExportRequest, assetId: string): Promise<Copy> => {
    const file = await deps.host.readOriginalFile({ libraryIdentity: request.libraryIdentity, generation: request.generation, assetId })
    const extension = file.format === 'jpeg' ? 'jpg' : file.format
    const named = (ending: string) => {
      const stem = file.title.replace(/\.(png|jpe?g|webp|svg|mp4)$/i, '')
      return workZipEntryNames([(stem.replace(/[\\/]/g, '-') || '素材') + '.' + ending])[0]
    }
    if (request.format === 'original') return { title: file.title, fileName: named(extension), bytes: file.bytes }
    if (file.format === 'mp4') throw Error('视频只能导出原件。')
    const { bytes } = await convertPicture(file.bytes, file.format, request.format, request.maxEdge)
    return { title: file.title, fileName: named(request.format === 'jpeg' ? 'jpg' : request.format), bytes }
  }

  /** One at a time, so a large selection never holds more than one picture in memory. */
  const each = async (owner: string, request: ExportRequest, use: (copy: Copy) => Promise<void>) => {
    if (active.has(owner)) throw Error('上一次导出还没有结束。')
    const abort = new AbortController()
    active.set(owner, abort)
    const failed: ExportFailure[] = []
    let saved = 0
    try {
      for (const [index, assetId] of request.assetIds.entries()) {
        if (abort.signal.aborted) break
        assertCurrent(request)
        let title = ''
        try {
          const copy = await produce(request, assetId)
          title = copy.title
          if (abort.signal.aborted) break
          await use(copy)
          saved++
        } catch (error) {
          if (isFull(error)) throw Error(`磁盘空间不足，已导出 ${saved} 份。`)
          title ||= await deps.host.readAssetContext([assetId]).then(({ assets }) => assets[0]?.title, () => undefined) || `第 ${index + 1} 份`
          failed.push({ title, reason: describe(error) })
        }
        deps.progress(owner, { done: index + 1, total: request.assetIds.length })
      }
      return { saved, failed, cancelled: abort.signal.aborted }
    } finally { if (active.get(owner) === abort) active.delete(owner) }
  }

  const only = async (owner: string, request: ExportRequest) => {
    let copy: Copy | undefined
    const { failed } = await each(owner, request, async value => { copy = value })
    if (!copy) throw Error(failed[0]?.reason ?? '导出已取消。')
    return copy
  }

  return {
    async save(owner: string, value: unknown): Promise<ExportResult> {
      const request = parseExportRequest(value), total = request.assetIds.length
      assertCurrent(request)
      const receipt = randomUUID()
      if (total === 1) {
        const copy = await only(owner, request)
        const target = await deps.desktop.chooseFile(copy.fileName)
        if (!target) return { saved: 0, total, failed: [], cancelled: true }
        await assertOutsideLibrary(path.dirname(target))
        await replaceFile(target, copy.bytes)
        remember(receipt, owner, target)
        return { saved: 1, total, failed: [], place: path.basename(target), receipt }
      }
      const folder = await deps.desktop.chooseFolder()
      if (!folder) return { saved: 0, total, failed: [], cancelled: true }
      await assertOutsideLibrary(folder)
      let first: string | undefined
      const result = await each(owner, request, async copy => {
        const file = await writeNew(folder, copy.fileName, copy.bytes)
        first ??= file
      })
      if (first) remember(receipt, owner, first)
      return { ...result, total, place: path.basename(folder), ...(first ? { receipt } : {}) }
    },

    async download(owner: string, value: unknown): Promise<ExportDownload> {
      const request = parseExportRequest(value), total = request.assetIds.length
      assertCurrent(request)
      if (total > EXPORT_DOWNLOAD_LIMIT) throw Error(`浏览器一次最多下载 ${EXPORT_DOWNLOAD_LIMIT} 份，请分批下载或在桌面版导出。`)
      let file: { fileName: string; bytes: Uint8Array }, failed: ExportFailure[] = []
      if (total === 1) file = await only(owner, request)
      else {
        const copies: Copy[] = []
        let size = 0
        const result = await each(owner, request, async copy => {
          size += copy.bytes.byteLength
          if (size > WORK_ZIP_MAX_BYTES) { active.get(owner)?.abort(); throw Error('TOO_LARGE') }
          copies.push(copy)
        })
        if (size > WORK_ZIP_MAX_BYTES) throw Error('这些文件合计超过 96 MB，请分批下载或在桌面版导出。')
        if (result.cancelled) throw Error('导出已取消。')
        if (!copies.length) throw Error(result.failed[0]?.reason ?? '没有可以导出的素材。')
        failed = result.failed
        file = { fileName: `素材 ${copies.length} 份.zip`, bytes: await createBoundedWorkZip(copies.map(c => ({ name: c.fileName, bytes: c.bytes }))) }
      }
      for (const [id, held] of downloads) if (held.owner === owner || held.expires < Date.now()) downloads.delete(id)
      const id = randomUUID()
      downloads.set(id, { owner, expires: Date.now() + DOWNLOAD_LIFETIME, fileName: file.fileName, bytes: file.bytes,
        type: TYPES[path.extname(file.fileName).slice(1)] ?? 'application/octet-stream' })
      return { reference: '/media/export/' + id, fileName: file.fileName, failed }
    },

    /** The server has checked the session; the random name is known only to the page that asked. */
    readDownload(id: string) {
      const held = downloads.get(id)
      if (!held || held.expires < Date.now()) throw Error('MEDIA_DENIED')
      return { bytes: held.bytes, type: held.type, fileName: held.fileName }
    },

    async drag(owner: string, value: unknown) {
      const request = parseExportRequest(value)
      assertCurrent(request)
      if (request.assetIds.length > DRAG_LIMIT) throw Error(`一次最多拖出 ${DRAG_LIMIT} 份，更多请用“导出”。`)
      const folder = path.join(deps.dragDirectory, randomUUID()), files: string[] = []
      await cleared.catch(() => {})
      await fs.mkdir(folder, { recursive: true, mode: 0o700 })
      const { failed } = await each(owner, request, async copy => { files.push(await writeNew(folder, copy.fileName, copy.bytes)) })
      if (!files.length) throw Error(failed[0]?.reason ?? '没有可以拖出的素材。')
      await deps.desktop.startDrag(files)
      return { count: files.length, failed }
    },

    async copy(owner: string, value: unknown) {
      const request = parseExportRequest(value)
      assertCurrent(request)
      if (request.assetIds.length !== 1) throw Error('一次只能复制一张图片。')
      const file = await deps.host.readOriginalFile({ libraryIdentity: request.libraryIdentity, generation: request.generation, assetId: request.assetIds[0] })
      if (file.format === 'mp4') throw Error('视频不能作为图片复制。')
      const picture = await convertPicture(file.bytes, file.format, 'png', request.maxEdge ?? 4096)
      deps.desktop.copyPicture(picture.bytes)
      return { width: picture.width, height: picture.height }
    },

    reveal(owner: string, receipt: unknown) {
      const held = typeof receipt === 'string' ? revealable.get(receipt) : undefined
      if (!held || held.owner !== owner) throw Error('这次导出的位置已经不可用。')
      deps.desktop.reveal(held.file)
    },
    cancel(owner: string) { active.get(owner)?.abort() },
    release(owner: string) {
      active.get(owner)?.abort()
      for (const [id, held] of downloads) if (held.owner === owner) downloads.delete(id)
      for (const [id, held] of revealable) if (held.owner === owner) revealable.delete(id)
    },
    /** Receivers read a dragged copy right away, so leftovers go at the next start. */
    clearDragged() { return cleared = fs.rm(deps.dragDirectory, { recursive: true, force: true }) }
  }

  function remember(receipt: string, owner: string, file: string) {
    for (const [id, held] of revealable) if (held.owner === owner) revealable.delete(id)
    revealable.set(receipt, { owner, file })
  }
}
export type AssetExport = ReturnType<typeof createAssetExport>

const isFull = (error: unknown) => Boolean(error && typeof error === 'object' && 'code' in error && error.code === 'ENOSPC')

function describe(error: unknown) {
  const message = error instanceof Error ? error.message : ''
  return /[\u4e00-\u9fa5]/.test(message) && !/[\n/\\]/.test(message) ? message : '无法写入或转换这份素材。'
}

async function assertOutsideLibrary(folder: string) {
  for (let parent = await fs.realpath(folder); ; parent = path.dirname(parent)) {
    if (await fs.lstat(path.join(parent, '.dam', 'library.sqlite')).then(() => true, () => false))
      throw Error('不能导出到资料库内部，请选择其他文件夹。')
    if (path.dirname(parent) === parent) return
  }
}

async function writeNew(folder: string, fileName: string, bytes: Uint8Array) {
  const { name, ext } = path.parse(fileName)
  for (let copy = 1; copy < 10_000; copy++) {
    const file = path.join(folder, copy === 1 ? fileName : `${name} ${copy}${ext}`)
    try { await writeWhole(file, bytes); return file }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error }
  }
  throw Error('这个文件夹里同名文件太多。')
}

/** The save panel already asked about replacing; the old file stays until the new one is complete. */
async function replaceFile(target: string, bytes: Uint8Array) {
  const temporary = path.join(path.dirname(target), '.' + randomUUID() + '.tmp')
  await writeWhole(temporary, bytes)
  try { await fs.rename(temporary, target) } catch (error) { await fs.rm(temporary, { force: true }); throw error }
}

async function writeWhole(file: string, bytes: Uint8Array) {
  const handle = await fs.open(file, 'wx')
  let complete = false
  try { await handle.writeFile(bytes); await handle.sync(); complete = true }
  finally { await handle.close(); if (!complete) await fs.rm(file, { force: true }) }
}
