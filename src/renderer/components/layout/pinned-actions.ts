import { useCallback, useSyncExternalStore } from 'react'

const key = 'dam-pinned-actions', listeners = new Set<() => void>()
const read = () => { try { return localStorage.getItem(key) ?? '[]' } catch { return '[]' } }
const parse = (value: string): string[] => { try { const list = JSON.parse(value); return Array.isArray(list) ? list.filter(id => typeof id === 'string') : [] } catch { return [] } }

/** Actions the owner keeps in the sidebar. A preference of this device, never part of a library. */
export function usePinnedActions() {
  const saved = useSyncExternalStore(listener => { listeners.add(listener); return () => { listeners.delete(listener) } }, read, () => '[]')
  const togglePin = useCallback((id: string) => {
    const list = parse(read()), next = list.includes(id) ? list.filter(v => v !== id) : [...list, id]
    try { localStorage.setItem(key, JSON.stringify(next)) } catch { return }
    listeners.forEach(listener => listener())
  }, [])
  return { pinned: parse(saved), togglePin }
}
