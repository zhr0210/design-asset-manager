import React from 'react'
import { ChevronLeft, ChevronRight, Plus } from 'lucide-react'

export function FloatingNavigation({ back, forward, canBack, canForward, add, title, count, children }: {
  back(): void; forward(): void; canBack: boolean; canForward: boolean; add?(): void; title?: string; count?: string; children?: React.ReactNode
}) {
  return <header className="floating-navigation" aria-label="素材导航">
    <div className="floating-history glass">
      <button title="后退" aria-label="后退" disabled={!canBack} onClick={back}><ChevronLeft /></button>
      <button title="前进" aria-label="前进" disabled={!canForward} onClick={forward}><ChevronRight /></button>
    </div>
    {title && <h1 className="floating-title">{title}{count && <small>{count}</small>}</h1>}
    <div className="floating-actions">{children}
      {add && <button className="glass floating-add" title="添加图片或 MP4 视频" aria-label="添加素材" onClick={add}><Plus /><span>添加</span></button>}</div>
  </header>
}
