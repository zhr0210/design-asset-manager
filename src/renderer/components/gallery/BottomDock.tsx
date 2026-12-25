import React, { useEffect, useRef, useState } from 'react'
import { Folder, ListFilter, Pin, Search, Shuffle, Tags, X } from 'lucide-react'

export interface DockAction { id: string; label: string; Icon: React.ComponentType<any> }
interface Props {
  suggestedColor?: { hex: string }; dismissColor?: () => void
  assetActions?: boolean; submitSearch?: () => void; query: string; setQuery: (v: string) => void
  tags: string[]; chosen: string[]; toggleTag: (v: string) => void; quick: string[]; toggleQuick: (v: string) => void
  category: string; setCategory: (v: string) => void
  menuAction: (v: string) => void; menuItems: DockAction[]; pinned: string[]; togglePin: (id: string) => void
  searchRef?: React.Ref<HTMLInputElement>; unclassifiedUnavailable?: string; searchUnavailable?: string
  searchControl?: React.ReactNode; searchStatus?: React.ReactNode; filterRef?: React.RefObject<HTMLButtonElement>
  assistant?: React.ReactNode; conversation?: React.ReactNode; conversing?: boolean; selection?: React.ReactNode
}
type Popup = 'filter'

/** One floating input for finding material. Search options share one popover. */
export function BottomDock(p: Props) {
  const { assetActions = true, query, setQuery, searchControl, chosen, quick, category, suggestedColor, dismissColor } = p
  const composing = useRef(false), [composition, setComposition] = useState<string | null>(null)
  const [popup, setPopup] = useState<Popup | null>(null)
  const root = useRef<HTMLDivElement>(null), trigger = useRef<HTMLElement | null>(null), wasSearch = useRef(false)
  const close = (restore = false) => { setPopup(null); if (restore) trigger.current?.focus() }
  useEffect(() => { if (p.conversing || !assetActions) setPopup(null) }, [p.conversing, assetActions])
  useEffect(() => {
    if (!suggestedColor) return
    trigger.current = root.current?.querySelector<HTMLButtonElement>('.filter-trigger') ?? null
    setPopup('filter')
  }, [suggestedColor])
  useEffect(() => {
    if (wasSearch.current && popup !== 'filter') dismissColor?.()
    wasSearch.current = popup === 'filter'
  }, [popup, dismissColor])
  useEffect(() => {
    const outside = (event: PointerEvent) => { if (!root.current?.contains(event.target as Node)) close() }
    document.addEventListener('pointerdown', outside)
    return () => document.removeEventListener('pointerdown', outside)
  }, [])
  useEffect(() => {
    if (!popup) return
    const color = popup === 'filter' && suggestedColor && root.current?.querySelector<HTMLInputElement>('.search-color-fields input')
    if (color) color.focus()
    else root.current?.querySelector<HTMLElement>('[data-dock-popup]:not([hidden]) :is(button:not(:disabled),input:not(:disabled),select:not(:disabled))')?.focus()
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape' && !event.defaultPrevented) { event.preventDefault(); close(true) } }
    document.addEventListener('keydown', escape)
    return () => document.removeEventListener('keydown', escape)
  }, [popup, suggestedColor])
  useEffect(() => {
    const element = root.current, shell = element?.closest<HTMLElement>('.app-shell')
    if (!element || !shell) return
    const observer = new ResizeObserver(() => shell.style.setProperty('--dock-height', `${Math.round(element.getBoundingClientRect().height)}px`))
    observer.observe(element)
    return () => { observer.disconnect(); shell.style.removeProperty('--dock-height') }
  }, [])
  const toggle = (kind: Popup) => (event: React.MouseEvent<HTMLButtonElement>) => { trigger.current = event.currentTarget; setPopup(popup === kind ? null : kind) }
  const filters = chosen.length + quick.length + Number(category !== '全部素材')
  return <div ref={root} className="bottom-dock" onKeyDown={event => {
    if (event.key === 'Escape' && popup) { event.preventDefault(); event.stopPropagation(); close(true) }
  }}>
    {p.selection}
    {p.conversation}
    <div className="dock-surface glass" hidden={p.conversing}>
      {(chosen.length > 0 || quick.length > 0 || category !== '全部素材') && <div className="dock-tag-row" role="group" aria-label="当前筛选">
        {chosen.map(tag => <button key={tag} onClick={() => p.toggleTag(tag)} aria-label={`取消筛选 tag:${tag}`}><span>{tag}</span><X /></button>)}
        {quick.map(id => <button key={id} aria-label={`取消筛选 ${id === 'untagged' ? '未标签' : '未分类'}素材`} onClick={() => p.toggleQuick(id)}><span>{id === 'untagged' ? '未标签' : '未分类'}</span><X /></button>)}
        {category !== '全部素材' && <button aria-label={`取消筛选 ${category}类型`} onClick={() => p.setCategory('全部素材')}><span>{category}</span><X /></button>}
      </div>}
      <div className="dock-search-row">
        <label className="dock-search"><Search /><input type="text" ref={p.searchRef} disabled={Boolean(p.searchUnavailable)} title={p.searchUnavailable}
          aria-label="搜索素材" autoComplete="off" spellCheck={false} value={composition ?? query}
          onFocus={() => { if (popup) close() }} onCompositionStart={event => { composing.current = true; setComposition(event.currentTarget.value) }}
          onCompositionEnd={event => { composing.current = false; setComposition(null); setQuery(event.currentTarget.value) }}
          onChange={event => composing.current ? setComposition(event.target.value) : setQuery(event.target.value)}
          onKeyDown={event => {
            if (event.key !== 'Enter' || composing.current || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return
            event.preventDefault()
            p.submitSearch?.()
          }} placeholder={p.searchUnavailable ?? (assetActions ? '描述你想找的画面，或输入文件名、标签' : '搜索文件夹')} /></label>
        {query && <button className="icon" aria-label="清除搜索" onClick={() => setQuery('')}><X /></button>}
        {assetActions && <button ref={p.filterRef} className="filter-trigger" aria-label="筛选" aria-expanded={popup === 'filter'} aria-controls="retrieval-popover" onClick={toggle('filter')}>
          <ListFilter />筛选{filters > 0 && <b>{filters}</b>}</button>}
        {p.assistant}
      </div>
      {p.searchStatus}
    </div>
    {assetActions && <section id="retrieval-popover" data-dock-popup hidden={popup !== 'filter'} className="dock-popover glass" role="dialog" aria-label="筛选">
      <header><h3>类型</h3><button className="icon" aria-label="收起筛选" onClick={() => close(true)}><X /></button></header><div className="tags">{['全部素材', '图片', '视频'].map(name => <button key={name} aria-pressed={category === name} onClick={() => p.setCategory(name)}>{name}</button>)}
        <button aria-label="未标签" aria-pressed={quick.includes('untagged')} onClick={() => p.toggleQuick('untagged')}><Tags />未标签</button>
        <button aria-label="未分类" disabled={Boolean(p.unclassifiedUnavailable)} title={p.unclassifiedUnavailable} aria-pressed={quick.includes('unclassified')} onClick={() => p.toggleQuick('unclassified')}><Folder />未分类</button></div>
      <h3>标签 <small>同时符合所选标签</small></h3><div className="tags">{p.tags.map(tag => <button key={tag} aria-pressed={chosen.includes(tag)} onClick={() => p.toggleTag(tag)}>{tag}</button>)}
        {!p.tags.length && <p className="subtle">还没有标签</p>}</div>
      <h3>搜索操作</h3>
      <div className="tags">{p.menuItems.map(({id, label, Icon}) => <div className="menu-row" key={id}>
        <button onClick={() => { close(true); p.menuAction(id) }}><Icon />{label}</button>
        <button role="checkbox" aria-checked={p.pinned.includes(id)} aria-label={`固定到侧栏：${label}`} title={p.pinned.includes(id) ? '从侧栏取下' : '固定到侧栏'} onClick={() => p.togglePin(id)}><Pin /></button>
      </div>)}</div>
      {searchControl}
    </section>}
  </div>
}
export const shuffleAction: DockAction = { id: 'shuffle', label: '随机打乱', Icon: Shuffle }
