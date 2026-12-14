import React, { useCallback, useEffect, useRef, useState } from 'react'
import { ArrowDown, ArrowUp, ChevronDown, Pin, Sparkles, X } from 'lucide-react'
import {
  assistantLimit,
  assistantModel,
  runningAssistant,
  type AssistantPanelApi,
  type AssistantIntent,
  type AssistantSnapshot,
} from '../../../shared/contracts/assistant.contract'
import './assistant.css'

const phases = {
  idle: '',
  queued: '已排队，正在等待本机资源…',
  loading: '正在加载本机模型…',
  streaming: '正在分析…',
  stopping: '正在停止，等待模型释放…',
  stopped: '已停止，问题已保留。',
  complete: '分析完成',
  failed: '分析已暂停',
}
interface Props {
  api: AssistantPanelApi
  initial?: AssistantSnapshot
  visible?: boolean
  initialQuestion?: string
  remember?: (value: string) => void
  close?: () => void
}
const readError = '暂时无法读取会话。请检查连接后从画布重新打开。'
export default function AssistantPanel({ api, initial, visible = true, close, initialQuestion, remember }: Props) {
  const [view, setView] = useState<AssistantSnapshot | null>(initial ?? null)
  const [question, setQuestion] = useState(initialQuestion ?? initial?.reply?.question ?? '')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [review, setReview] = useState<string>()
  const [copied, setCopied] = useState(false)
  const editor = useRef<HTMLTextAreaElement>(null)
  const mounted = useRef(true)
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
            setError('会话已结束。请重新选择要附加的图片。')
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
  const reviewKey = JSON.stringify([
    view?.sessionId,
    view?.reply?.id,
    question,
    view?.attachments.map(({ assetId, revision, thumbnail }) => [assetId, revision, !!thumbnail]),
  ])
  const clearing = review === reviewKey
  useEffect(() => {
    setCopied(false)
  }, [view?.reply?.id])
  useEffect(() => {
    setReview(undefined)
  }, [reviewKey])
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
        setQuestion('')
        remember?.('')
        setReview(undefined)
        editor.current?.focus()
      }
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
  const hide = () => (close ? close() : void act({ kind: 'hide' }))
  const pending = !!view && runningAssistant(view.phase)
  const { attachments = [], reply, capability, phase } = view ?? {}
  const max = capability?.maxImages ?? assistantLimit
  const overflow = attachments.length > max
  const blocked = !capability?.ready || !attachments.length || overflow || attachments.some(a => !a.thumbnail)
  const alert = error || view?.error
  const copy = async () => {
    if (!reply) return
    try {
      await navigator.clipboard.writeText(reply.text)
      setCopied(true)
    } catch {
      setError('复制失败，请直接选中回答文字复制。')
    }
  }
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
      <header>
        <h2>
          <Sparkles size={17} aria-hidden />
          本机助手
        </h2>
        {native && (
          <button
            aria-label="置顶助手"
            title="置顶助手"
            aria-pressed={!!view?.pinned}
            disabled={!view || busy}
            onClick={() => void act({ kind: 'pin' })}
          >
            <Pin size={15} />
          </button>
        )}
        <button disabled={busy || !view} onClick={() => setReview(reviewKey)}>
          清空会话
        </button>
        <button aria-label="收起助手" title="收起助手 (Esc)" onClick={hide}>
          <ChevronDown size={18} />
        </button>
      </header>
      {clearing && (
        <div className="assistant-review" role="group" aria-label="清空会话确认">
          <p>将停止分析，移除图片、提问和回答。已保存的素材不受影响。</p>
          <button autoFocus onClick={() => setReview(undefined)}>
            取消清空
          </button>
          <button disabled={busy || !view} onClick={() => void act({ kind: 'clear', replyId: reply?.id ?? null })}>
            确认清空会话
          </button>
        </div>
      )}
      <div className="assistant-body">
        <div className="assistant-model">
          <strong>{assistantModel}</strong>
          {capability?.controlled && <span>合成测试</span>}
          <button disabled={!view || busy} onClick={() => void act({ kind: 'settings' })}>
            模型设置
          </button>
        </div>
        <p>{capability?.ready ? 'Unsloth ' + capability.quant + ' · ' + capability.engine : capability?.reason}</p>
        <h3>
          本次图片{' '}
          <span>
            {attachments.length} / {max}
          </span>
        </h3>
        {!attachments.length && <p>在画布勾选图片，点击「附到本机助手」。</p>}
        {overflow && <p role="alert">此组合最多可分析 {max} 张，请移除多余图片。</p>}
        <ol aria-label="本次图片">
          {attachments.map(({ assetId, thumbnail, title, revision }, i) => (
            <li key={assetId}>
              <span>{i + 1}</span>
              {thumbnail ? <img src={thumbnail} alt="" /> : <span>失效</span>}
              <div className="assistant-image">
                <strong title={title}>{title}</strong>
                <span title={revision}>版本 {revision.length > 14 ? '…' + revision.slice(-10) : revision}</span>
              </div>
              <button
                aria-label={'前移图 ' + (i + 1)}
                title="前移"
                disabled={pending || busy || !i}
                onClick={() => void act({ kind: 'move', assetId, by: -1 })}
              >
                <ArrowUp size={15} />
              </button>
              <button
                aria-label={'后移图 ' + (i + 1)}
                title="后移"
                disabled={pending || busy || i + 1 === attachments.length}
                onClick={() => void act({ kind: 'move', assetId, by: 1 })}
              >
                <ArrowDown size={15} />
              </button>
              <button
                aria-label={'移除图 ' + (i + 1)}
                title="移除"
                disabled={pending || busy}
                onClick={() => void act({ kind: 'remove', assetId })}
              >
                <X size={15} />
              </button>
            </li>
          ))}
        </ol>
        {reply && (
          <section aria-label="本次分析" className="assistant-answer">
            <h3>提问</h3>
            <p>{reply.question}</p>
            <h3>回答 {phase === 'stopped' && '· 未完成'}</h3>
            <p>{reply.text}</p>
            {reply.text && !pending && (
              <button onClick={() => void copy()}>{copied ? '已复制' : '复制回答'}</button>
            )}
            {phase === 'complete' && (
              <>
                <h3>发送时的图号</h3>
                {reply.order.map((ref, i) => {
                  const image = attachments.find(a => a.assetId === ref.assetId && a.revision === ref.revision)
                  return (
                    <button
                      key={ref.assetId}
                      disabled={busy || !image}
                      onClick={() => void act({ kind: 'locate', index: i + 1, replyId: reply.id })}
                    >
                      定位图 {i + 1} · {image?.title}
                    </button>
                  )
                })}
                {reply.tools.map((tool, i) =>
                  tool.kind === 'draft' && capability?.tools ? (
                    <div key={i} className="assistant-suggestion">
                      <h3>
                        图 {tool.index} · {tool.field === 'idea' ? '创作建议' : '反推提示词'}
                      </h3>
                      <p>{tool.text}</p>
                      <button
                        disabled={busy}
                        onClick={() => void act({ kind: 'suggest', tool: i + 1, replyId: reply.id })}
                      >
                        送到检查器核对
                      </button>
                    </div>
                  ) : null,
                )}
              </>
            )}
          </section>
        )}
      </div>
      <footer>
        {alert && <p role="alert">{alert}</p>}
        <p role="status">{(phase && phases[phase]) || '只在本机分析本次图片和问题，不附带笔记或历史对话。'}</p>
        <textarea
          rows={2}
          maxLength={4000}
          aria-label="提问"
          placeholder="想了解画面中的哪些细节？"
          ref={editor}
          value={question}
          onChange={e => {
            setQuestion(e.target.value)
            remember?.(e.target.value)
          }}
          readOnly={pending || busy}
          onKeyDown={e => {
            if (
              !e.nativeEvent.isComposing &&
              e.key === 'Enter' &&
              (e.metaKey || e.ctrlKey) &&
              !blocked &&
              !pending &&
              !clearing &&
              question.trim()
            ) {
              e.preventDefault()
              void act({ kind: 'send', question })
            }
          }}
        />
        {pending ? (
          <button
            className="assistant-send"
            disabled={busy || phase === 'stopping'}
            onClick={() => void act({ kind: 'stop', replyId: reply?.id ?? null })}
          >
            停止分析
          </button>
        ) : (
          <button
            className="assistant-send"
            disabled={busy || blocked || !question.trim() || clearing}
            onClick={() => void act({ kind: 'send', question })}
          >
            发送问题
          </button>
        )}
      </footer>
    </section>
  )
}
