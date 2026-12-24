import { createHash } from 'node:crypto'
import sharp from 'sharp'
import type { ActiveLibraryHost } from '../../shared/contracts/active-library.contract'
import type { AssistantTarget, Attachment } from '../../shared/contracts/assistant.contract'
import type { WorkScope } from '../../shared/contracts/work-set.contract'
import type { VisualSession } from '../visual-ai/visual-admission'

export type AssistantLibrary = Pick<
  ActiveLibraryHost,
  'readVisualSession' | 'readAssetContext' | 'readVisualPreview'
>
export interface BoundImage {
  attachment: Attachment
  previewGeneration: string
  digest: string
}
export interface BoundLibrary extends WorkScope, VisualSession {}
export function requireSameSession(binding: BoundLibrary, live: VisualSession) {
  if (binding.sessionToken !== live.sessionToken || binding.leaseIdentity !== live.leaseIdentity)
    throw Error('ASSISTANT_REVOKED')
}
export async function checkImages(host: AssistantLibrary, binding: BoundLibrary, images: BoundImage[]) {
  if (images.length) {
    const rows = await host.readAssetContext(images.map(i => i.attachment.assetId))
    for (const { attachment, previewGeneration } of images) {
      const row = rows.assets.find(a => a.id === attachment.assetId)
      if (!row || row.revision !== attachment.revision || row.thumbnailRef !== previewGeneration)
        throw Error('ASSISTANT_SOURCE_CHANGED')
    }
  }
  requireSameSession(
    binding,
    await host.readVisualSession({ libraryIdentity: binding.libraryIdentity, generation: binding.generation }),
  )
}
const digest = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex')
async function read(
  host: AssistantLibrary,
  binding: BoundLibrary,
  target: AssistantTarget,
  previewGeneration: string,
) {
  const { libraryIdentity, generation, sessionToken } = binding
  return host.readVisualPreview({
    libraryIdentity,
    generation,
    sessionToken,
    assetId: target.assetId,
    assetRevision: target.revision,
    previewGeneration,
  })
}
export async function boundPreview(host: AssistantLibrary, binding: BoundLibrary, image: BoundImage) {
  const bytes = await read(host, binding, image.attachment, image.previewGeneration)
  if (digest(bytes) !== image.digest) throw Error('ASSISTANT_SOURCE_CHANGED')
  return bytes
}
const small = (bytes: Uint8Array) => sharp(bytes, { limitInputPixels: 50000000 }).rotate()
  .resize(96, 96, { fit: 'inside', withoutEnlargement: true })
/** Current titles, revisions and small pictures of assets the assistant mentions. A missing picture stays empty. */
export async function describeFound(host: AssistantLibrary, binding: BoundLibrary, ids: readonly string[]): Promise<Attachment[]> {
  if (!ids.length) return []
  const { assets } = await host.readAssetContext(ids)
  const found = await Promise.all(ids.map(async id => {
    const row = assets.find(asset => asset.id === id)
    if (!row) return
    const target = { assetId: id, revision: row.revision }
    const thumbnail = row.thumbnailRef ? await read(host, binding, target, row.thumbnailRef)
      .then(bytes => small(bytes).flatten({ background: '#fff' }).jpeg({ quality: 72 }).toBuffer())
      .then(jpeg => 'data:image/jpeg;base64,' + jpeg.toString('base64'), () => '') : ''
    return { ...target, title: row.title, thumbnail }
  }))
  return found.filter(entry => entry !== undefined)
}
export async function bindImages(
  host: AssistantLibrary,
  binding: BoundLibrary,
  targets: AssistantTarget[],
  live: () => boolean,
) {
  const images: BoundImage[] = []
  if (targets.length) {
    const rows = await host.readAssetContext(targets.map(t => t.assetId))
    for (const t of targets) {
      if (!live()) throw Error('ASSISTANT_REVOKED')
      const row = rows.assets.find(a => a.id === t.assetId)
      if (!row || row.revision !== t.revision || !row.thumbnailRef) throw Error('ASSISTANT_SOURCE_CHANGED')
      if (row.fileType?.toLowerCase() === 'mp4') throw Error('ASSISTANT_STILLS_ONLY')
      const bytes = await read(host, binding, t, row.thumbnailRef)
      if (!live()) throw Error('ASSISTANT_REVOKED')
      const thumb = await small(bytes).png().toBuffer()
      images.push({
        attachment: { ...t, title: row.title, thumbnail: 'data:image/png;base64,' + thumb.toString('base64') },
        previewGeneration: row.thumbnailRef,
        digest: digest(bytes),
      })
    }
  }
  if (!live()) throw Error('ASSISTANT_REVOKED')
  await checkImages(host, binding, images)
  return images
}
