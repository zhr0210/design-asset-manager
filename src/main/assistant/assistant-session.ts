import type {CreativeApproval, CreativeSave} from '../../shared/contracts/creative-notes.contract'
import { randomUUID } from 'node:crypto'
import { PiProcessUnconfirmedError } from '../ai-gateway/pi-runtime-host'
import {
  assistantLimit,
  assistantModel,
  parseAssistantAction,
  parseAssistantOpen,
  runningAssistant,
  type AssistantAction,
  type AssistantCapability,
  type AssistantNavigation,
  type AssistantSnapshot,
  type AssistantSuggestion,
  type AssistantTarget,
} from '../../shared/contracts/assistant.contract'
import type { VisualAdmission } from '../visual-ai/visual-admission'
import {
  bindImages,
  boundPreview,
  checkImages,
  requireSameSession,
  type BoundImage,
  type AssistantLibrary,
  type BoundLibrary,
} from './assistant-attachments'
import { assistantIdentity, capability, type AssistantRuntime } from './assistant-model'
import { executeAssistant } from './assistant-execution'

interface Options {
  timing?: { timeoutMs: number; closeMs: number }
  host: AssistantLibrary
  admission: VisualAdmission
  platform: NodeJS.Platform
  runtime(): AssistantRuntime | undefined
  /** Live state of the machine behind a runtime that does not run here. */
  hostReadiness?(): { ready: boolean; reason: string }
  changed(owner: string): void
  navigate(owner: string, value: AssistantNavigation): void
  windowAction?(owner: string, kind: 'hide' | 'pin' | 'end', pinned: boolean): void
}
interface Session {
  owner: string
  binding: BoundLibrary
  images: BoundImage[]
  snapshot: AssistantSnapshot
  identity?: string
  runtime?: AssistantRuntime
  abort?: AbortController
  inflight?: Promise<void>
  pendingExit?: Promise<void>
  review?: { suggestion: AssistantSuggestion; image: BoundImage }
}
const unavailable = '附件版本或本机授权已变化，请移除失效图片后重新选择。'
const expired = '助手会话已结束，请从当前素材库重新打开。'
function message(error: unknown) {
  switch (error instanceof Error ? error.message : '') {
    case 'ASSISTANT_SOURCE_CHANGED':
    case 'ASSISTANT_REVOKED':
      return unavailable
    case 'ASSISTANT_TIMEOUT':
      return '本次分析超时，问题已保留。'
    case 'AI_PROCESS_EXIT_UNCONFIRMED':
      return '尚未确认模型已退出，已暂停后续推理。'
    case 'AI_MEMORY_WAIT':
    case 'AI_RESIDENCY_INVALID':
      return '本机资源不足，请等待其他任务释放后重试。'
    case 'HOST_UNREACHABLE':
      return '连不上推理主机，问题已保留。请确认主机在线后重试。'
    case 'HOST_BUSY':
      return '推理主机正忙，请稍后重试。'
    case 'HOST_MEMORY_LOW':
      return '推理主机的可用内存不够加载助手模型。请在主机上关闭一些占内存的应用后重试，问题已保留。'
    case 'HOST_KEY_REJECTED':
      return '推理主机拒绝了访问密钥，请在设置中重新连接。'
    case 'HOST_MODEL_CHANGED':
      return '主机上的模型已更换，请在设置中重新确认。'
    case 'ASSISTANT_STILLS_ONLY':
      return '只能附加图片，请移除视频后重新选择。'
    default:
      return '分析未完成或返回内容无法核对。请检查本机模型和附件后再试。'
  }
}
const target = ({ assetId, revision }: AssistantTarget) => ({ assetId, revision })
const same = (a: AssistantTarget, b: AssistantTarget) => a.assetId === b.assetId && a.revision === b.revision
export function createAssistantSessions(options: Options) {
  const { host, platform } = options
  const sessions = new Map<string, Session>()
  const pending = new Map<string, symbol>()
  const drains = new Set<Promise<void>>()
  let suspended = false
  function track<T>(operation: Promise<T>) {
    const done = operation
      .then(
        () => {},
        () => {},
      )
      .finally(() => drains.delete(done))
    drains.add(done)
    return operation
  }
  function locked(s: Session) {
    const runtime = options.runtime()
    return s.runtime === runtime && s.identity === assistantIdentity(runtime)
  }
  function status(runtime = options.runtime()): AssistantCapability {
    const value = capability(platform, runtime)
    const host = value.ready && runtime?.engine === 'Host' ? options.hostReadiness?.() : undefined
    return host && !host.ready ? { ...value, ready: false, reason: host.reason } : value
  }
  const active = (s: Session) => !suspended && sessions.get(s.owner) === s
  const requireActive = (s: Session) => {
    if (!active(s)) throw Error(expired)
  }
  function publish(s: Session) {
    if (!active(s)) return
    s.snapshot.version++
    options.changed(s.owner)
  }
  function release(owner: string) {
    pending.delete(owner)
    const s = sessions.get(owner)
    if (!s) return
    sessions.delete(owner)
    s.abort?.abort()
    options.windowAction?.(owner, 'end', false)
    options.changed(owner)
  }
  const read = (owner: string) => structuredClone(sessions.get(owner)?.snapshot ?? null)
  function attach(s: Session, images: BoundImage[]) {
    s.images = images
    s.snapshot.attachments = images.map(row => row.attachment)
  }
  async function open(owner: string, value: unknown) {
    if (suspended || pending.has(owner)) throw Error('工作区正在更新，请稍后再试。')
    const { libraryIdentity, generation, append, targets } = parseAssistantOpen(value)
    const scope = { libraryIdentity, generation },
      previous = sessions.get(owner)
    const token = Symbol()
    pending.set(owner, token)
    const version = previous?.snapshot.version
    try {
      const live = await host.readVisualSession(scope)
      if (pending.get(owner) !== token) throw Error(expired)
      if (previous) {
        if (previous.binding.libraryIdentity !== libraryIdentity || previous.binding.generation !== generation)
          throw Error(expired)
        requireSameSession(previous.binding, live)
        if (!append || !targets.length) return read(owner)!
        if (previous.inflight) throw Error('请先停止当前分析，再附加图片。')
      }
      const binding = { ...scope, ...live }
      const current = previous?.images ?? []
      const additions = targets.filter(t => {
        const existing = current.find(i => i.attachment.assetId === t.assetId)
        if (existing && (!existing.attachment.thumbnail || !same(existing.attachment, t))) throw Error(unavailable)
        return !existing
      })
      if (current.length + additions.length > assistantLimit)
        throw Error('最多附加 ' + assistantLimit + ' 张图片，请缩小选区。')
      const images = await bindImages(host, binding, additions, () => pending.get(owner) === token).catch(err => {
        throw Error(message(err))
      })
      if (pending.get(owner) !== token || previous?.snapshot.version !== version)
        throw Error('附件已变化，请重新核对。')
      const runtime = options.runtime()
      const s: Session = previous ?? {
        owner,
        binding,
        runtime,
        identity: assistantIdentity(runtime),
        images: [],
        snapshot: {
          ...scope,
          sessionId: randomUUID(),
          version: 0,
          attachments: [],
          capability: status(runtime),
          phase: 'idle',
          error: '',
          reply: null,
          pinned: false,
        },
      }
      sessions.set(owner, s)
      attach(s, [...current, ...images])
      publish(s)
      return read(owner)!
    } finally {
      if (pending.get(owner) === token) pending.delete(owner)
    }
  }
  async function verify(s: Session, version: number) {
    if (s.images.some(i => !i.attachment.thumbnail)) throw Error(unavailable)
    try {
      await checkImages(host, s.binding, s.images)
    } catch {
      throw Error(unavailable)
    }
    requireActive(s)
    if (version !== s.snapshot.version) throw Error('附件已变化，请重新核对。')
  }
  function send(s: Session, question: string) {
    if (s.pendingExit) throw Error('尚未确认模型已退出，已暂停后续推理。')
    const v = s.snapshot,
      runtime = s.runtime,
      images = s.images.slice()
    if (!runtime || !v.capability.ready) throw Error(v.capability.reason)
    if (!images.length || images.length > v.capability.maxImages) throw Error('请核对本次图片数量。')
    if (!locked(s)) throw Error('本机模型已变化，请清空后重新附加图片。')
    const controller = new AbortController()
    const reply: NonNullable<AssistantSnapshot['reply']> = {
      id: randomUUID(),
      question,
      text: '',
      order: images.map(i => target(i.attachment)),
      tools: [],
    }
    s.abort = controller
    s.review = undefined
    Object.assign(v, { reply, phase: 'queued', error: '' })
    publish(s)
    const valid = () => active(s) && v.reply === reply && locked(s)
    const task = executeAssistant({
      host,
      timing: options.timing,
      admission: options.admission,
      images,
      question,
      runtime,
      binding: s.binding,
      signal: controller.signal,
      valid,
      changed(text, loading) {
        if (!valid() || controller.signal.aborted) return
        reply.text = text
        v.phase = loading ? 'loading' : 'streaming'
        publish(s)
      },
    })
      .then(tools => {
        if (!valid() || controller.signal.aborted) throw Error('ASSISTANT_REVOKED')
        reply.tools = tools
        v.phase = 'complete'
      })
      .catch(error => {
        if (!active(s)) return
        if (error instanceof PiProcessUnconfirmedError) {
          s.pendingExit = error.released
          if (v.reply) v.reply.text = ''
          v.phase = 'failed'
          v.error = message(error)
          void error.released.then(() => {
            if (!active(s) || s.pendingExit !== error.released) return
            s.pendingExit = undefined
            if (v.reply === null) {
              v.phase = 'idle'
              v.error = ''
            } else if (v.reply === reply) v.error = '本次分析未完成，已确认本机模型已退出。'
            publish(s)
          })
          return
        }
        if (v.reply !== reply) return
        if (controller.signal.aborted) {
          if (!v.error) v.phase = 'stopped'
          return
        }
        reply.text = ''
        v.phase = 'failed'
        v.error = message(error)
      })
      .finally(() => {
        drains.delete(task)
        if (s.abort !== controller) return
        s.abort = undefined
        s.inflight = undefined
        if (v.reply === null && !s.pendingExit) v.phase = 'idle'
        publish(s)
      })
    s.inflight = task
    drains.add(task)
  }
  function navigate(s: Session, action: Extract<AssistantAction, { kind: 'suggest' | 'locate' }>) {
    const { reply, phase } = s.snapshot
    if (!reply || reply.id !== action.replyId || phase !== 'complete' || !s.runtime || !locked(s))
      throw Error(unavailable)
    const tool = action.kind === 'suggest' ? reply.tools[action.tool - 1] : null
    const ref = reply.order[(action.kind === 'locate' ? action.index : (tool?.index ?? 0)) - 1]
    const image = ref && s.images.find(i => same(i.attachment, ref))
    if (!image) throw Error(unavailable)
    const { libraryIdentity, generation } = s.binding
    const value: AssistantNavigation = { libraryIdentity, generation, target: ref }
    if (action.kind === 'suggest') {
      if (!s.runtime.tools || tool?.kind !== 'draft') throw Error('该回答不包含可核对的草稿。')
      const suggestion = {
        ...ref,
        field: tool.field,
        text: tool.text,
        origin: '发送时的图 ' + tool.index + ' · ' + (s.runtime.localVision ? s.runtime.repository : assistantModel + ' · Unsloth') + ' ' + s.runtime.quant + ' · ' + s.runtime.engine + (s.runtime.controlled?' · 受控演练':''),
        ticket: randomUUID(),
      }
      s.review = { suggestion, image }
      value.suggestion = suggestion
    }
    options.navigate(s.owner, structuredClone(value))
  }
  async function act(owner: string, raw: unknown) {
    const a = parseAssistantAction(raw),
      s = sessions.get(owner)
    if (!s || s.snapshot.sessionId !== a.sessionId || suspended) throw Error(expired)
    const v = s.snapshot
    if (a.kind === 'stop' || a.kind === 'clear') {
      if ((v.reply?.id ?? null) !== a.replyId || (!s.inflight && a.version !== v.version)) throw Error(expired)
      s.abort?.abort()
      if (s.inflight) v.phase = 'stopping'
      if (a.kind === 'clear') {
        attach(s, [])
        s.review = undefined
        s.runtime = options.runtime()
        s.identity = assistantIdentity(s.runtime)
        v.capability = status(s.runtime)
        v.reply = null
        v.error = ''
        if (s.pendingExit) {
          v.phase = 'failed'
          v.error = '尚未确认模型已退出，已暂停后续推理。'
        } else if (!s.inflight) v.phase = 'idle'
      }
      publish(s)
    } else if (a.kind === 'pin' || a.kind === 'hide') {
      if (a.kind === 'pin') {
        v.pinned = !v.pinned
        publish(s)
      }
      options.windowAction?.(owner, a.kind, v.pinned)
    } else if (a.kind === 'settings') {
      options.navigate(owner, { libraryIdentity: v.libraryIdentity, generation: v.generation, settings: true })
    } else {
      if (a.version !== v.version || s.inflight || runningAssistant(v.phase))
        throw Error('状态已变化，请重新核对。')
      if (a.kind === 'move' || a.kind === 'remove') {
        const index = s.images.findIndex(i => i.attachment.assetId === a.assetId)
        if (index < 0) throw Error(unavailable)
        const images = s.images.slice(),
          [item] = images.splice(index, 1)
        if (a.kind === 'move') {
          if (index + a.by < 0 || index + a.by > images.length) throw Error(unavailable)
          images.splice(index + a.by, 0, item)
        } else {
          v.reply = null
          v.phase = 'idle'
          s.review = undefined
        }
        v.error = ''
        attach(s, images)
        publish(s)
      } else {
        await verify(s, a.version)
        if(a.kind==='suggest'){
          for(const image of s.images)await boundPreview(host,s.binding,image)
          requireActive(s)
          if(a.version!==v.version)throw Error(unavailable)
        }
        if (a.kind === 'send') send(s, a.question)
        else if (a.kind === 'suggest' || a.kind === 'locate') navigate(s, a)
      }
    }
    requireActive(s)
    return read(owner)!
  }
  async function authorizeReview(owner:string,input:CreativeSave):Promise<CreativeApproval>{
    const s=sessions.get(owner),review=s?.review,runtime=s?.runtime,reply=s?.snapshot.reply
    if(!s||!review||!reply||!runtime?.tools||input.mode!=='review')throw Error(unavailable)
    const {suggestion,image}=review,{libraryIdentity,generation,sessionToken}=s.binding
    const current=()=>active(s)&&s.review===review&&s.snapshot.reply===reply&&s.snapshot.phase==='complete'&&
      s.images.includes(image)&&locked(s)&&runtime.tools
    if(!current()||input.ticket!==suggestion.ticket||input.field!==suggestion.field||input.assetId!==suggestion.assetId||
      input.assetRevision!==suggestion.revision||input.libraryIdentity!==libraryIdentity||input.generation!==generation||
      input.sessionToken!==sessionToken)throw Error(unavailable)
    const images=reply.order.map(ref=>{
      const i=s.images.find(x=>same(x.attachment,ref))
      if(!i||!i.attachment.thumbnail)throw Error(unavailable)
      return i
    })
    const index=images.indexOf(image)+1
    if(index<1)throw Error(unavailable)
    await checkImages(host,s.binding,images)
    for(const i of images){
      if(!current())throw Error(unavailable)
      await boundPreview(host,s.binding,i)
    }
    if(!current())throw Error(unavailable)
    const {quant,engine,fingerprint,controlled}=runtime
    return {
     target:{libraryIdentity,generation,assetId:suggestion.assetId,assetRevision:suggestion.revision,field:suggestion.field},
     ticket:suggestion.ticket,origin:{index,quant,engine,fingerprint,controlled,...(runtime.localVision?{repository:runtime.repository}:{})},suggestedText:suggestion.text,current,
     sources:images.map(i=>({...target(i.attachment),preview:i.previewGeneration}))
    }
  }
  async function recheck() {
    await Promise.all(
      Array.from(sessions.values(), async s => {
        const v = s.snapshot,
          images = s.images
        try {
          requireSameSession(
            s.binding,
            await host.readVisualSession({ libraryIdentity: v.libraryIdentity, generation: v.generation }),
          )
          if (!active(s)) return
          if (locked(s)) {
            const now = status(s.runtime)
            if (now.ready !== v.capability.ready || now.reason !== v.capability.reason) {
              v.capability = now
              publish(s)
            }
          }
          if (!images.length) return
          const rows = await host.readAssetContext(images.map(i => i.attachment.assetId))
          if (!active(s) || images !== s.images) return
          const invalid = images.filter(
            i =>
              !rows.assets.some(
                row =>
                  row.id === i.attachment.assetId &&
                  row.revision === i.attachment.revision &&
                  row.thumbnailRef === i.previewGeneration,
              ),
          )
          const modelChanged = !locked(s)
          if (!invalid.length && !modelChanged) return
          s.abort?.abort()
          s.review = undefined
          if (v.reply) {
            v.reply.text = ''
            v.reply.tools = []
          }
          for (const image of invalid) image.attachment.thumbnail = ''
          if (modelChanged)
            v.capability = { ...capability(platform), reason: '本机模型已变化，请清空后重新附加图片。' }
          v.error = modelChanged ? v.capability.reason : unavailable
          v.phase = 'failed'
          publish(s)
        } catch {
          if (active(s)) release(s.owner)
        }
      }),
    )
  }
  return {
    open: (owner: string, value: unknown) => track(open(owner, value)),
    act: (owner: string, value: unknown) => track(act(owner, value)),
    authorizeReview:(owner:string,input:CreativeSave)=>track(authorizeReview(owner,input)),
    recheck: () => track(recheck()),
    read,
    status: () => status(),
    release,
    async suspendAndDrain() {
      suspended = true
      pending.clear()
      for (const owner of sessions.keys()) release(owner)
      await Promise.all([...drains])
    },
    resume() {
      suspended = false
    },
  }
}
export type AssistantSessions = ReturnType<typeof createAssistantSessions>
