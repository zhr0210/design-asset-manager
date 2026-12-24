export const version = '0.2-experimental'
export type Right = 'search' | 'preview' | 'propose' | 'receipt' | 'analyze' | 'stage' | 'details' | 'copy'
export const maxTagCount = 8
export interface Query {
  offset?: number
  query: string
  folder?: string
  color?: string
  mode?: 'text' | 'rrf' | 'guided'
}
export interface Origin {
  model: string
  question: string
  inputs: { id: string; name: string; version: number }[]
  edited: boolean
  location: 'local'
  consent: true
  cost: 0
}
export type Origins = Partial<Record<'prompt' | 'revision', Origin>>
type Reference<Kind extends string> = string & { readonly referenceKind?: Kind }
export type AssetRef = Reference<'asset'>
export type TemporaryRef = Reference<'temporary'>
export type AnalysisId = Reference<'analysis'>
export type ProposalId = Reference<'proposal'>
export interface Hit {
  origins?: Origins
  draftKey?: string
  source?: string
  ref: AssetRef
  name: string
  version: number
  folder: string
  reason: string
  color: string
  revision?: string
  prompt?: string
  note?: string
}
export type Receipt =
  | { state: 'pending' | 'unknown' | 'committed' | 'rejected' | 'expired' }
  | { state: 'conflict'; current?: string; staleAttachment?: boolean; draft: string }
export interface Progress {
  stage?: 'admitting' | 'loading' | 'generating' | 'completed' | 'cancelled' | 'failed'
  partialText?: string
  elapsedMs?: number
}
export type Job = Progress &
  ({ state: 'running' | 'cancelled' | 'failed' } | { state: 'done'; output: string })
export interface Client {
  detail(ref: AssetRef): Detail
  fullImage(ref: AssetRef): Buffer
  inferTags(ref: AssetRef, consent: true, requestId?: string): Promise<TagResult>
  cancelTags(id: string): void
  /** Only for a gallery that keeps tags in its own snapshot. */
  applyTags(ref: AssetRef, action: TagAction): { ref: AssetRef; version: number }
  /** Works with either tag owner. PARTIAL means some of the action was saved: read latest() before going on. */
  editTags(ref: AssetRef, action: TagAction): Promise<{ ref: AssetRef; version: number }>
  stage(png: string, origin: { parent: AssetRef } | { source: string }): Promise<TemporaryRef>
  discard(ref: TemporaryRef): void
  offer(temp: TemporaryRef, requestId?: ProposalId): ProposalId
  start(
    refs: (AssetRef | TemporaryRef)[],
    question: string,
    consent: boolean,
    requestId?: AnalysisId,
  ): AnalysisId
  status(id: AnalysisId): Job
  cancel(id: AnalysisId): void
  discover(): Right[]
  search(
    input: Query,
  ): Promise<{ items: Hit[]; degraded: boolean; scope: number; coverage: number; total: number }>
  latest(ref: AssetRef): Pick<Hit, 'ref' | 'version' | 'prompt' | 'revision'>
  copy(ref: AssetRef): Promise<{ png: string; sha: string }>
  preview(ref: AssetRef): Promise<{ png: string; sha: string }>
  propose(
    ref: AssetRef,
    prompt: string,
    companion?: AssetRef,
    field?: 'revision' | 'prompt',
    requestId?: ProposalId,
    analysis?: AnalysisId,
  ): ProposalId
  receipt(id: ProposalId): Receipt
}
export type PluginEvent =
  | { type: 'selection'; sequence: number; refs: string[] }
  | { type: 'layout'; epoch: number; count: number }
  | { type: 'library'; sequence: number }
  | { type: 'reread' }
  | { type: 'invoke' }
  | { type: 'crash' }
export type Contribution =
  | {
      type: 'register'
      api: typeof version
      permissions: ['selection', 'preview']
      panel: 'selection-preview'
      view: 'list'
      command: 'preview'
      when: 'selected'
    }
  | { type: 'snapshot' }
  | { type: 'rows'; epoch: number; labels: string[]; thumbnail: number }
  | { type: 'available'; sequence: number; enabled: boolean }
  | { type: 'preview'; sequence: number; ref: string }

export interface TagResult {
  tags: string[]
  model: string
  elapsedMs: number
  rawLength: number
  formatValid: boolean
}
export type PendingTag = Pick<TagResult, 'model'> & {
  tag: string
  at: number
  /** Known only to galleries that keep tags in their own snapshot. */
  elapsedMs?: number
  inputVersion?: number
}
export interface TagAction {
  accept?: string[]
  reject?: string[]
  add?: string[]
  remove?: string[]
  expectedVersion: number
  requestId?: string
}
export interface Detail {
  id: string
  name: string
  folder: string
  version: number
  color: string
  palette: { hex: string; ratio: number }[]
  width: number
  height: number
  bytes: number
  sha: string
  tags: string[]
  pendingTags: PendingTag[]
  description: string
  ocr: string
  prompt: string
  revision?: string
  promptSource?: Origin
  revisionSource?: Origin
}
