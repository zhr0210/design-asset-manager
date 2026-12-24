import React, { useCallback, useEffect, useRef, useState } from 'react'
import { AppWindow, ArrowLeft, ArrowRight, ArrowUp, ChevronDown, PanelBottom, Pin, Plus, Search, Settings2, Sparkles, Square, SquarePen, X } from 'lucide-react'
import {
  assistantLimit,
  assistantModel,
  runningAssistant,
  type AssistantCapability,
  type AssistantFound,
  type AssistantPanelApi,
  type AssistantIntent,
  type AssistantSnapshot,
} from '../../../shared/contracts/assistant.contract'
import { AssistantText } from './AssistantText'
import './assistant.css'

const phases = {
  idle: '',
  queued: '已排队，正在等待资源…',
  loading: '正在加载模型…',
  streaming: '正在回答…',
  stopping: '正在停止，等待模型释放…',
  stopped: '已停止，问题已保留。',
  complete: '',
  failed: '回答已中断，问题已保留。',
}
const examples = ['找几张适合做封面的暖色画面', '库里有哪些带中文标题的海报？', '最近收录的素材可以怎么归类？']
interface Props {
  api: AssistantPanelApi
  initial?: AssistantSnapshot
  visible?: boolean
  initialQuestion?: string
  remember?: (value: string) => void
  close?: () => void
  /** Moves this conversation into its own window. */
  detach?: () => void
}
/** Drafts already placed in an input of this window. */
const placed = new Set<string>()
const readError = '暂时无法读取会话。请检查连接后重新打开助手。'
const place = (capability?: AssistantCapability) => capability?.engine === 'Host' ? '推理主机' : '本机'

