import { validateWorkScope, workId, workRecord, type WorkScope } from './work-set.contract'

export const assistantLimit = 8
export const assistantModel = 'Qwen4-35B-A3B'
export const assistantRepository = 'unsloth/Qwen4-35B-A3B-GGUF'
export const assistantQuants = [
  'UD-IQ1_S',
  'UD-IQ1_M',
  'UD-IQ2_XXS',
  'UD-IQ2_XS',
  'UD-IQ2_S',
  'UD-IQ2_M',
  'UD-Q2_K_XL',
  'UD-IQ3_XXS',
  'UD-IQ3_S',
  'UD-Q3_K_XL',
  'UD-IQ4_XS',
  'UD-IQ4_NL',
  'UD-Q4_K_S',
  'UD-Q4_K_M',
  'UD-Q4_K_XL',
  'UD-Q5_K_S',
  'UD-Q5_K_M',
  'UD-Q5_K_XL',
  'UD-Q6_K',
  'UD-Q6_K_XL',
  'UD-Q8_K_XL',
] as const
export type AssistantQuant = (typeof assistantQuants)[number]
/** Splash and Strata run on this computer; Host is the owner's own inference machine. */
export type AssistantEngine = 'Splash' | 'Strata' | 'Host'
export function splashIdentity(repository: unknown, quant: unknown) {
  return typeof repository === 'string' && /^[a-zA-Z0-9_][a-zA-Z0-9_.-]{0,63}\/[a-zA-Z0-9_][a-zA-Z0-9_.-]{0,95}$/.test(repository)
    && typeof quant === 'string' && /^[a-zA-Z0-9_][a-zA-Z0-9_.-]{0,47}$/.test(quant)
}
export interface AssistantCapability {
  engine: AssistantEngine | null
  quant: string | null
  repository?: string
  ready: boolean
  tools: boolean
  /** The assistant can search the open library by itself, so a question needs no image. */
  library?: boolean
  maxImages: number
  reason: string
  controlled: boolean
}
export interface AssistantTarget {
  assetId: string
  revision: string
}
export type AssistantSurface = 'window' | 'inline'
export interface AssistantOpen extends WorkScope {
  /** The desktop app answers inside the workspace unless a separate window is asked for. */
  surface?: AssistantSurface
  /** The unsent question, when the conversation moves to another surface. */
  draft?: string
  targets: AssistantTarget[]
  append: boolean
}
export interface Attachment extends AssistantTarget {
  title: string
  thumbnail: string
}
/** An asset the assistant looked up. `ref` is the short number used in its answers, such as A3. */
export interface AssistantFound extends Attachment {
  ref: string
}
/** How answers name assets, for example A3. A colour such as #1A2B3C or a word containing A3 is not one. */
export const assetNumbers = /(?<![#0-9A-Za-z])A[1-9]\d{0,3}(?![0-9A-Za-z])/g
export interface AssistantTurn {
  id: string
  question: string
  text: string
  found: AssistantFound[]
}
export type AssistantTool =
  | { kind: 'read' | 'locate'; index: number }
  | { kind: 'compare'; index: number; other: number }
  | { kind: 'draft'; index: number; field: 'idea' | 'prompt'; text: string }
export type AssistantPhase =
  'idle' | 'queued' | 'loading' | 'streaming' | 'stopping' | 'stopped' | 'complete' | 'failed'
export interface AssistantReply {
  id: string
  question: string
  text: string
  order: AssistantTarget[]
  tools: AssistantTool[]
  /** What it did in the library, in order. */
  steps: string[]
  found: AssistantFound[]
}
export interface AssistantSnapshot extends WorkScope {
  sessionId: string
  version: number
  attachments: Attachment[]
  capability: AssistantCapability
  phase: AssistantPhase
  /** Earlier questions and answers of this conversation, oldest first. */
  turns: AssistantTurn[]
  reply: AssistantReply | null
  error: string
  pinned: boolean
  /** An unsent question that moved here with the conversation. Each move has its own id. */
  draft?: { id: string; text: string }
}
export type AssistantIntent =
  /** `prepare` says that a question is being written, without what it says. */
  | { kind: 'hide' | 'pin' | 'settings' | 'prepare' }
  | { kind: 'dock'; draft?: string }
  | { kind: 'show' | 'attach'; ref: string }
  | { kind: 'clear' | 'stop'; replyId: string | null }
  | { kind: 'remove'; assetId: string }
  | { kind: 'move'; assetId: string; by: 1 | -1 }
  | { kind: 'send'; question: string }
  | { kind: 'locate'; replyId: string; index: number }
  | { kind: 'suggest'; replyId: string; tool: number }
export type AssistantAction = AssistantIntent & { sessionId: string; version: number }
export interface AssistantPanelApi {
  read(): Promise<AssistantSnapshot | null>
  act(input: AssistantAction): Promise<AssistantSnapshot>
  onChanged(listener: () => void): () => void
}
export interface AssistantNavigation extends WorkScope {
  target?: AssistantTarget
  settings?: boolean
  /** The conversation returns from its own window to the workspace. */
  dock?: boolean
  suggestion?: AssistantSuggestion
}
export interface AssistantSuggestion extends AssistantTarget {
  field: 'idea' | 'prompt'
  text: string
  origin: string
  ticket: string
}
export interface AssistantApi extends AssistantPanelApi {
  models(): Promise<import('./assistant-models.contract').AssistantCatalog>
  check(input:import('./assistant-models.contract').AssistantCheck): Promise<import('./assistant-models.contract').AssistantCheckResult>
  open(input: AssistantOpen): Promise<{ surface: AssistantSurface; snapshot: AssistantSnapshot }>
  status(): Promise<AssistantCapability>
  onNavigate(listener: (intent: AssistantNavigation) => void): () => void
}
export const runningAssistant = (phase: AssistantPhase) =>
  ['queued', 'loading', 'streaming', 'stopping'].includes(phase)
function invalid(): never {
  throw Error('ASSISTANT_INVALID')
}
function input(value: unknown, keys: string[]) {
  const obj = workRecord(value, keys)
  if (keys.some(k => !Object.hasOwn(obj, k))) invalid()
  return obj
}
function body(value: unknown, limit: number) {
  if (typeof value !== 'string' || !value.trim() || value.length > limit || value.includes('\0')) invalid()
  return value.trim()
}
function unsent(value: unknown) {
  if (typeof value !== 'string' || value.length > 20000 || value.includes('\0')) invalid()
  return value
}
function ordinal(value: unknown, size: number) {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 1 || value > size) invalid()
  return value
}
export function parseAssistantOpen(value: unknown): AssistantOpen {
  const { surface, draft, ...rest } = workRecord(value, ['libraryIdentity', 'generation', 'append', 'targets', 'surface', 'draft'])
  if (surface !== undefined && surface !== 'window' && surface !== 'inline') invalid()
  const r = input(rest, ['libraryIdentity', 'generation', 'append', 'targets'])
  const scope = validateWorkScope({ libraryIdentity: r.libraryIdentity, generation: r.generation })
  if (typeof r.append !== 'boolean' || !Array.isArray(r.targets) || r.targets.length > assistantLimit) invalid()
  const targets = r.targets.map(v => {
    const item = input(v, ['assetId', 'revision'])
    return { assetId: workId(item.assetId), revision: workId(item.revision) }
  })
  if (new Set(targets.map(t => t.assetId)).size !== targets.length) invalid()
  return { ...scope, targets, append: r.append, ...(surface ? { surface: surface as AssistantSurface } : {}), ...(draft !== undefined ? { draft: unsent(draft) } : {}) }
}
export function parseAssistantAction(value: unknown): AssistantAction {
  const r = value as Record<string, unknown>
  const kind = r?.kind
  const fields = ['sessionId', 'version', 'kind']
  const base = { sessionId: workId(r?.sessionId), version: ordinal(r?.version, Number.MAX_SAFE_INTEGER) }
  switch (kind) {
    case 'stop':
    case 'clear':
      input(value, [...fields, 'replyId'])
      return { ...base, kind, replyId: r.replyId === null ? null : workId(r.replyId) }
    case 'hide':
    case 'pin':
    case 'settings':
    case 'prepare':
      input(value, fields)
      return { ...base, kind }
    case 'dock':
      input(value, r.draft === undefined ? fields : [...fields, 'draft'])
      return { ...base, kind, ...(r.draft === undefined ? {} : { draft: unsent(r.draft) }) }
    case 'show':
    case 'attach':
      input(value, [...fields, 'ref'])
      if (typeof r.ref !== 'string' || !/^A[1-9]\d{0,3}$/.test(r.ref)) invalid()
      return { ...base, kind, ref: r.ref }
    case 'remove':
      input(value, [...fields, 'assetId'])
      return { ...base, kind, assetId: workId(r.assetId) }
    case 'move':
      input(value, [...fields, 'assetId', 'by'])
      if (r.by !== 1 && r.by !== -1) invalid()
      return { ...base, kind, assetId: workId(r.assetId), by: r.by }
    case 'send':
      input(value, [...fields, 'question'])
      return { ...base, kind, question: body(r.question, 4000) }
    case 'locate':
      input(value, [...fields, 'replyId', 'index'])
      return { ...base, kind, replyId: workId(r.replyId), index: ordinal(r.index, assistantLimit) }
    case 'suggest':
      input(value, [...fields, 'replyId', 'tool'])
      return { ...base, kind, replyId: workId(r.replyId), tool: ordinal(r.tool, 16) }
    default:
      return invalid()
  }
}
export function parseAssistantTool(value: unknown, size: number): AssistantTool {
  const r = value as Record<string, unknown>
  const kind = r?.kind,
    index = ordinal(r?.index, size)
  if (kind === 'locate' || kind === 'read') {
    input(r, ['kind', 'index'])
    return { kind, index }
  }
  if (kind === 'compare') {
    input(r, ['kind', 'index', 'other'])
    const other = ordinal(r.other, size)
    if (other === index) invalid()
    return { kind, index, other }
  }
  if (kind === 'draft') {
    input(r, ['kind', 'index', 'field', 'text'])
    if (r.field !== 'idea' && r.field !== 'prompt') invalid()
    return { kind, index, field: r.field, text: body(r.text, 8000) }
  }
  return invalid()
}
