import { create } from 'zustand'

export type AppTheme = 'light' | 'dark'
/** What the person chose; 'system' follows the computer. */
export type AppAppearance = AppTheme | 'system'
export type AppLanguage = 'zh' | 'en'

interface UIState {
  theme: AppTheme
  appearance: AppAppearance
  setAppearance: (appearance: AppAppearance) => void
  language: AppLanguage
  toggleTheme: () => void
  setLanguage: (lang: AppLanguage) => void
  t: (key: string) => string
}

// Global dictionary for core interface translation
const TRANSLATIONS: Record<AppLanguage, Record<string, string>> = {
  zh: {
    // Sidebar
    'menu.dashboard': '仪表盘',
    'menu.downloads': '下载队列',
    'menu.library': '素材工作区',
    'menu.tags': '标签管理',
    'menu.modelLibrary': '模型库',
    'menu.aiConsole': 'AI 控制台',
    'menu.settings': '设置',
    // Tooltips
    'tooltip.theme.light': '切换至白天模式',
    'tooltip.theme.dark': '切换至黑夜模式',
    'tooltip.lang.en': 'Switch to English',
    'tooltip.lang.zh': '切换至中文',
  },
  en: {
    // Sidebar
    'menu.dashboard': 'Dashboard',
    'menu.downloads': 'Downloads',
    'menu.library': 'Asset Workspace',
    'menu.tags': 'Tags',
    'menu.modelLibrary': 'Model Library',
    'menu.aiConsole': 'AI Console',
    'menu.settings': 'Settings',
    // Tooltips
    'tooltip.theme.light': 'Switch to Day Mode',
    'tooltip.theme.dark': 'Switch to Night Mode',
    'tooltip.lang.en': 'Switch to English',
    'tooltip.lang.zh': '切换至中文',
  }
}

const systemDark = typeof window.matchMedia === 'function' ? window.matchMedia('(prefers-color-scheme: dark)') : undefined
const readAppearance = (value: string | null): AppAppearance | undefined =>
  value === 'dark' || value === 'light' || value === 'system' ? value : undefined
const resolveTheme = (appearance: AppAppearance): AppTheme =>
  appearance === 'system' ? systemDark?.matches ? 'dark' : 'light' : appearance

const applyTheme = (theme: AppTheme) => {
  const root = window.document.documentElement
  if (theme === 'dark') {
    root.classList.add('dark')
  } else {
    root.classList.remove('dark')
  }
}

const getInitialLanguage = (): AppLanguage => {
  const saved = localStorage.getItem('app-lang') as AppLanguage
  if (saved === 'en' || saved === 'zh') {
    return saved
  }
  return 'zh'
}

// Perform initial styling side-effect immediately
const initialAppearance = readAppearance(localStorage.getItem('app-theme')) ?? 'system'
applyTheme(resolveTheme(initialAppearance))

export const useUIStore = create<UIState>((set, get) => ({
  theme: resolveTheme(initialAppearance),
  appearance: initialAppearance,
  language: getInitialLanguage(),

  setAppearance: appearance => {
    localStorage.setItem('app-theme', appearance)
    show(appearance)
  },

  toggleTheme: () => get().setAppearance(get().theme === 'light' ? 'dark' : 'light'),

  setLanguage: (lang) => {
    localStorage.setItem('app-lang', lang)
    set({ language: lang })
  },

  t: (key) => {
    const lang = get().language
    return TRANSLATIONS[lang][key] || key
  }
}))

function show(appearance: AppAppearance) {
  const theme = resolveTheme(appearance)
  applyTheme(theme)
  useUIStore.setState({ theme, appearance })
}

systemDark?.addEventListener?.('change', () => { if (useUIStore.getState().appearance === 'system') show('system') })

// Same-origin desktop surfaces share the saved appearance. This event carries
// only that preference; native card authority and business state remain Host-owned.
window.addEventListener?.('storage', event => {
  const appearance = event.key === 'app-theme' ? readAppearance(event.newValue) : undefined
  if (appearance) show(appearance)
})
