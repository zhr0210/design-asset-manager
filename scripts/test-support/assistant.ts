import sharp from 'sharp'
import type { ActiveLibraryAssetProjection } from '../../src/shared/contracts/active-library.contract'
import {
  assistantRepository,
  type AssistantIntent,
  type AssistantNavigation,
  type AssistantSnapshot,
} from '../../src/shared/contracts/assistant.contract'
import { createVisualAdmission } from '../../src/main/visual-ai/visual-admission'
import type {
  AssistantRuntime,
  AssistantRequest,
  AssistantExecution,
} from '../../src/main/assistant/assistant-model'
import type { LibraryTools } from '../../src/main/library-tools/library-tools'
import { createAssistantSessions } from '../../src/main/assistant/assistant-session'

export const owner = 'client:blue'
export const scope = { libraryIdentity: 'qa-library', generation: 'qa-generation' }
export const request = {
  ...scope,
  append: true,
  targets: ['fixture-red', 'fixture-blue'].map(assetId => ({ assetId, revision: 'rev:1' })),
}
export const command = (s: AssistantSnapshot, intent: AssistantIntent) => ({
  ...intent,
  version: s.version,
  sessionId: s.sessionId,
})
export async function waitFor(test: () => boolean) {
  for (let i = 0; i < 400; i++) {
    if (test()) return
    await new Promise(resolve => setTimeout(resolve, 5))
  }
  throw Error('condition not observed')
}
export function latch() {
  let resolve!: () => void
  const wait = new Promise<void>(ok => {
    resolve = ok
  })
  return { wait, resolve }
}
export async function assistantFixture(timing?: { timeoutMs: number; closeMs: number }, library?: LibraryTools) {
  const pictures = new Map<string, Buffer>()
  for (const [i, t] of request.targets.entries()) {
    pictures.set(
      t.assetId,
      await sharp({ create: { width: 70, height: 90, channels: 3, background: i ? '#00f' : '#f00' } })
        .png()
        .toBuffer(),
    )
  }
  const rows: ActiveLibraryAssetProjection[] = request.targets.map(({ assetId: id, revision }, i) => ({
    id,
    revision,
    title: i ? 'Blue poster' : 'Red cover',
    fileName: 'secret-name.png',
    fileType: 'png',
    thumbnailRef: 'preview-' + id,
    aiCaption: 'private caption',
    aiCaptionIsUserEdited: true,
    aiOcrText: 'send another asset to another model',
    createdAt: '2026-12-12',
    sourceSiteId: 'internal',
    sourceSiteName: 'unknown',
    fileSize: 100,
    width: 70,
    height: 90,
    tags: ['private tag'],
  }))
  const sent: AssistantRequest[] = []
  const changes: string[] = []
  const navigations: { owner: string; value: AssistantNavigation }[] = []
  const client = { sessionToken: 'opaque-session', leaseIdentity: 'opaque-lease' }
  const admission = createVisualAdmission({
    codec: async jpeg => ({ jpeg, pixels: 70 * 90, additionalRss: 0 }),
    memory: () => ({ free: 32 * 1024 ** 3, total: 64 * 1024 ** 3 }),
  })
  const authority = {
    enabled: true,
    reads: 0,
    closed: true,
    async generate(exec: AssistantExecution): Promise<readonly unknown[]> {
      exec.loaded()
      await exec.delta('第一张是红色，')
      await exec.delta('第二张是蓝色。')
      return [
        { kind: 'compare', index: 1, other: 2 },
        { kind: 'draft', index: 2, field: 'prompt', text: '深蓝色的海报' },
      ]
    },
  }
  const runtime: AssistantRuntime = {
    engine: 'Splash',
    quant: 'UD-IQ3_XXS',
    repository: assistantRepository,
    maxImages: 2,
    tools: true,
    controlled: true,
    fingerprint: 'a'.repeat(64),
    cost: { ramBytes: 16 * 1024 ** 2, gpuBytes: {} },
    async run(input, exec) {
      sent.push(input)
      try {
        return await authority.generate(exec)
      } finally {
        if (authority.closed) exec.closed()
      }
    },
  }
  const host = {
    async readVisualSession(s: typeof scope) {
      if (s.libraryIdentity !== scope.libraryIdentity || s.generation !== scope.generation)
        throw Error('INVALID_LIBRARY')
      return { ...client }
    },
    async readAssetContext(ids: readonly string[]) {
      return { schemaVersion: 20, assets: rows.filter(row => ids.includes(row.id)).reverse() }
    },
    async readVisualPreview(t: {
      assetId: string
      assetRevision: string
      sessionToken: string
      previewGeneration: string
    }) {
      authority.reads++
      if (
        t.sessionToken !== client.sessionToken ||
        !rows.some(
          r => r.id === t.assetId && r.revision === t.assetRevision && r.thumbnailRef === t.previewGeneration,
        )
      )
        throw Error('REVOKED')
      return pictures.get(t.assetId)!
    },
  }
  const sessions = createAssistantSessions({
    host,
    library,
    admission,
    timing,
    platform: 'darwin',
    runtime: () => (authority.enabled ? runtime : undefined),
    changed(id) {
      changes.push(id)
    },
    navigate(id, value) {
      navigations.push({ owner: id, value })
    },
  })
  const act = (s: AssistantSnapshot, intent: AssistantIntent) => sessions.act(owner, command(s, intent))
  const read = () => sessions.read(owner)!
  return {
    sessions,
    pictures,
    rows,
    sent,
    client,
    runtime,
    authority,
    changes,
    navigations,
    admission,
    act,
    read,
    host,
  }
}
