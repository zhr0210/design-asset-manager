import { workId, workRecord } from './work-set.contract'

/** Rights an outside program can hold. None of them writes to the library. */
export const TOOL_SCOPES = ['search', 'preview', 'propose'] as const
export type ToolScope = typeof TOOL_SCOPES[number]

export interface ToolGrant { id: string; name: string; scopes: ToolScope[]; createdAt: string; lastUsedAt: string | null }
export interface ProposedChanges { addTags: string[]; description: string | null; folder: { id: string; name: string } | null }
export interface ToolProposal {
  id: string
  tool: string
  createdAt: string
  reason: string
  asset: { id: string; title: string; preview: string }
  /** What the library holds now, shown beside the proposed value. */
  current: { tags: string[]; description: string }
  changes: ProposedChanges
}
export interface ExternalTools {
  enabled: boolean
  address: string | null
  error: string | null
  grants: ToolGrant[]
  proposals: ToolProposal[]
}
export interface ProposalDecision {
  id: string
  accept: boolean
  /** The parts the user kept. Ignored when the proposal is declined. */
  addTags: string[]
  description: boolean
  folder: boolean
  /** The description on screen; a later edit elsewhere is never overwritten. */
  seenDescription: string
}
export type ToolsAnswer<T> = { ok: true; value: T } | { ok: false; error: string }
export interface ExternalToolsApi {
  read(): Promise<ToolsAnswer<ExternalTools>>
  enable(enabled: boolean): Promise<ToolsAnswer<ExternalTools>>
  /** The key is returned once and only its digest is kept. */
  grant(input: { name: string; scopes: ToolScope[] }): Promise<ToolsAnswer<{ key: string; tools: ExternalTools }>>
  revoke(id: string): Promise<ToolsAnswer<ExternalTools>>
  decide(input: ProposalDecision): Promise<ToolsAnswer<ExternalTools>>
  onChanged(listener: () => void): () => void
}
export const EXTERNAL_TOOLS_CHANGED = 'external-tools:changed'

/** Trims a one-line label from outside; null when it cannot be shown safely. */
export function plainLabel(value: unknown, limit: number): string | null {
  if (typeof value !== 'string') return null
  const text = value.normalize('NFC').trim()
  return text && [...text].length <= limit && !/[\p{Cc}\p{Zl}\p{Zp}\u202a-\u202e\u2066-\u2069]/u.test(text) ? text : null
}

export function parseGrantInput(value: unknown): { name: string; scopes: ToolScope[] } {
  const r = workRecord(value, ['name', 'scopes']), name = plainLabel(r.name, 60)
  if (!name) throw Error('请填写这个工具的名称，最多 60 个字。')
  if (!Array.isArray(r.scopes) || !r.scopes.length || r.scopes.some(scope => !TOOL_SCOPES.includes(scope))) throw Error('请至少选择一项权限。')
  return { name, scopes: TOOL_SCOPES.filter(scope => (r.scopes as unknown[]).includes(scope)) }
}

export function parseDecision(value: unknown): ProposalDecision {
  const r = workRecord(value, ['id', 'accept', 'addTags', 'description', 'folder', 'seenDescription'])
  if (typeof r.accept !== 'boolean' || typeof r.description !== 'boolean' || typeof r.folder !== 'boolean' || typeof r.seenDescription !== 'string' ||
    !Array.isArray(r.addTags) || r.addTags.some(tag => typeof tag !== 'string')) throw Error('请重新核对这条建议。')
  return { id: workId(r.id), accept: r.accept, addTags: r.addTags as string[], description: r.description, folder: r.folder, seenDescription: r.seenDescription }
}
