export const version = '0.1-experimental'
export type Right = 'search' | 'preview' | 'propose' | 'receipt' | 'analyze' | 'stage' | 'details' | 'copy'
export interface Query {
  query: string
  folder?: string
  color?: string
  mode?: 'text' | 'rrf' | 'guided'
}
export interface Hit {
  source?: string
  ref: string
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
  | { state: 'pending' | 'unknown' | 'committed' | 'rejected' }
  | { state: 'conflict'; current?: string; staleAttachment?: boolean; draft: string }
export type Job = { state: 'running' | 'cancelled' | 'failed' } | { state: 'done'; output: string }
export interface Client {
  stage(png: string, origin: { parent: string } | { source: string }): Promise<string>
  discard(ref: string): void
  offer(temp: string): string
  start(refs: string[], question: string, consent: boolean): string
  status(id: string): Job
  cancel(id: string): void
  discover(): Right[]
  search(
    input: Query,
  ): Promise<{ items: Hit[]; degraded: boolean; scope: number; coverage: number; total: number }>
  copy(ref: string): Promise<{ png: string; sha: string }>
  preview(ref: string): Promise<{ png: string; sha: string }>
  propose(ref: string, prompt: string, companion?: string, field?: 'revision' | 'prompt'): string
  receipt(id: string): Receipt
}
export type PluginEvent =
  | { type: 'selection'; sequence: number; refs: string[] }
  | { type: 'layout'; epoch: number; count: number }
  | { type: 'invoke' }
  | { type: 'crash' }
export type Contribution =
  | {
      type: 'register'
      api: typeof version
      permissions: ['selection', 'preview']
      view: 'list'
      command: 'preview'
      when: 'selected'
    }
  | { type: 'rows'; epoch: number; labels: string[]; thumbnail: number }
  | { type: 'available'; sequence: number; enabled: boolean }
  | { type: 'preview'; sequence: number; ref: string }
