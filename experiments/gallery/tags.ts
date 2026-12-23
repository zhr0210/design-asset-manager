import type { Asset } from './corpus.ts'
import { maxTagCount, type Detail, type PendingTag, type TagAction, type TagResult } from './sdk.ts'
export type Tagger = (png: string, signal: AbortSignal) => Promise<TagResult>
export interface TagProjection {
  tags: string[]
  pendingTags: PendingTag[]
}
/** Owns confirmed and suggested tags. Every read reflects saved state, and every decision commits on its own. */
export interface TagStore {
  include(assets: readonly Asset[]): Promise<void>
  /** Copies the tags an older gallery snapshot still holds. Safe to repeat. */
  seed(a: Asset): Promise<void>
  read(a: Asset): Promise<TagProjection>
  begin(
    a: Asset,
    requestId: string,
  ): Promise<{
    commit(result: TagResult, signal: AbortSignal): Promise<void>
    finish(state: 'failed' | 'cancelled'): Promise<void>
  }>
  decide(
    owner: string,
    a: Asset,
    tag: string,
    decision: 'confirm' | 'reject',
    check: () => void,
  ): Promise<void>
  add(a: Asset, tag: string): Promise<void>
  remove(a: Asset, tag: string): Promise<void>
  cancel(owner: string): void
  close(): Promise<void>
}
export function sameTags(a: Asset, saved: TagProjection) {
  const key = (tags: string[], pending: PendingTag[]) =>
    JSON.stringify([[...tags].sort(), pending.map((t) => [t.tag, t.at])])
  return key(confirmed(a), a.pendingTags ?? []) === key(saved.tags, saved.pendingTags)
}
/** True when the saved state already holds everything the action asked for. */
export function satisfied(action: TagAction, { tags, pendingTags }: TagProjection) {
  const has = (tag: string) => tags.includes(tag)
  return (
    [...(action.accept ?? []), ...(action.add ?? [])].every(has) &&
    !action.remove?.some(has) &&
    !action.reject?.some((tag) => pendingTags.some((t) => t.tag === tag))
  )
}
export function confirmed(a: Asset) {
  return a.tags ?? (a.tag ? [a.tag] : [])
}
export function detail(a: Asset): Detail {
  const png = Buffer.from(a.png, 'base64')
  const { id, name, folder, version, color, sha, description, ocr, prompt, revision } = a
  return structuredClone({
    id,
    name,
    folder,
    version,
    color,
    palette: a.palette,
    sha,
    description,
    ocr,
    prompt,
    revision,
    bytes: png.length,
    width: png.readUInt32BE(16),
    height: png.readUInt32BE(20),
    tags: confirmed(a),
    pendingTags: a.pendingTags ?? [],
    promptSource: a.origins?.prompt,
    revisionSource: a.origins?.revision,
  })
}
export function suggestions(a: Asset, result: TagResult, at: number) {
  if (!result.formatValid || !Array.isArray(result.tags) || result.tags.length > maxTagCount)
    throw Error('FORMAT')
  const pending = new Map(a.pendingTags?.map((t) => [t.tag, t]))
  for (const tag of result.tags) {
    if (typeof tag !== 'string' || !tag.trim() || tag !== tag.trim() || [...tag].length > 8)
      throw Error('FORMAT')
    if (!confirmed(a).includes(tag) && !pending.has(tag))
      pending.set(tag, { tag, at, model: result.model, elapsedMs: result.elapsedMs, inputVersion: a.version })
  }
  return [...pending.values()]
}
export function editTags(a: Asset, action: TagAction) {
  if (action.expectedVersion !== a.version) throw Error('CONFLICT')
  const tags = new Set(confirmed(a)),
    pending = new Map(a.pendingTags?.map((t) => [t.tag, t]))
  const seen = new Set()
  for (const key of ['accept', 'reject', 'add', 'remove'] as const) {
    const values = action[key]
    if (values === undefined) continue
    if (!Array.isArray(values) || values.length > 64) throw Error('INVALID')
    for (const tag of values) {
      if (
        typeof tag !== 'string' ||
        !tag.trim() ||
        tag.trim() !== tag ||
        [...tag].length > 32 ||
        /[\p{Cc}]/u.test(tag) ||
        seen.has(tag)
      )
        throw Error('INVALID')
      seen.add(tag)
      if ((key === 'accept' || key === 'reject') && !pending.has(tag)) throw Error('CONFLICT')
      if (key === 'remove' && !tags.delete(tag)) throw Error('CONFLICT')
      if (key === 'add' && tags.has(tag)) throw Error('INVALID')
      if (key === 'accept' || key === 'add') tags.add(tag)
      pending.delete(tag)
    }
  }
  if (!seen.size) throw Error('INVALID')
  return { ...a, tags: [...tags], pendingTags: [...pending.values()], version: a.version + 1 }
}
