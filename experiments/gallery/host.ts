import sharp from 'sharp'
import { rank, type Similarity } from './ranking.ts'
import { randomUUID } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync, renameSync } from 'node:fs'
import { join } from 'node:path'
import { corpus, material, type Asset } from './corpus.ts'
import type { Client, Right, Receipt, Job } from './sdk.ts'

export type Infer = (
  images: Pick<Asset, 'png' | 'name'>[],
  question: string,
  signal: AbortSignal,
) => Promise<string>
interface Options {
  size?: 10000
  similarity?: Similarity
  infer?: Infer
  dir?: string
  clock?: () => number
}
interface Library {
  assets: Asset[]
  receipts: Record<string, { caller: string; result: Receipt }>
}
interface Proposal {
  companion?: Asset
  field?: 'prompt' | 'revision'
  addition?: Asset
  caller: string
  base: Asset
  prompt: string
  active: () => boolean
}
export class Host {
  private grants = new Set<{ caller: string; stop: () => void }>()
  private inFlight = new Set<Promise<unknown>>()
  private async track<T>(operation: Promise<T>) {
    this.inFlight.add(operation)
    try {
      return await operation
    } finally {
      this.inFlight.delete(operation)
    }
  }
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
    if (options.size) {
      const originals = library.assets
      library.assets = Array.from({ length: options.size }, (_, i) => ({
        ...originals[i % originals.length],
        id: String(i),
      }))
    }
    return new Host(library, options)
  }
  async close() {
    for (const g of this.grants) g.stop()
    this.pending.clear()
    await Promise.allSettled(this.inFlight)
  }
  revoke(caller: string) {
    for (const g of this.grants) if (g.caller === caller) g.stop()
  }
  switchToEmptyLibrary() {
    this.close()
    this.options = { ...this.options, dir: undefined }
    this.library = { assets: [], receipts: {} }
  }
  review(id: string, accept: boolean): Receipt {
    const done = this.library.receipts[id]
    if (done?.result) return done.result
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
      assets:
        result.state === 'committed'
          ? p.addition
            ? [...assets, p.addition]
            : assets.map((a) => (a === current ? { ...a, [field]: p.prompt, version: a.version + 1 } : a))
          : assets,
      receipts: { ...receipts, [id]: { caller: p.caller, result } },
    }
    if (this.options.dir) {
      const file = join(this.options.dir, 'gallery.json')
      writeFileSync(file + '.tmp', JSON.stringify(next), { mode: 0o600, flush: true })
      renameSync(file + '.tmp', file)
    }
    this.library = next
    this.pending.delete(id)
    return result
  }
  connect(caller: string, rights: Right[], ttl = 3600000): Client {
    const host = this
    const clock = this.options.clock ?? Date.now
    const expires = clock() + ttl
    const allowed = new Set(rights)
    const refs = new Map<string, Asset>()
    const temps = new Map<string, { asset: Asset; parent?: Asset; proposal?: string }>()
    const handles = new Map<Asset, string>()
    const jobs = new Map<string, { controller: AbortController; result: Job }>()
    const grant = {
      caller,
      stop: () => {
        this.grants.delete(grant)
        for (const [id, proposal] of this.pending) if (proposal.active === active) this.pending.delete(id)
        refs.clear()
        temps.clear()
        handles.clear()
        for (const job of jobs.values()) job.controller.abort()
        jobs.clear()
      },
    }
    this.grants.add(grant)
    const active = () => this.grants.has(grant) && clock() < expires
    const check = (right: Right) => {
      if (!active()) throw Error('EXPIRED')
      if (!allowed.has(right)) throw Error('DENIED')
    }
    function resolve(ref: string) {
      const a = refs.get(ref)
      if (!a || !host.library.assets.includes(a)) throw Error('STALE')
      return a
    }
    return {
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
        if (t?.proposal) host.pending.delete(t.proposal)
        temps.delete(ref)
      },
      offer(ref) {
        check('stage')
        const temp = temps.get(ref)
        if (!temp) throw Error('STALE')
        if (temp.proposal) return temp.proposal
        const id = randomUUID()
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
      start(input, question, consent) {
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
        const images = input.map((ref) => temps.get(ref)?.asset ?? resolve(ref))
        const id = randomUUID(),
          controller = new AbortController()
        const job: { controller: AbortController; result: Job } = { controller, result: { state: 'running' } }
        jobs.set(id, job)
        host
          .track(
            infer(
              images.map(({ name, png }) => ({ name, png })),
              question,
              controller.signal,
            ),
          )
          .then(
            (output) => {
              if (!controller.signal.aborted && active())
                job.result = images.every(
                  (a) => host.library.assets.includes(a) || [...temps.values()].some((t) => t.asset === a),
                )
                  ? { state: 'done', output }
                  : { state: 'failed' }
            },
            () => {
              if (!controller.signal.aborted) job.result = { state: 'failed' }
            },
          )
        return id
      },
      status(id) {
        check('analyze')
        const job = jobs.get(id)
        if (!job) throw Error('STALE')
        return { ...job.result }
      },
      cancel(id) {
        check('analyze')
        const job = jobs.get(id)
        if (job?.result.state === 'running') {
          job.controller.abort()
          job.result = { state: 'cancelled' }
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
          const ref = handles.get(a) ?? randomUUID()
          refs.set(ref, a)
          handles.set(a, ref)
          items.push({
            ref,
            name: a.name,
            version: a.version,
            folder: a.folder,
            color: a.color,
            reason,
            ...(allowed.has('details')
              ? { prompt: a.prompt, revision: a.revision, note: a.note, source: a.source }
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
      propose(ref, prompt, companionRef, field = 'prompt') {
        if (field !== 'prompt' && field !== 'revision') throw Error('INVALID')
        check('propose')
        if (typeof prompt !== 'string' || !prompt.trim() || prompt.length > 4096) throw Error('INVALID')
        const id = randomUUID()
        const base = refs.get(ref)
        if (!base) throw Error('STALE')
        const companion = companionRef === undefined ? undefined : refs.get(companionRef)
        if (companionRef !== undefined && !companion) throw Error('STALE')
        host.pending.set(id, { caller, base, companion, prompt, active, field })
        return id
      },
      receipt(id) {
        check('receipt')
        const done = host.library.receipts[id]
        if (done?.caller === caller) {
          const result = done.result
          if (result.state === 'conflict' && !allowed.has('details'))
            return { state: 'conflict', draft: result.draft }
          return { ...result }
        }
        const proposal = host.pending.get(id)
        return { state: proposal?.caller === caller && proposal.active() ? 'pending' : 'unknown' }
      },
    }
  }
}
