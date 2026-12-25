export type AppRouteId =
  | 'library'
  | 'legacy-library'
  | 'tag-manager'
  | 'model-library'
  | 'ai-console'
  | 'settings'
  | 'about'
  | 'ai-task-models'
  | 'ai-background'
  | 'ai-diagnostics'

export type AppShellKind = 'desktop'

export interface AppNavigationItem {
  id: Exclude<AppRouteId, 'model-library' | 'ai-task-models' | 'ai-background' | 'ai-diagnostics'>
  path: `/${string}`
  routeSegment: string
  sidebarLabel: string
  topbarTitle: string
  shell: AppShellKind
  showTopbar: boolean
}

export const APP_DEFAULT_ROUTE_ID: AppRouteId = 'library'
export const APP_FALLBACK_TITLE = '设计素材管理器'

export const APP_NAVIGATION_ITEMS: readonly AppNavigationItem[] = [
  {
    id: 'library',
    path: '/library',
    routeSegment: 'library',
    sidebarLabel: '素材工作区',
    topbarTitle: '素材工作区',
    shell: 'desktop',
    showTopbar: false
  },
  {
    id: 'legacy-library',
    path: '/settings/legacy',
    routeSegment: 'settings/legacy',
    sidebarLabel: '找回旧素材',
    topbarTitle: '旧 DAM 库（只读）',
    shell: 'desktop',
    showTopbar: false
  },
  {
    id: 'tag-manager',
    path: '/settings/tags',
    routeSegment: 'settings/tags',
    sidebarLabel: '标签',
    topbarTitle: '标签',
    shell: 'desktop',
    showTopbar: false
  },
  {
    id: 'ai-console',
    path: '/settings/ai',
    routeSegment: 'settings/ai',
    sidebarLabel: 'AI',
    topbarTitle: 'AI',
    shell: 'desktop',
    showTopbar: false
  },
  {id:'about',path:'/settings/about',routeSegment:'settings/about',sidebarLabel:'关于与帮助',topbarTitle:'关于与帮助',shell:'desktop',showTopbar:false},
  {
    id: 'settings',
    path: '/settings',
    routeSegment: 'settings',
    sidebarLabel: '设置',
    topbarTitle: '系统偏好设置',
    shell: 'desktop',
    showTopbar: false
  }
] as const

export const APP_DEFAULT_ROUTE = APP_NAVIGATION_ITEMS.find((item) => item.id === APP_DEFAULT_ROUTE_ID)!
export const APP_HOME_ROUTE = APP_DEFAULT_ROUTE
export const APP_LIBRARY_DOCK_ROUTE = APP_NAVIGATION_ITEMS.find((item) => item.id === 'library')!
export const APP_OVERLAY_ROUTE_IDS: readonly AppRouteId[] = [
  'library',
  'legacy-library',
  'tag-manager',
  'ai-console',
  'settings',
  'about'
] as const
export function getAppNavigationItem(pathname: string): AppNavigationItem | undefined {
  return APP_NAVIGATION_ITEMS.find((item) => item.path === resolveAppPath(pathname).split('?')[0])
}

export function getAppTopbarTitle(pathname: string): string {
  return getAppNavigationItem(pathname)?.topbarTitle ?? APP_FALLBACK_TITLE
}


export function isAppOverlayRoute(pathname: string): boolean {
  const item = getAppNavigationItem(pathname)
  return Boolean(item && APP_OVERLAY_ROUTE_IDS.includes(item.id))
}

export function shouldShowAppTopbar(pathname: string): boolean {
  return getAppNavigationItem(pathname)?.showTopbar ?? true
}

/** Display/navigation metadata only; Main remains the authority. */
const aiDestinations = {
  connections: '/settings/ai',
  'local-models': '/settings/ai?section=local',
  'task-models': '/settings/ai?section=tasks',
  background: '/settings/ai?section=background',
  diagnostics: '/settings/ai?section=diagnostics'
}
export const APP_ROUTE_ALIASES: Readonly<Record<string,string>> = {
  '/dashboard': '/library', '/settings/overview': '/library',
  '/legacy-library': '/settings/legacy', '/tag-manager': '/settings/tags', '/about': '/settings/about',
  '/ai-console': aiDestinations.connections, '/model-library': aiDestinations['local-models'],
  ...Object.fromEntries(Object.entries(aiDestinations).flatMap(([part, to]) =>
    [[`/ai/${part}`, to], [`/settings/ai/${part}`, to]]))
}
export function resolveAppPath(pathname:string,search=''):string {
  return pathname === '/settings' && new URLSearchParams(search).get('section') === 'ai'
    ? aiDestinations.connections : APP_ROUTE_ALIASES[pathname] ?? pathname
}
export function appPath(id:AppRouteId):string {
  switch (id) {
    case 'model-library': return aiDestinations['local-models']
    case 'ai-task-models': return aiDestinations['task-models']
    case 'ai-background': return aiDestinations.background
    case 'ai-diagnostics': return aiDestinations.diagnostics
    default: return APP_NAVIGATION_ITEMS.find(item => item.id === id)!.path
  }
}
export const AI_SECTION_ROUTES:readonly AppRouteId[]=['ai-console','ai-task-models','model-library','ai-background','ai-diagnostics']
export function appScope(id:AppRouteId):'app'|'library'{return ['library','tag-manager'].includes(id)?'library':'app'}
