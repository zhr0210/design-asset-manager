import React, { useCallback, useEffect, useRef, useState } from 'react'
import { Sparkles } from 'lucide-react'
import {
  assistantLimit,
  type AssistantSnapshot,
  type AssistantNavigation,
  type AssistantSurface,
  type AssistantTarget,
} from '../../../shared/contracts/assistant.contract'
import type { Asset } from '../../stores/asset.store'
import type { ActiveLibraryHostProjection } from '../../../shared/contracts/active-library.contract'
import { getWorkspaceClient } from '../../workspace-client'
import { mapSearchAsset } from '../../stores/asset.store'
import { holdAssistantInput, readAssistantInput } from '../library/canvas/canvas-session'
import AssistantPanel from './AssistantPanel'

interface Props {
  scope: string
  authority: ActiveLibraryHostProjection
  assets: Map<string, Asset>
  ids: string[]
  selected?: Asset | null
  enabled: boolean
  notice: (value: string) => void
  settings(): void
  inspect: (asset: Asset, intent: AssistantNavigation) => void
}
export function useCanvasAssistant(p: Props) {
  const client = getWorkspaceClient()
  const api = client?.assistant
  const [shown, setShown] = useState(false)
  const [snapshot, setSnapshot] = useState<AssistantSnapshot>()
  const [opening, setOpening] = useState(false)
  const request = useRef(0)
  const entry = useRef<HTMLButtonElement>(null)
  const trigger = useRef<HTMLElement | null>(null)
  const props = useRef(p)
  props.current = p
  const returning = useRef(false)
  function close() {
    returning.current = true
    setShown(false)
  }
  // The entry button sits in the search input, which is back only once the conversation has left.
  // It is disabled while opening, which drops its focus, so a separate window also hands focus back here.
  useEffect(() => {
    if (shown || opening || !returning.current) return
    returning.current = false
    const el = trigger.current
    if (el?.isConnected && el.checkVisibility()) el.focus({ preventScroll: true })
    else entry.current?.focus({ preventScroll: true })
  }, [shown, opening])
  useEffect(() => {
    setSnapshot(undefined)
    setShown(false)
    setOpening(false)
    return () => {
      request.current++
    }
  }, [p.scope])
  useEffect(() => {
    if (!api) return
    const disconnect = client?.onConnectionChanged?.(state => {
      if (!state.connected) {
        request.current++
        setOpening(false)
        setShown(false)
        setSnapshot(undefined)
        if (readAssistantInput(p.scope)) props.current.notice('连接已断开，问题仍在本页。重连后请重新附图。')
      }
    })
    const navigate = api.onNavigate(async intent => {
      const { authority } = props.current
      if (
        authority.state !== 'ready' ||
        intent.libraryIdentity !== authority.identity ||
        intent.generation !== authority.generation
      )
        return
      if (intent.dock) {
        void openRef.current(false)
        return
      }
      if (intent.settings) {
        close()
        props.current.settings()
        return
      }
      if (!intent.target) return
      if (intent.suggestion) close()
      const current = ++request.current
      const { assetId, revision } = intent.target
      const scope = { libraryIdentity: intent.libraryIdentity, generation: intent.generation }
      try {
        const result = await client!.readSearchAssets({ ...scope, ids: [assetId] })
        if (request.current !== current) return
        const row = result.find(a => a.id === assetId && a.revision === revision)
        if (!row) throw Error('ASSISTANT_SOURCE_CHANGED')
        props.current.inspect(mapSearchAsset(row, scope), intent)
      } catch {
        if (request.current === current) props.current.notice('无法核对这张图片，请重新选择后再试。')
      }
    })
    return () => {
      disconnect?.()
      navigate()
    }
  }, [api, client, p.scope])
  const remember = useCallback((text: string) => holdAssistantInput(p.scope, text), [p.scope])
  async function open(append: boolean, surface?: AssistantSurface) {
    const { identity, generation, state } = p.authority
    if (!api || opening || state !== 'ready' || !identity || !generation) return
    if (!shown) trigger.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
    const ids = p.ids.length ? p.ids : p.selected ? [p.selected.id] : []
    const targets: AssistantTarget[] = []
    if (ids.length > assistantLimit && append) {
      p.notice('最多附加 ' + assistantLimit + ' 张图片，请缩小选区。')
      return
    }
    for (const assetId of ids) {
      const asset = p.assets.get(assetId)
      if (!asset?.revision || ids.length > assistantLimit) {
        if (append) {
          p.notice('选中的图片资料不完整，请核对选区。')
          return
        }
        targets.length = 0
        p.notice('本次选区无法附加，请核对资料和图片数量。')
        break
      }
      targets.push({ assetId, revision: asset.revision })
    }
    setOpening(true)
    const current = ++request.current
    try {
      const result = await api.open({ libraryIdentity: identity, generation, targets: surface ? [] : targets, append, ...(surface ? { surface, draft: readAssistantInput(p.scope) } : {}) })
      if (current !== request.current) return
      if (result.surface === 'inline') {
        setSnapshot(result.snapshot)
        setShown(true)
      } else close()
    } catch (e) {
      if (current === request.current) p.notice(e instanceof Error ? e.message : '未能打开助手，请重试。')
    } finally {
      if (current === request.current) setOpening(false)
    }
  }
  const openRef = useRef(open)
  openRef.current = open
  useEffect(() => {
    if (!api || !p.enabled || shown || opening) return
    function shortcut(e: KeyboardEvent) {
      if (
        e.defaultPrevented ||
        e.repeat ||
        e.isComposing ||
        !e.shiftKey ||
        !(e.metaKey || e.ctrlKey) ||
        e.altKey ||
        e.code !== 'Period'
      )
        return
      if (
        (e.target as Element)?.closest?.(
          'input:not([type=checkbox]):not([type=button]),textarea,select,[contenteditable="true"]',
        ) ||
        document.querySelector('dialog[open],[aria-modal="true"]')
      )
        return
      e.preventDefault()
      void open(false)
    }
    window.addEventListener('keydown', shortcut)
    return () => window.removeEventListener('keydown', shortcut)
  })
  return {
    shown: shown && !!snapshot,
    entry: api && p.enabled && (
      <button
        className="library-ai-entry"
        aria-label="打开本机助手"
        aria-haspopup="dialog"
        aria-keyshortcuts="Control+Shift+. Meta+Shift+."
        ref={entry}
        disabled={opening}
        onClick={() => void open(false)}
        title="本机助手 (Ctrl / ⌘ + Shift + .)"
      >
        <Sparkles />
        助手
      </button>
    ),
    attach: api && p.enabled && (
      <button disabled={opening} onClick={() => void open(true)}>
        附到本机助手
      </button>
    ),
    panel:
      api &&
      snapshot &&
      p.authority.state === 'ready' &&
      snapshot.generation === p.authority.generation &&
      snapshot.libraryIdentity === p.authority.identity &&
      <AssistantPanel
        key={snapshot.sessionId}
        api={api}
        initial={snapshot}
        visible={shown}
        close={close}
        detach={'damClient' in window ? () => void open(false, 'window') : undefined}
        initialQuestion={readAssistantInput(p.scope)}
        remember={remember}
      />,
  }
}
