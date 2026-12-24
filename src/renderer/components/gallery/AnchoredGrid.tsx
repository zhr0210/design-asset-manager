import React, { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { justifiedRows } from './justified-rows'

export const MIN_TILE_SIZE = 150
/** The density control keeps its saved range; a row is three quarters of it high. */
const rowHeight = (density: number) => density * .75
const CAPTION = 54

export interface GridAnchor { id: string; top: number }
export function captureGridAnchor(id: string): GridAnchor | null {
  const tile = document.querySelector<HTMLElement>(`[data-grid-asset="${CSS.escape(id)}"]`)
  if (!tile) return null
  tile.parentElement?.dispatchEvent(new Event('dam-grid-capture'))
  return { id, top: tile.getBoundingClientRect().top }
}
interface Place { left: number; top: number; width: number }
/** Places inside the grid, so that scrolling between two layouts does not count as movement. */
function measure(grid: HTMLElement) {
  const frame = grid.getBoundingClientRect()
  return new Map<string, Place>(Array.from(grid.querySelectorAll<HTMLElement>('[data-grid-asset]'), e => {
    const { left, top, width } = e.getBoundingClientRect()
    return [e.dataset.gridAsset!, { left: left - frame.left, top: top - frame.top, width }]
  }))
}

/** Pictures keep their real proportions. The opened picture stays at the same height while the width changes. */
export function AnchoredGrid<T extends { id: string }>({ items, tileSize, anchor, ratio, render }: {
  items: T[]; tileSize: number; anchor: GridAnchor | null; ratio: (item: T) => number; render: (item: T) => React.ReactNode
}) {
  const ref = useRef<HTMLDivElement>(null), [width, setWidth] = useState(0)
  const before = useRef(new Map<string, Place>()), moving = useRef<Animation[]>([]), settled = useRef('')
  const previous = useRef<GridAnchor | null>(null), scrolled = useRef(0)
  const stoodAt = useRef(0), framed = useRef('')
  const settle = () => { moving.current.forEach(a => a.cancel()); moving.current = [] }
  useLayoutEffect(() => {
    const grid = ref.current
    if (!grid) return
    const scroll = grid.closest<HTMLElement>('.library-content')
    const follow = () => { scrolled.current = scroll?.scrollTop ?? 0; stoodAt.current = grid.getBoundingClientRect().top }
    const capture = () => { before.current = measure(grid); follow(); settle() }
    scroll?.addEventListener('scroll', follow, { passive: true })
    const observer = new ResizeObserver(entries => setWidth(Math.round(entries[0].contentRect.width)))
    grid.addEventListener('dam-grid-capture', capture)
    observer.observe(grid)
    setWidth(grid.clientWidth)
    return () => { observer.disconnect(); grid.removeEventListener('dam-grid-capture', capture); scroll?.removeEventListener('scroll', follow); settle() }
  }, [])
  const ratios = items.map(ratio), shape = ratios.map(r => r.toFixed(3)).join()
  const layout = useMemo(() => justifiedRows(ratios, Math.max(1, width), rowHeight(tileSize), { gap: 14, caption: CAPTION, rowGap: 20 }), [shape, width, tileSize])
  const valid = anchor && items.some(item => item.id === anchor.id) ? anchor : null
  const scroller = ref.current?.closest<HTMLElement>('.library-content')
  const held = valid && layout.tiles[items.findIndex(item => item.id === valid.id)]
  // Room below the last row lets the opened picture stay where it was.
  const height = held && scroller ? Math.max(layout.height, held.top + scroller.clientHeight - (valid.top - scroller.getBoundingClientRect().top)) : layout.height
  const frame = `${width}:${tileSize}:${valid?.id ?? ''}`, signature = `${frame}:${shape}:${items.map(item => item.id).join()}`
  useLayoutEffect(() => {
    const grid = ref.current
    if (!grid || !width) return
    settle()
    const scroll = grid.closest<HTMLElement>('.library-content'), keep = valid ?? previous.current
    // Where the grid stood before this layout, even if a shorter one has just cut the scroll position. A new width or
    // an opened picture can also wrap what lies above the grid; more pictures alone cannot.
    const stood = framed.current && framed.current !== frame ? stoodAt.current
      : grid.getBoundingClientRect().top + (scroll ? scroll.scrollTop - scrolled.current : 0)
    framed.current = frame
    const tile = keep && grid.querySelector<HTMLElement>(`[data-grid-asset="${CSS.escape(keep.id)}"]`)
    if (tile && scroll && settled.current !== signature) {
      const now = tile.getBoundingClientRect().top, was = before.current.get(keep.id)
      scroll.scrollTop += now - (was ? stood + was.top : valid?.top ?? now)
      settled.current = signature
    }
    scrolled.current = scroll?.scrollTop ?? 0
    const after = measure(grid), stands = grid.getBoundingClientRect().top
    if (!matchMedia('(prefers-reduced-motion:reduce)').matches)
      for (const element of grid.querySelectorAll<HTMLElement>('[data-grid-asset]')) {
        const id = element.dataset.gridAsset!, from = before.current.get(id), to = after.get(id)!
        if (!from) continue
        const was = stood + from.top, is = stands + to.top, tall = element.offsetHeight
        if (is + tall < -200 && was + tall < -200 || is > innerHeight + 200 && was > innerHeight + 200) continue
        const x = from.left - to.left, y = keep?.id === id ? 0 : was - is
        if (Math.abs(x) + Math.abs(y) < 1 && Math.abs(from.width - to.width) < 1) continue
        moving.current.push(element.animate([{ transform: `translate(${x}px,${y}px) scale(${from.width / to.width})` }, { transform: 'none' }],
          { duration: 260, easing: 'cubic-bezier(.22,.8,.24,1)' }))
      }
    stoodAt.current = stands
    before.current = after
    previous.current = valid
  }, [signature])
  return <div className="anchored-grid" ref={ref} style={{ height }}>{items.map((item, i) =>
    <div key={item.id} data-grid-asset={item.id} data-grid-anchor={valid?.id === item.id ? 'true' : undefined} className="grid-slot"
      style={{ left: layout.tiles[i].left, top: layout.tiles[i].top, width: layout.tiles[i].width, height: layout.tiles[i].height + CAPTION,
        '--art': layout.tiles[i].height + 'px' } as React.CSSProperties}>{render(item)}</div>)}</div>
}
