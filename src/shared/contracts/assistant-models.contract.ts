import { assistantQuants, type AssistantEngine, type AssistantQuant } from './assistant.contract'
export interface AssistantPart {
  role: 'weights' | 'ple' | 'projector' | 'draft-config' | 'draft'
  folder: string
  name: string
  bytes: number
  sha256: string
}
export interface AssistantBundle {
  quant: AssistantQuant
  repository: string
  revision: string
  standard: boolean
  ple: string
  fingerprint: string
  files: AssistantPart[]
  bytes: number
}
export type AssistantFileReport = {
  role: AssistantPart['role']
  state: 'missing' | 'unsafe' | 'mismatch' | 'verified' | 'unreadable'
}
export interface AssistantCatalog {
  engine: AssistantEngine | null
  engineVersion: string
  engineRevision: string
  archives: { name: string; bytes: number; sha256: string }[]
  draftRevision?: string
  processor: string
  memory: number
  version: string
  devices: {
    name: string
    driver?: string
    totalBytes: number | null
    freeBytes: number | null
    topology: string
  }[]
  eligible: boolean
  reason: string
  bundles: AssistantBundle[]
  recommendation: AssistantQuant | null
  active: AssistantQuant | null
}
export type AssistantCheck =
  { kind: 'verify'; requestId: string; quant: AssistantQuant } | { kind: 'cancel'; requestId: string }
export type AssistantCheckResult =
  { state: 'cancelled' } | { state: 'finished'; fingerprint: string; files: AssistantFileReport[] }

export function parseAssistantCheck(input: unknown): AssistantCheck {
  const invalid = () => {
    throw Error('请重新选择要核对的本机组合。')
  }
  if (!input || typeof input !== 'object' || Array.isArray(input)) return invalid()
  const { kind, requestId, quant } = input as Record<string, unknown>
  const keys = Object.keys(input)
  if (typeof requestId !== 'string' || !/^check:[a-zA-Z0-9-]{8,64}$/.test(requestId)) return invalid()
  if (kind === 'cancel' && keys.length === 2) return { kind, requestId }
  if (kind === 'verify' && keys.length === 3 && assistantQuants.includes(quant as AssistantQuant))
    return { kind, requestId, quant: quant as AssistantQuant }
  return invalid()
}
