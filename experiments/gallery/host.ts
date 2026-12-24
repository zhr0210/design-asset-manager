import sharp from 'sharp'
import { measurePalette } from './palette.ts'
import { rank, type Similarity, type SimilarityAsset } from './ranking.ts'
import { randomUUID } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync, renameSync } from 'node:fs'
import { join } from 'node:path'
import { corpus, material, type Asset } from './corpus.ts'
import type { Client, Right, Receipt, Job, Progress, Origin } from './sdk.ts'

export type Infer = (
  images: Pick<Asset, 'png' | 'name'>[],
  question: string,
  signal: AbortSignal,
  onProgress?: (event: Progress) => void,
) => Promise<string>
import { detail, editTags, sameTags, satisfied, suggestions, type Tagger, type TagStore } from './tags.ts'
import type { TagAction, TagResult } from './sdk.ts'
interface Options {
  tagger?: Tagger
  /** When set, this store owns tags and gallery.json no longer contains them. The caller closes it. */
  tagStore?: TagStore
  size?: 101 | 10000
  similarity?: Similarity
  model?: string
  infer?: Infer
  dir?: string
  clock?: () => number
}
interface Library {
  tagOwner?: 'store'
  assets: Asset[]
  receipts: Record<string, { caller: string; result: Receipt; target?: string }>
}
interface Proposal {
  origin?: Origin
  companion?: Asset
  field?: 'prompt' | 'revision'
  addition?: Asset
  caller: string
  base: Asset
  prompt: string
  active: () => boolean
}
export class Host {
  private grants = new Set<{ caller: string; expired: () => boolean; stop: () => void }>()
  private inFlight = new Set<Promise<unknown>>()
  private async track<T>(operation: Promise<T>) {
    this.inFlight.add(operation)
    try {
      return await operation
    } finally {
      this.inFlight.delete(operation)
    }
  }
  private expired = new Map<string, string>()
  private pending = new Map<string, Proposal>()
  private constructor(
    private library: Library,
    private options: Options,
  ) {}
  static async open(options: Options = {}) {
    const file = options.dir && join(options.dir, 'gallery.json')
    const library =
      file && existsSync(file)
        ? JSON.parse(readFileSync(file, 'utf8'))
        : { assets: await corpus(), receipts: {} }
    const store = options.tagStore
    if (!store && library.tagOwner) throw Error('TAG_STORE_REQUIRED')
    if (store && options.size) throw Error('INVALID')
    for (const asset of library.assets) {
      asset.palette ??= await measurePalette(Buffer.from(asset.png, 'base64'))
    }
    if (options.size) {
      const originals = library.assets
      library.assets = Array.from({ length: options.size }, (_, i) => ({
        ...originals[i % originals.length],
        id: String(i),
      }))
    }
    const host = new Host(library, options)
    if (store) {
      await store.include(library.assets)
      for (const asset of library.assets) {
        if (!library.tagOwner) await store.seed(asset)
        Object.assign(asset, await store.read(asset))
      }
      library.tagOwner = 'store'
      host.persist(library)
    }
    return host
  }
  warm(warmup: (assets: readonly SimilarityAsset[]) => Promise<unknown>) {
    return this.track(warmup(this.library.assets))
  }
  async close() {
    for (const g of this.grants) g.stop()
    this.pending.clear()
    this.expired.clear()
    await Promise.allSettled(this.inFlight)
  }
  canRenew(caller: string) {
    return [...this.grants].some((g) => g.caller === caller && g.expired())
  }
  revoke(caller: string) {
    for (const g of this.grants) if (g.caller === caller) g.stop()
  }
  private libraryListeners = new Set<() => void>()
  onSwitch(listener: () => void) {
    this.libraryListeners.add(listener)
    return () => this.libraryListeners.delete(listener)
  }
  switchToEmptyLibrary() {
    this.close()
    this.options = { ...this.options, dir: undefined, tagStore: undefined }
    this.library = { assets: [], receipts: {} }
    for (const listener of this.libraryListeners) listener()
  }
  externalHistory() {
    return Object.entries(this.library.receipts)
      .filter(([, { caller }]) => caller !== 'web' && caller !== 'desktop')
      .map(([id, { caller, target, result }]) => ({ id, caller, target, state: result.state }))
      .reverse()
  }
  inbox() {
    return [...this.pending].flatMap(([id, p]) => {
      if (!p.active() || ['desktop', 'web'].includes(p.caller)) return []
      const item = p.addition ?? p.base
      return [
        {
          id,
          caller: p.caller,
          name: item.name,
          png: item.preview,
          target: p.base.name + ' · ' + p.base.folder + ' · v' + p.base.version,
          companion:
            p.companion && p.companion.name + ' · ' + p.companion.folder + ' · v' + p.companion.version,
          before: p.base[p.field ?? 'prompt'],
          text: p.prompt,
          source: item.source,
          action: p.addition
            ? p.base === p.addition
              ? '收录'
              : '另存派生图'
            : p.field === 'revision'
              ? '修改建议'
              : '推演提示词',
        },
      ]
    })
  }
  review(id: string, accept: boolean): Receipt {
    if (typeof accept !== 'boolean') throw Error('INVALID')
    const done = this.library.receipts[id]
    if (done?.result) return { ...done.result }
    const p = this.pending.get(id)
    if (!p?.active()) throw Error('EXPIRED')
    const { assets, receipts } = this.library
    const current = assets.find((a) => a.id === p.base.id)
    if (!current && !p.addition) throw Error('STALE')
    const field = p.field ?? 'prompt'
    const result: Receipt = !accept
      ? { state: 'rejected' }
      : p.companion && !assets.includes(p.companion)
        ? { state: 'conflict', staleAttachment: true, draft: p.prompt }
        : current && current !== p.base
          ? { state: 'conflict', current: current[field] ?? '', draft: p.prompt }
          : { state: 'committed' }
    const next = {
      ...this.library,
      assets:
        result.state === 'committed'
          ? p.addition
            ? [...assets, p.addition]
            : assets.map((a) =>
                a === current
                  ? {
                      ...a,
                      [field]: p.prompt,
                      origins: { ...a.origins, [field]: p.origin },
                      version: a.version + 1,
                    }
                  : a,
              )
          : assets,
      receipts: {
        ...receipts,
        [id]: { caller: p.caller, target: p.base.name + ' · v' + p.base.version, result },
      },
    }
    this.persist(next)
    this.library = next
    this.pending.delete(id)
    return { ...result }
  }
  private tagWrites: Promise<unknown> = Promise.resolve()
  private exclusive<T>(operation: () => Promise<T>): Promise<T> {
    const run = this.tagWrites.then(operation)
    this.tagWrites = run.catch(() => {})
    return this.track(run)
  }
  /** Shows what the store holds now. Reviews may have replaced the asset while the store was writing. */
  private async publishTags(store: TagStore, a: Asset) {
    const saved = await store.read(a)
    const current = this.options.tagStore === store && this.library.assets.find((row) => row.id === a.id)
    if (!current) throw Error('STALE')
    if (sameTags(current, saved)) return { asset: current, saved, changed: false }
    const asset = { ...current, ...saved, version: current.version + 1 }
    this.library = {
      ...this.library,
      assets: this.library.assets.map((row) => (row === current ? asset : row)),
    }
    this.persist(this.library)
    return { asset, saved, changed: true }
  }
  private async saveTags(store: TagStore, owner: string, a: Asset, action: TagAction, check: () => void) {
    check()
    if (!this.library.assets.includes(a)) throw Error('CONFLICT')
    await store.include([a])
    if ((await this.publishTags(store, a)).changed) throw Error('CONFLICT')
    editTags(a, action)
    const steps = [
      ...(action.accept ?? []).map((tag) => () => store.decide(owner, a, tag, 'confirm', check)),
      ...(action.reject ?? []).map((tag) => () => store.decide(owner, a, tag, 'reject', check)),
      ...(action.add ?? []).map((tag) => () => store.add(a, tag)),
      ...(action.remove ?? []).map((tag) => () => store.remove(a, tag)),
    ]
    let failure: unknown
    try {
      for (const step of steps) {
        check()
        await step()
      }
    } catch (error) {
      failure = error
    }
    const { asset, saved, changed } = await this.publishTags(store, a)
    check()
    // A lost acknowledgement is not a failure when the saved state already matches the request.
    if (failure && !satisfied(action, saved)) throw changed ? Error('PARTIAL', { cause: failure }) : failure
    return asset
  }
  private persist(library: Library) {
    const next = library.tagOwner
      ? {
          ...library,
          assets: library.assets.map(({ tags: _, pendingTags: __, ...rest }) => ({ ...rest, tag: '' })),
        }
      : library
    if (this.options.dir) {
      const file = join(this.options.dir, 'gallery.json')
      writeFileSync(file + '.tmp', JSON.stringify(next), { mode: 0o600, flush: true })
      renameSync(file + '.tmp', file)
    }
  }
  connect(caller: string, rights: Right[], ttl = 3600000) {
    return this.issue(caller, rights, ttl, false)
  }
  workbench(caller: 'desktop' | 'web') {
    return this.issue(
      caller,
      ['search', 'preview', 'analyze', 'propose', 'receipt', 'details', 'copy'],
      3600000,
      true,
    )
  }
  private issue(caller: string, rights: Right[], ttl: number, trusted: boolean): Client {
    const host = this
    const clock = this.options.clock ?? Date.now
    const expires = clock() + ttl
    const allowed = new Set(rights)
    const refs = new Map<string, Asset>()
    const temps = new Map<string, { asset: Asset; parent?: Asset; proposal?: string }>()
    const handles = new Map<Asset, string>()
    const retired = new Set<string>()
    const submissions = new Map<string, string | null>()
    type Analysis = {
      request: string
      controller: AbortController
      result: Job
      started: number
      inputs: Origin['inputs']
      question: string
    }
    const requests = new Map<
      string,
      { ref: string; controller: AbortController; promise: Promise<TagResult> }
    >()
    const edits = new Map<string, { key: string; result: { ref: string; version: number } }>()
    const saves = new Map<string, { key: string; promise: Promise<{ ref: string; version: number }> }>()
    const owner = randomUUID()
    const cancelled = new Set<string>()
    function validId(id: string) {
      if (typeof id !== 'string' || !/^[a-f0-9-]{36}$/.test(id)) throw Error('INVALID')
    }
    const jobs = new Map<string, Analysis>()
    const grant = {
      caller,
      expired: () => clock() >= expires,
      stop: () => {
        this.grants.delete(grant)
        for (const [id, proposal] of this.pending) {
          if (proposal.active !== active) continue
          if (grant.expired()) this.expired.set(id, caller)
          this.pending.delete(id)
        }
        for (const entry of requests.values()) entry.controller.abort()
        requests.clear()
        edits.clear()
        saves.clear()
        this.options.tagStore?.cancel(owner)
        cancelled.clear()
        refs.clear()
        temps.clear()
        handles.clear()
        for (const job of jobs.values()) job.controller.abort()
        jobs.clear()
        retired.clear()
        submissions.clear()
      },
    }
    this.grants.add(grant)
    const active = () => this.grants.has(grant) && clock() < expires
    const check = (right: Right) => {
      if (!active()) throw Error('EXPIRED')
      if (!allowed.has(right)) throw Error('DENIED')
    }
    function checkSubmission(id: string, request: string) {
      validId(id)
      if (submissions.get(id) === null) throw Error('STALE')
      if (submissions.get(id) === request) return 'repeat'
      if (host.pending.has(id) || host.library.receipts[id] || host.expired.has(id) || submissions.has(id))
        throw Error('INVALID')
      return 'new'
    }
    function resolve(ref: string) {
      const a = refs.get(ref)
      if (!a || !host.library.assets.includes(a)) throw Error('STALE')
      return a
    }
    function reference(a: Asset) {
      const ref = handles.get(a) ?? randomUUID()
      refs.set(ref, a)
      handles.set(a, ref)
      return ref
    }
    return {
      detail(ref) {
        check('details')
        return detail(resolve(ref))
      },
      fullImage(ref) {
        check('details')
        check('copy')
        return Buffer.from(resolve(ref).png, 'base64')
      },
      async inferTags(ref, consent, id: string = randomUUID()) {
        check('analyze')
        if (consent !== true) throw Error('CONSENT')
        validId(id)
        const existing = requests.get(id)
        if (cancelled.has(id)) throw Error('CANCELLED')
        if ((existing && existing.ref !== ref) || edits.has(id) || saves.has(id)) throw Error('INVALID')
        const a = resolve(ref)
        const tagger = host.options.tagger
        if (!tagger) throw Error('UNAVAILABLE')
        if (!existing) {
          const controller = new AbortController()
          const promise = host.track(
            Promise.resolve().then(async () => {
              controller.signal.throwIfAborted()
              const current = () => {
                check('analyze')
                controller.signal.throwIfAborted()
                if (resolve(ref) !== a) throw Error('STALE')
              }
              const store = host.options.tagStore
              if (store) {
                const attempt = await host.exclusive(async () => {
                  await store.include([a])
                  current()
                  return store.begin(a, id)
                })
                try {
                  const output = await tagger(a.png, controller.signal)
                  await host.exclusive(async () => {
                    current()
                    suggestions(a, output, clock())
                    await attempt.commit(output, controller.signal)
                    // Suggestions do not change the asset version. Edits stay behind this in the same queue.
                    const { pendingTags } = await store.read(a)
                    const row = host.library.assets.find((item) => item.id === a.id)
                    if (row) row.pendingTags = pendingTags
                  })
                  return output
                } catch (error) {
                  // The attempt may already be settled, for example when only the acknowledgement was lost.
                  await host
                    .exclusive(() => attempt.finish(controller.signal.aborted ? 'cancelled' : 'failed'))
                    .catch(() => {})
                  throw error
                }
              }
              const output = await tagger(a.png, controller.signal)
              current()
              const pendingTags = suggestions(a, output, clock())
              host.persist({
                ...host.library,
                assets: host.library.assets.map((row) => (row === a ? { ...row, pendingTags } : row)),
              })
              a.pendingTags = pendingTags
              return output
            }),
          )
          requests.set(id, { ref, controller, promise })
        }
        const output = await requests.get(id)!.promise
        check('analyze')
        resolve(ref)
        return structuredClone(output)
      },
      cancelTags(id) {
        check('analyze')
        validId(id)
        cancelled.add(id)
        requests.get(id)?.controller.abort()
      },
      applyTags(ref, action) {
        check('propose')
        if (!trusted) throw Error('DENIED')
        if (host.options.tagStore) throw Error('INVALID')
        const id = action.requestId ?? randomUUID()
        validId(id)
        const key = JSON.stringify([ref, action])
        const old = edits.get(id)
        if (requests.has(id) || (old && old.key !== key)) throw Error('INVALID')
        if (old) return { ...old.result }
        const a = refs.get(ref)
        if (!a) throw Error('STALE')
        if (!host.library.assets.includes(a)) throw Error('CONFLICT')
        const updated = editTags(a, action)
        const next = {
          ...host.library,
          assets: host.library.assets.map((row) => (row === a ? updated : row)),
        }
        host.persist(next)
        host.library = next
        const result = { ref: reference(updated), version: updated.version }
        edits.set(id, { key, result })
        return { ...result }
      },
      async editTags(ref, action) {
        check('propose')
        if (!trusted) throw Error('DENIED')
        const store = host.options.tagStore
        if (!store) return this.applyTags(ref, action)
        const id = action.requestId ?? randomUUID()
        validId(id)
        const key = JSON.stringify([ref, action])
        const old = saves.get(id)
        if (requests.has(id) || (old && old.key !== key)) throw Error('INVALID')
        if (old) return { ...(await old.promise) }
        const a = refs.get(ref)
        if (!a) throw Error('STALE')
        const input = structuredClone(action)
        const promise = host
          .exclusive(() => host.saveTags(store, owner, a, input, () => check('propose')))
          .then((asset) => ({ ref: reference(asset), version: asset.version }))
        saves.set(id, { key, promise })
        return { ...(await promise) }
      },
      latest(ref) {
        check('details')
        check('search')
        const base = refs.get(ref)
        const a = base && host.library.assets.find((item) => item.id === base.id)
        if (!a) throw Error('STALE')
        return { ref: reference(a), version: a.version, prompt: a.prompt, revision: a.revision }
      },
      async stage(png, origin) {
        check('stage')
        if (typeof png !== 'string' || png.length > 2000000 || temps.size >= 8) throw Error('LIMIT')
        const parent = 'parent' in origin ? resolve(origin.parent) : undefined
        const source = parent?.sha ?? ('source' in origin ? origin.source : '')
        if (!parent && !/^https?:\/\/[^?#@]{1,256}$/.test(source)) throw Error('SOURCE')
        const bytes = Buffer.from(png, 'base64')
        if (!bytes.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))) throw Error('PNG')
        const data = await host.track(
          sharp(bytes, { limitInputPixels: 4000000 }).png().toBuffer().then(material),
        )
        check('stage')
        if (temps.size >= 8) throw Error('LIMIT')
        const ref = randomUUID()
        temps.set(ref, {
          parent,
          asset: {
            ...data,
            id: randomUUID(),
            version: 1,
            source,
            name: parent ? '派生.png' : '采集.png',
            folder: '收录',
            prompt: '',
            ocr: '',
            description: '',
            suggestion: '',
            note: '',
            tag: '',
          },
        })
        return ref
      },
      discard(ref) {
        check('stage')
        const t = temps.get(ref)
        if (t?.proposal && host.library.receipts[t.proposal]) throw Error('STALE')
        if (t?.proposal) host.pending.delete(t.proposal)
        temps.delete(ref)
      },
      offer(ref, requestId) {
        check('stage')
        const temp = temps.get(ref)
        if (!temp) throw Error('STALE')
        const id = requestId ?? temp.proposal ?? randomUUID()
        const request = JSON.stringify(['capture', ref])
        if (checkSubmission(id, request) === 'repeat') return id
        if (temp.proposal) throw Error('INVALID')
        submissions.set(id, request)
        host.pending.set(id, {
          caller,
          base: temp.parent ?? temp.asset,
          addition: temp.asset,
          prompt: '',
          active,
        })
        temp.proposal = id
        return id
      },
      start(input, question, consent, requestId) {
        check('analyze')
        if (consent !== true) throw Error('CONSENT')
        if (
          !Array.isArray(input) ||
          !input.length ||
          input.length > 2 ||
          typeof question !== 'string' ||
          !question.trim() ||
          question.length > 500
        )
          throw Error('INVALID')
        const infer = host.options.infer
        if (!infer) throw Error('NO_MODEL')
        const id = requestId ?? randomUUID()
        if (typeof id !== 'string' || !/^[a-f0-9-]{36}$/.test(id)) throw Error('INVALID')
        if (retired.has(id)) throw Error('STALE')
        const request = JSON.stringify([input, question])
        const prior = jobs.get(id)
        if (prior) {
          if (prior.request !== request) throw Error('INVALID')
          return id
        }
        const images = input.map((ref) => temps.get(ref)?.asset ?? resolve(ref))
        const controller = new AbortController()
        const job: Analysis = {
          question,
          inputs: images.map(({ id, version, name }) => ({ id, version, name })),
          request,
          controller,
          started: performance.now(),
          result: { state: 'running' },
        }
        jobs.set(id, job)
        host
          .track(
            infer(
              images.map(({ name, png }) => ({ name, png })),
              question,
              controller.signal,
              ({ stage, partialText }) => {
                if (active() && !controller.signal.aborted && job.result.state === 'running')
                  job.result = { state: 'running', stage, partialText }
              },
            ),
          )
          .then(
            (output) => {
              if (!controller.signal.aborted && active()) {
                const progress = job.result.stage
                job.result = images.every(
                  (a) => host.library.assets.includes(a) || [...temps.values()].some((t) => t.asset === a),
                )
                  ? { state: 'done', output }
                  : { state: 'failed' }
                if (progress)
                  job.result = {
                    ...job.result,
                    stage: job.result.state === 'done' ? 'completed' : 'failed',
                    elapsedMs: performance.now() - job.started,
                  }
              }
            },
            () => {
              if (!controller.signal.aborted)
                job.result = { state: 'failed', stage: 'failed', elapsedMs: performance.now() - job.started }
            },
          )
        return id
      },
      status(id) {
        check('analyze')
        const job = jobs.get(id)
        if (!job) {
          retired.add(id)
          throw Error('STALE')
        }
        if (job.result.state === 'running' && job.result.stage)
          return { ...job.result, elapsedMs: performance.now() - job.started }
        return { ...job.result }
      },
      cancel(id) {
        check('analyze')
        const job = jobs.get(id)
        if (!job) retired.add(id)
        if (job?.result.state === 'running') {
          job.controller.abort()
          job.result = { state: 'cancelled', stage: 'cancelled', elapsedMs: performance.now() - job.started }
        }
      },
      discover: () => (active() ? [...allowed] : []),
      async search(input) {
        check('search')
        const assets = host.library.assets
        const { matches, ...page } = await host.track(rank(assets, input, host.options.similarity))
        check('search')
        if (assets !== host.library.assets) throw Error('STALE')
        const items = []
        for (const { a, reason } of matches) {
          const ref = reference(a)
          items.push({
            ref,
            name: a.name,
            version: a.version,
            folder: a.folder,
            color: a.color,
            reason,
            ...(allowed.has('details')
              ? {
                  draftKey: a.id,
                  origins: structuredClone(a.origins),
                  prompt: a.prompt,
                  revision: a.revision,
                  note: a.note,
                  source: a.source,
                }
              : {}),
          })
        }
        return { items, ...page }
      },
      async preview(ref) {
        check('preview')
        const a = resolve(ref)
        return { png: a.preview, sha: a.sha }
      },
      async copy(ref) {
        check('copy')
        const a = resolve(ref)
        return { png: a.png, sha: a.sha }
      },
      propose(ref, prompt, companionRef, field = 'prompt', requestId, analysis) {
        if (field !== 'prompt' && field !== 'revision') throw Error('INVALID')
        check('propose')
        if (typeof prompt !== 'string' || !prompt.trim() || prompt.length > 4096) throw Error('INVALID')
        const id = requestId ?? randomUUID()
        const request = JSON.stringify([ref, prompt, companionRef, field, analysis])
        if (checkSubmission(id, request) === 'repeat') return id
        const base = refs.get(ref)
        if (!base) throw Error('STALE')
        const companion = companionRef === undefined ? undefined : refs.get(companionRef)
        if (companionRef !== undefined && !companion) throw Error('STALE')
        let origin: Origin | undefined
        if (analysis) {
          check('analyze')
          const job = jobs.get(analysis)
          if (
            job?.result.state !== 'done' ||
            job.inputs[0].id !== base.id ||
            job.inputs[1]?.id !== companion?.id ||
            job.inputs[1]?.version !== companion?.version
          )
            throw Error('INVALID')
          origin = {
            model: host.options.model ?? '测试替身',
            inputs: job.inputs,
            question: job.question,
            edited: job.result.output !== prompt,
            location: 'local',
            cost: 0,
            consent: true,
          }
        }
        submissions.set(id, request)
        host.pending.set(id, { caller, base, companion, prompt, active, field, origin })
        return id
      },
      receipt(id) {
        check('receipt')
        if (host.expired.get(id) === caller) return { state: 'expired' }
        const done = host.library.receipts[id]
        if (done?.caller === caller) {
          const result = done.result
          if (result.state === 'conflict' && !allowed.has('details'))
            return { state: 'conflict', draft: result.draft }
          return { ...result }
        }
        const proposal = host.pending.get(id)
        if (!proposal && !done && !submissions.has(id)) submissions.set(id, null)
        return { state: proposal?.caller === caller && proposal.active() ? 'pending' : 'unknown' }
      },
    }
  }
}
