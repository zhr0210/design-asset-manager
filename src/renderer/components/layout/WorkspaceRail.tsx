import React, { useState } from 'react'
import { NavLink, useNavigate } from 'react-router-dom'
import { Folder, Images, LibraryBig, Moon, PanelLeft, Palette, Settings2, Sun, Trash2 } from 'lucide-react'
import { appPath } from '../../../shared/workflows/app-navigation.workflow'
import { useUIStore } from '../../stores/ui.store'
import { useExternalTools } from '../settings/useExternalTools'
import '../../styles/workbench.css'

type Destination = 'all' | 'folders' | 'trash'
const destinations: { id: Destination; name: string; Icon: typeof Images }[] = [
  { id: 'all', name: '全部', Icon: Images }, { id: 'folders', name: '文件夹', Icon: Folder }, { id: 'trash', name: '回收站', Icon: Trash2 },
]
export interface RailFolder { id: string; name: string; count: number; palette: boolean }
export interface RailAction { id: string; label: string; Icon: React.ComponentType<any> }

/** Navigation at the side of the workspace: places on top, the owner's pinned actions above appearance and settings. */
export default function WorkspaceRail({ destination, onDestination, onManage, folders = [], folder, onFolder, pins = [], onPin }: {
  destination?: Destination; onDestination?(value: Destination): void; onManage?(): void
  folders?: RailFolder[]; folder?: string; onFolder?(id: string): void
  pins?: RailAction[]; onPin?(id: string): void
}) {
  const navigate = useNavigate()
  const waiting = useExternalTools().tools?.proposals.length ?? 0
  const { theme, toggleTheme } = useUIStore()
  const [expanded, setExpanded] = useState(() => { try { return localStorage.getItem('dam-nav') === 'open' } catch { return false } })
  const resize = () => setExpanded(open => { try { localStorage.setItem('dam-nav', open ? 'closed' : 'open') } catch { /* this window only */ } return !open })
  const open = (value: Destination) => onDestination ? onDestination(value) : navigate('/library', { state: { libraryDestination: value } })
  return <aside className="icon-rail" aria-label="主导航" data-testid="library-sidebar" data-expanded={expanded || undefined}>
    <button type="button" className="rail-item rail-toggle" aria-label={expanded ? '收起导航' : '展开导航'} aria-expanded={expanded} onClick={resize}>
      <PanelLeft /><span>{expanded ? '收起' : '导航'}</span></button>
    <nav aria-label="工作区导航">{destinations.map(({ id, name, Icon }) => <button key={id} type="button" aria-label={name}
      aria-pressed={destination === id} className="rail-item" onClick={() => open(id)}><Icon /><span>{name}</span></button>)}
    </nav>
    {expanded && folders.length > 0 && <div className="rail-folders" role="group" aria-label="文件夹列表">{folders.map(item =>
      <button key={item.id} type="button" className="rail-item" aria-pressed={folder === item.id} title={item.name} onClick={() => onFolder?.(item.id)}>
        {item.palette ? <Palette /> : <Folder />}<span>{item.name}</span><small>{item.count}</small></button>)}</div>}
    <div className="rail-bottom">
      {pins.length > 0 && <div className="rail-pins" role="group" aria-label="固定的操作">{pins.map(({ id, label, Icon }) =>
        <button key={id} type="button" className="rail-item" title={label} onClick={() => onPin?.(id)}><Icon /><span>{label}</span></button>)}</div>}
      <a href="#" className="rail-item" aria-label="资料库管理" onClick={event => {
        event.preventDefault(); if (onManage) onManage(); else navigate('/library', { state: { libraryManage: true } })
      }}><LibraryBig /><span>资料库</span></a>
      <button type="button" className="rail-item" aria-label="切换明暗外观" onClick={toggleTheme}>{theme === 'dark' ? <Sun /> : <Moon />}<span>{theme === 'dark' ? '浅色' : '深色'}</span></button>
      <NavLink to={waiting ? appPath('settings') + '?section=tools' : appPath('settings')} aria-label="打开设置" title={waiting ? `${waiting} 条外部工具的建议等你确认` : undefined} className="rail-item">
        <Settings2 /><span>设置</span>{waiting > 0 && <b className="rail-count" aria-hidden="true">{waiting}</b>}</NavLink>
    </div>
  </aside>
}