/** One conversation. Inside the workspace it takes the place of the search input; it can also fill its own window. */
export default function AssistantPanel({ api, initial, visible = true, close, detach, initialQuestion, remember }: Props) {
  const [view, setView] = useState<AssistantSnapshot | null>(initial ?? null)
  const [question, setQuestion] = useState(initialQuestion ?? '')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [review, setReview] = useState<string>()
  const [copied, setCopied] = useState(false)
  const editor = useRef<HTMLTextAreaElement>(null)
  const thread = useRef<HTMLDivElement>(null)
  const following = useRef(true)
  const mounted = useRef(true)
  const prepared = useRef(-Infinity)
  const session = useRef(initial?.sessionId)
  const accept = useCallback((snapshot: AssistantSnapshot) => {
    if (!mounted.current || (session.current && session.current !== snapshot.sessionId)) return
    session.current = snapshot.sessionId
    setView(v => (!v || v.version <= snapshot.version ? snapshot : v))
  }, [])
  useEffect(() => {
    if (initial) accept(initial)
  }, [initial, accept])
  useEffect(() => {
    mounted.current = true
    let live = true,
      reading = false,
      changed = false
    const refresh = async () => {
      if (reading) {
        changed = true
        return
      }
      reading = true
      do {
        changed = false
        try {
          const value = await api.read()
          if (!live) return
          if (value && (!session.current || session.current === value.sessionId)) {
            accept(value)
            setError(old => (old === readError ? '' : old))
          } else {
            setView(null)
            setError('会话已结束，请重新打开助手。')
          }
        } catch {
          if (live) {
            setView(null)
            setError(readError)
          }
        }
      } while (live && changed)
      reading = false
    }
    const unsubscribe = api.onChanged(refresh)
    void refresh()
    return () => {
      mounted.current = false
      live = false
      unsubscribe()
    }
  }, [api, accept])
  const native = !close
  const sessionId = view?.sessionId
  useEffect(() => {
    if (visible && sessionId) editor.current?.focus({ preventScroll: true })
    if (!visible) setReview(undefined)
  }, [visible, sessionId])
  const { attachments = [], turns = [], reply, capability, phase } = view ?? {}
  const write = useCallback((value: string) => {
    setQuestion(value)
    remember?.(value)
  }, [remember])
  // An unsent question follows the conversation between the workspace and its own window.
  const moved = view?.draft, movedId = moved?.id
  // A question that got no answer comes back for another try, unless something new is being written.
  const unanswered = phase === 'stopped' || phase === 'failed' ? reply?.question : undefined
  const replyId = reply?.id
  useEffect(() => {
    if (moved && !placed.has(moved.id)) {
      placed.add(moved.id)
      write(moved.text)
      if (moved.text.trim()) return
    }
    if (unanswered && !editor.current?.value.trim()) write(unanswered)
  }, [movedId, unanswered, replyId, write])
  const reviewKey = JSON.stringify([
    view?.sessionId,
    reply?.id,
    question,
    attachments.map(({ assetId, revision, thumbnail }) => [assetId, revision, !!thumbnail]),
  ])
  const clearing = review === reviewKey
  useEffect(() => {
    setCopied(false)
    following.current = true
  }, [replyId])
  useEffect(() => {
    setReview(undefined)
  }, [reviewKey])
  useEffect(() => {
    const element = thread.current
    if (element && following.current) element.scrollTop = element.scrollHeight
  }, [visible, replyId, reply?.text, reply?.steps.length, reply?.found.length, phase])
  useEffect(() => {
    if (!native) return
    const focus = () => editor.current?.focus()
    window.addEventListener('focus', focus)
    return () => window.removeEventListener('focus', focus)
  }, [native])
  async function act(intent: AssistantIntent) {
    if (!view || busy) return
    setBusy(true)
    setError('')
    try {
      const next = await api.act({ ...intent, sessionId: view.sessionId, version: view.version })
      if (!mounted.current) return
      accept(next)
      if (intent.kind === 'clear') {
        setReview(undefined)
        editor.current?.focus()
      }
      if (intent.kind === 'clear' || intent.kind === 'send') write('')
    } catch (err) {
      if (!mounted.current) return
      setError(err instanceof Error ? err.message : readError)
      try {
        const next = await api.read()
        if (next) accept(next)
        else setView(null)
      } catch {
        setView(null)
      }
    } finally {
      if (mounted.current) setBusy(false)
    }
  }
  // A sleeping model takes a while to start, so it is woken when writing begins.
  const prepare = (value: string) => {
    if (!view || !value.trim() || blocked || pending || Date.now() - prepared.current < 300000) return
    prepared.current = Date.now()
    void api.act({ kind: 'prepare', sessionId: view.sessionId, version: view.version }).catch(() => {})
  }
  const hide = () => (close ? close() : void act({ kind: 'hide' }))
  const pending = !!phase && runningAssistant(phase)
  const max = capability?.maxImages ?? assistantLimit
  const overflow = attachments.length > max
  const blocked = !capability?.ready || (!attachments.length && !capability.library) || overflow || attachments.some(a => !a.thumbnail)
  const alert = error || view?.error || (overflow ? `最多可附加 ${max} 张图片，请移除多余的图片。` : '')
  const send = () => {
    if (!blocked && !pending && !clearing && !busy && question.trim()) void act({ kind: 'send', question })
  }
  const copy = async () => {
    if (!reply) return
    try {
      await navigator.clipboard.writeText(reply.text)
      setCopied(true)
    } catch {
      setError('复制失败，请直接选中回答文字复制。')
    }
  }
  const found = (entries: AssistantFound[]) => entries.length > 0 && (
    <ul className="assistant-found" aria-label="提到的素材">
      {entries.map(entry => (
        <li key={entry.ref}>
          <button className="assistant-open" disabled={busy} title={entry.title} aria-label={`查看 ${entry.ref} ${entry.title}`} onClick={() => void act({ kind: 'show', ref: entry.ref })}>
            {entry.thumbnail ? <img src={entry.thumbnail} alt="" /> : <span className="assistant-blank" />}
            <span><b>{entry.ref}</b> {entry.title}</span>
          </button>
          {!attachments.some(image => image.assetId === entry.assetId) && (
            <button className="assistant-add" disabled={busy || pending} title="附到提问" aria-label={`把 ${entry.ref} 附到提问`} onClick={() => void act({ kind: 'attach', ref: entry.ref })}><Plus /></button>
          )}
        </li>
      ))}
    </ul>
  )
  const text = (value: string, entries: AssistantFound[]) => (
    <AssistantText value={value} link={ref => {
      const entry = entries.find(item => item.ref === ref)
      return entry && <button className="assistant-ref" disabled={busy} title={entry.title} onClick={() => void act({ kind: 'show', ref })}>{ref}</button>
    }} />
  )
  const empty = !turns.length && !reply
  return (
    <section
      hidden={!visible}
      role="dialog"
      aria-label="本机助手"
      className={'dam-assistant ' + (native ? 'dam-assistant-window' : 'dam-assistant-inline')}
      onKeyDown={e => {
        if (e.nativeEvent.isComposing) return
        if (e.key === 'Escape') {
          e.preventDefault()
          e.stopPropagation()
          if (clearing) setReview(undefined)
          else hide()
        }
      }}
    >
      <div className="assistant-sheet">
        <header>
          <h2><Sparkles aria-hidden />助手</h2>
          <span className="assistant-model" title={capability?.quant ?? undefined}>
            {assistantModel}{capability?.ready && ' · ' + place(capability)}{capability?.controlled && ' · 合成测试'}
          </span>
          <button className="icon" aria-label="模型设置" title="模型设置" disabled={!view || busy} onClick={() => void act({ kind: 'settings' })}><Settings2 /></button>
          <button className="icon" aria-label="清空会话" title="清空会话，重新开始" disabled={busy || !view || (empty && !attachments.length && !question)} onClick={() => setReview(reviewKey)}><SquarePen /></button>
          {native && <>
            <button className="icon" aria-label="置顶助手" title="置顶助手" aria-pressed={!!view?.pinned} disabled={!view || busy} onClick={() => void act({ kind: 'pin' })}><Pin /></button>
            <button className="icon" aria-label="收回主窗口" title="收回主窗口" disabled={!view || busy} onClick={() => void act({ kind: 'dock', draft: question })}><PanelBottom /></button>
          </>}
          {detach && <button className="icon" aria-label="在独立窗口打开" title="在独立窗口打开" disabled={!view || busy} onClick={detach}><AppWindow /></button>}
          <button className="icon" aria-label="收起助手" title="收起助手 (Esc)" onClick={hide}><ChevronDown /></button>
        </header>
        {clearing && (
          <div className="assistant-review" role="group" aria-label="清空会话确认">
            <p>将停止回答，并移除附加的图片和全部对话。素材库不受影响。</p>
            <button autoFocus onClick={() => setReview(undefined)}>取消清空</button>
            <button className="primary" disabled={busy || !view} onClick={() => void act({ kind: 'clear', replyId: reply?.id ?? null })}>确认清空会话</button>
          </div>
        )}
        <div className="assistant-body" ref={thread} onScroll={e => {
          const { scrollTop, scrollHeight, clientHeight } = e.currentTarget
          following.current = scrollHeight - scrollTop - clientHeight < 48
        }}>
          {capability && !capability.ready && <div className="assistant-unready"><p>{capability.reason}</p>
            <button disabled={!view || busy} onClick={() => void act({ kind: 'settings' })}>设置助手模型</button></div>}
          {empty && capability?.ready && <div className="assistant-welcome">
            <p>{capability.library ? '可以让我在素材库里找画面、比较图片，或者一起整理创作思路。' : '勾选图片并附到助手，然后提问。'}</p>
            {capability.library && examples.map(example => <button key={example} onClick={() => { write(example); editor.current?.focus() }}>{example}</button>)}
          </div>}
          {turns.map(turn => <article className="assistant-turn" key={turn.id}>
            <p className="assistant-question">{turn.question}</p>
            {text(turn.text, turn.found)}
            {found(turn.found)}
          </article>)}
          {reply && (
            <section aria-label="本次分析" className="assistant-turn">
              <p className="assistant-question">{reply.question}</p>
              {reply.steps.length > 0 && <ol className="assistant-steps" aria-label="查询过程">{reply.steps.map((step, i) => <li key={i}><Search />{step}</li>)}</ol>}
              {text(reply.text, reply.found)}
              {phase === 'stopped' && reply.text && <p className="assistant-note">回答未完成</p>}
              {found(reply.found)}
              {phase === 'complete' && reply.tools.map((tool, i) =>
                tool.kind === 'draft' && capability?.tools ? (
                  <div key={i} className="assistant-suggestion">
                    <h3>图 {tool.index} · {tool.field === 'idea' ? '创作建议' : '反推提示词'}</h3>
                    <p>{tool.text}</p>
                    <button disabled={busy} onClick={() => void act({ kind: 'suggest', tool: i + 1, replyId: reply.id })}>送到检查器核对</button>
                  </div>
                ) : null,
              )}
              {!pending && reply.text && <div className="assistant-reply-actions">
                <button onClick={() => void copy()}>{copied ? '已复制' : '复制回答'}</button>
                {phase === 'complete' && reply.order.map((ref, i) => {
                  const image = attachments.find(a => a.assetId === ref.assetId && a.revision === ref.revision)
                  return <button key={ref.assetId} title="在素材库中查看发送时的这张图" disabled={busy || !image} onClick={() => void act({ kind: 'locate', index: i + 1, replyId: reply.id })}>
                    定位图 {i + 1} · {image?.title}
                  </button>
                })}
              </div>}
            </section>
          )}
          <p role="status" className="assistant-note">{phase && phases[phase]}</p>
        </div>
      </div>
      <footer className="assistant-composer glass">
        {alert && <p role="alert">{alert}</p>}
        {attachments.length > 0 && <ol aria-label="本次图片">
          {attachments.map(({ assetId, thumbnail, title }, i) => (
            <li key={assetId}>
              {thumbnail ? <img src={thumbnail} alt="" /> : <span className="assistant-blank">失效</span>}
              <span className="assistant-image" title={title}><b>图 {i + 1}</b> {title}</span>
              {attachments.length > 1 && <>
                <button aria-label={'前移图 ' + (i + 1)} title="前移" disabled={pending || busy || !i} onClick={() => void act({ kind: 'move', assetId, by: -1 })}><ArrowLeft /></button>
                <button aria-label={'后移图 ' + (i + 1)} title="后移" disabled={pending || busy || i + 1 === attachments.length} onClick={() => void act({ kind: 'move', assetId, by: 1 })}><ArrowRight /></button>
              </>}
              <button aria-label={'移除图 ' + (i + 1)} title="移除" disabled={pending || busy} onClick={() => void act({ kind: 'remove', assetId })}><X /></button>
            </li>
          ))}
        </ol>}
        <div className="assistant-input">
          <Sparkles aria-hidden />
          <textarea
            rows={1}
            maxLength={4000}
            aria-label="提问"
            aria-keyshortcuts="Meta+Enter Control+Enter"
            placeholder={attachments.length ? '想了解这些图片的什么？' : '问问你的素材库，或描述想做的事'}
            ref={editor}
            value={question}
            onChange={e => {
              write(e.target.value)
              prepare(e.target.value)
            }}
            readOnly={busy}
            onKeyDown={e => {
              if (e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229 || e.key !== 'Enter' || !(e.metaKey || e.ctrlKey)) return
              e.preventDefault()
              send()
            }}
          />
          {pending ? (
            <button className="assistant-send" aria-label="停止分析" title="停止回答" disabled={busy || phase === 'stopping'} onClick={() => void act({ kind: 'stop', replyId: reply?.id ?? null })}><Square /></button>
          ) : (
            <button className="assistant-send" aria-label="发送问题" title="发送 (⌘ / Ctrl + 回车)" disabled={busy || blocked || !question.trim() || clearing} onClick={send}><ArrowUp /></button>
          )}
        </div>
        <p className="assistant-hint"><span>⌘ / Ctrl + 回车发送</span><span>{capability?.engine === 'Host' ? '问题和附加图片会发到你的推理主机' : '只在本机处理'}</span></p>
      </footer>
    </section>
  )
}
