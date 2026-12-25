import React, { useEffect, useRef, useState } from 'react'
import { ArrowLeft, ArrowRight, X, ZoomIn, ZoomOut } from 'lucide-react'
import type { Asset } from '../../../stores/asset.store'
import type { OrganizationScope } from '../../../../shared/contracts/library-organization.contract'
import { useUIStore } from '../../../stores/ui.store'
import { trapModalTab, useModalFocus } from '../../ui/WorkspacePrimitives'
import { InspectorVideo, sourceUrl } from './AssetNotes'
import { controlledPreview } from './LibraryMedia'

/** One item at full size. The preview shows at once and the original replaces it when it has loaded. */
export function LargeView({ asset, scope, onClose, onPrevious, onNext }: {
  asset: Asset; scope?: OrganizationScope; onClose(): void; onPrevious?(): void; onNext?(): void
}) {
  const root = useRef<HTMLDivElement>(null), theme = useUIStore(state => state.theme)
  useModalFocus(root)
  const preview = controlledPreview(asset), original = scope && sourceUrl(scope, asset)
  const video = asset.fileType?.toLowerCase() === 'mp4'
  const [zoom, setZoom] = useState<number | null>(null)
  const [loaded, setLoaded] = useState<{ src: string; width: number }>()
  const shown = loaded && loaded.src === original ? loaded.src : preview
  const picture = useRef<HTMLImageElement>(null)
  useEffect(() => {
    setZoom(null)
    if (!original || video) return
    const image = new Image()
    image.onload = () => setLoaded({ src: original, width: image.naturalWidth })
    image.src = original
    return () => { image.onload = null }
  }, [original, video])
  const actualWidth = (loaded?.src === original ? loaded?.width : 0) || asset.width || picture.current?.naturalWidth || 0
  const step = (factor: number) => {
    const current = zoom ?? (actualWidth ? (picture.current?.getBoundingClientRect().width ?? actualWidth) / actualWidth : 1)
    setZoom(Math.min(8, Math.max(.05, current * factor)))
  }
  return <div ref={root} role="dialog" aria-modal="true" aria-label="快速查看" data-testid="asset-quick-look" tabIndex={-1} className={'gallery-design minimal-prototype large-view ' + (theme === 'dark' ? 'dark' : '')} onKeyDown={event => {
    if (event.defaultPrevented) return
    const inVideo = (event.target as HTMLElement).closest('video')
    if (event.key === 'Escape' || event.key === ' ' && event.target === event.currentTarget) {
      event.preventDefault(); event.stopPropagation(); onClose(); return
    }
    trapModalTab(event)
    if (inVideo || event.metaKey || event.ctrlKey || event.altKey) return
    const act = { ArrowLeft: onPrevious, ArrowRight: onNext, ...(video ? {} : { '+': () => step(1.25), '=': () => step(1.25), '-': () => step(.8), '0': () => setZoom(null), '1': () => setZoom(1) }) }[event.key]
    if (act) { event.preventDefault(); event.stopPropagation(); act() }
  }}>
    <header>
      <strong title={asset.title}>{asset.title}</strong>
      {!video && <div className="large-view-zoom">
        <button aria-label="缩小" onClick={() => step(.8)}><ZoomOut /></button>
        <button aria-label={zoom === null ? '按实际大小查看' : '适合窗口'} onClick={() => setZoom(zoom === null ? 1 : null)}>{zoom === null ? '实际大小' : '适合窗口'}</button>
        <button aria-label="放大" onClick={() => step(1.25)}><ZoomIn /></button>
      </div>}
      <button aria-label="关闭快速查看" onClick={onClose}><X /></button>
    </header>
    <div className="large-view-stage">
      {video && scope ? <InspectorVideo key={asset.id} asset={asset} scope={scope} autoPlay /> : shown
        ? <img ref={picture} key={asset.id} src={shown} alt={asset.title} draggable={false} className={zoom === null ? 'fit' : undefined}
            style={zoom === null ? undefined : { width: actualWidth * zoom }} onDoubleClick={() => setZoom(zoom === null ? 1 : null)} />
        : <p role="status">预览暂不可用</p>}
    </div>
    {onPrevious && <button className="large-view-step previous" aria-label="上一张" onClick={onPrevious}><ArrowLeft /></button>}
    {onNext && <button className="large-view-step next" aria-label="下一张" onClick={onNext}><ArrowRight /></button>}
  </div>
}
