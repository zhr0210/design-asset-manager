import { useEffect, useRef } from 'react'

const editing = new Set<object>()
/** Short-lived forms must finish or cancel before a global transition. */
export function useTransientWorkspaceEdit(dirty: boolean): () => boolean {
  const owner = useRef({}).current
  useEffect(() => {
    if (!dirty) return
    editing.add(owner)
    return () => { editing.delete(owner) }
  }, [dirty, owner])
  return () => editing.size > (editing.has(owner) ? 1 : 0)
}
export function hasTransientWorkspaceEdits(): boolean { return editing.size > 0 }
