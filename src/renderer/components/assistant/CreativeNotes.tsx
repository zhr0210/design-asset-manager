import React, { useEffect, useRef, useState } from 'react'
import { type AssistantSuggestion } from '../../../shared/contracts/assistant.contract'
import {
  creativeLimit,
  type CreativeField,
  type CreativeOrigin,
  type CreativeTarget,
} from '../../../shared/contracts/creative-notes.contract'
import type { OrganizationScope } from '../../../shared/contracts/library-organization.contract'
import { currentWorkspaceDraft } from '../../workspace-drafts'
import { creativeScope, useCreativeNote } from './useCreativeNote'
import './assistant.css'

const fieldLabels: Record<CreativeField, string> = {
  prompt: '助手建议的提示词',
  idea: '修改建议',
}

function formatOrigin(origin: CreativeOrigin) {
  return '本机助手 · 图 ' + origin.index
}

interface FieldProps {
  target: CreativeTarget
  suggestion?: AssistantSuggestion
  onSuggestionHandled?: () => void
  readOnly?: boolean
}

function CreativeNoteField({ target, suggestion, onSuggestionHandled, readOnly = false }: FieldProps) {
  const label = fieldLabels[target.field]
  const matchedSuggestion =
    !readOnly && suggestion &&
    suggestion.assetId === target.assetId &&
    suggestion.revision === target.assetRevision &&
    suggestion.field === target.field
      ? suggestion
      : undefined
  const [open, setOpen] = useState(() => !readOnly && Boolean(matchedSuggestion || currentWorkspaceDraft(creativeScope(target))))
  const sectionRef = useRef<HTMLElement>(null)
  const state = useCreativeNote(target, open, readOnly, matchedSuggestion, onSuggestionHandled)
  const { view, draft, incoming, working, waiting, missing, conflict, changed, needsConsent, detached } = state

  useEffect(() => {
    if (matchedSuggestion) {
      setOpen(true)
      sectionRef.current?.scrollIntoView({ block: 'nearest' })
    }
  }, [matchedSuggestion])

  useEffect(() => {
    if (draft !== undefined) setOpen(true)
  }, [draft !== undefined])

  return (
    <section ref={sectionRef} className="creative-note-field" aria-label={label}>
      <details open={open} onToggle={event => setOpen(event.currentTarget.open)}>
        <summary>{label}</summary>
        {view && (
          <div className="creative-current">
            {view.entry ? (
              <>
                <h4>
                  已保存
                </h4>
                <p className="creative-text">{view.entry.text}</p>
                <p className="subtle">
                  {formatOrigin(view.entry.origin)}
                  {view.updatedAt ? ` · ${new Date(view.updatedAt).toLocaleString()}` : ''}
                </p>
              </>
            ) : (
              <p className="subtle">还没有建议</p>
            )}
            {view.problem && <p role="alert">{view.problem}</p>}
          </div>
        )}
        {working && <p role="status">正在查看…</p>}
        {state.error && <p role="alert">{state.error}</p>}
        {state.status && <p role="status">{state.status}</p>}
        {draft === null && <p role="alert">此版本无法载入草稿。请保留草稿并检查恢复记录。</p>}
        {draft === undefined && !waiting && (
          <div className="creative-actions">
            {view?.entry && !view.problem && !readOnly && !incoming && (
              <button type="button" disabled={working} onClick={()=>state.revise()}>
                修订{label}
              </button>
            )}
            {state.previous&&<button type="button" disabled={working} onClick={()=>state.revise(state.previous)}>恢复上次文字</button>}
            <button type="button" disabled={working} onClick={state.refresh}>
              重新读取{label}
            </button>
          </div>
        )}
        {incoming && draft && (
          <div className="creative-incoming" role="status">
            <h4>收到新的助手建议</h4>
            <p className="subtle">来自本机助手</p>
            <p className="creative-text">{incoming.text}</p>
            <p className="subtle">本端草稿已保留，未覆盖当前编辑。</p>
            <div className="creative-actions">
              <button
                type="button"
                disabled={working || waiting || changed || Boolean(view?.problem)}
                onClick={state.bind}
              >
                沿用本端草稿查看新建议
              </button>
            </div>
          </div>
        )}
        {draft && (
          <form
            onSubmit={event => {
              event.preventDefault()
              void state.save()
            }}
          >
            {draft.mode === 'review' && (
              <div className="creative-proposal">
                <p className="subtle">来自本机助手</p>
                {draft.text !== draft.proposal.text && (
                  <div className="creative-diff">
                    <span className="subtle">助手原建议</span>
                    <p className="creative-text">{draft.proposal.text}</p>
                  </div>
                )}
              </div>
            )}
            {draft.base !== null && (conflict || draft.base !== draft.text) && (
              <div className="creative-diff">
                <span className="subtle">修改前</span>
                <p className="creative-text">{draft.base}</p>
              </div>
            )}
            <label className="creative-label">
              <span>{label}草稿</span>
              <textarea
                aria-label={label + '草稿'}
                rows={4}
                maxLength={creativeLimit}
                disabled={working || waiting || changed || Boolean(view?.problem)}
                value={draft.text}
                onChange={event => state.change(event.target.value)}
                onBlur={e=>{
                  if(e.relatedTarget instanceof HTMLElement&&e.relatedTarget.closest('form')===e.currentTarget.form)return
                  if(state.canSave&&draft.mode==='revise'&&draft.base!==draft.text)void state.save()
                }}
                onKeyDown={e=>{
                  if((e.metaKey||e.ctrlKey)&&e.key==='Enter'&&!e.nativeEvent.isComposing&&state.canSave){
                    e.preventDefault()
                    void state.save()
                  }
                }}
              />
            </label>
            {needsConsent && (
              <label className="creative-consent">
                <input
                  type="checkbox"
                  disabled={working || waiting || changed}
                  checked={state.upgrade}
                  onChange={event => state.setUpgrade(event.target.checked)}
                />
                备份并升级素材库，旧版应用将无法打开此库。
              </label>
            )}
            {changed && <p role="alert">图片或原件已变化，请查看后重新送审。</p>}
            {conflict && !changed && !waiting && !view?.problem && (
              <div className="creative-conflict">
                <p role="alert">库中内容已更新，请对照上方当前已保存内容与修改前。</p>
                <button type="button" disabled={working} onClick={state.rebase}>
                  保留输入，继续编辑
                </button>
              </div>
            )}
            {detached && !incoming && !waiting && (
              <p role="alert">当前草稿未绑定本次助手审阅，请从本机助手重新送审后再保存。</p>
            )}
            {waiting ? (
              <div className="creative-actions">
                <button type="button" disabled={working} onClick={state.refresh}>
                  查看推演保存结果
                </button>
                {missing && (
                  <>
                    <button type="button" disabled={working} onClick={state.resume}>
                      确认未保存后继续编辑
                    </button>
                    <button type="button" disabled={working} onClick={state.cancel}>
                      放弃本次推演
                    </button>
                  </>
                )}
              </div>
            ) : (
              <div className="creative-actions">
                <button type="submit" className="primary" disabled={!state.canSave}>
                  确认保存{label}
                </button>
                <button type="button" disabled={working} onClick={state.cancel}>
                  取消本次推演
                </button>
              </div>
            )}
          </form>
        )}
      </details>
    </section>
  )
}

export interface CreativeNotesProps {
  scope: OrganizationScope
  assetId: string
  revision: string
  suggestion?: AssistantSuggestion
  onSuggestionHandled?: () => void
  readOnly?: boolean
}

export function CreativeNotes({
  scope,
  assetId,
  revision,
  suggestion,
  onSuggestionHandled,
  readOnly = false,
}: CreativeNotesProps) {
  const fields: CreativeField[] = ['prompt', 'idea']
  return (
    <section className="detail-section creative-notes" aria-label="助手笔记">
      {fields.map(field => (
        <CreativeNoteField
          key={JSON.stringify([scope.libraryIdentity, scope.generation, assetId, revision, field, readOnly])}
          target={{ ...scope, assetId, assetRevision: revision, field }}
          suggestion={suggestion}
          onSuggestionHandled={onSuggestionHandled}
          readOnly={readOnly}
        />
      ))}
    </section>
  )
}
