import React from 'react'
import { Folder, Palette, Sparkles } from 'lucide-react'

export function FolderCard({ name, count, covers, colors, ai, onOpen, openLabel }: {
  name: string; count: number; covers?: string[]; colors?: string[]; ai?: boolean; openLabel?: string; onOpen: () => void
}) {
  const Icon = colors ? Palette : ai ? Sparkles : Folder
  const pictures = colors ? colors.slice(0, 3).map(color => <span key={color} className="folder-color" style={{ background: color }} />)
    : (covers ?? []).slice(0, 3).map((src, i) => <img key={src + i} src={src} alt="" loading="lazy" />)
  return <button className="visual-folder" onClick={onOpen} aria-label={openLabel || `打开文件夹 ${name}`}>
    <span className="folder-object">{pictures.length ? pictures : <span className="folder-symbol"><Icon /></span>}</span>
    <strong><Icon />{name}</strong><small>{count} {colors ? '种颜色' : '份内容'}{ai ? ' · AI 自动归类' : ''}</small>
  </button>
}
