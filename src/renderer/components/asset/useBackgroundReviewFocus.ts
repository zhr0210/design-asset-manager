import { useLayoutEffect, useRef } from 'react'

export function useBackgroundReviewFocus(open: boolean, busy: boolean) {
  const trigger = useRef<HTMLButtonElement | null>(null)
  const region = useRef<HTMLDivElement>(null)
  const active = useRef(false)
  useLayoutEffect(() => {
    if (busy || active.current === open) return
    active.current = open
    if (open) {
      region.current?.querySelector('button')?.focus({ preventScroll: true })
      region.current?.scrollIntoView({ block: 'center', behavior: 'instant' })
    } else {
      trigger.current?.focus({ preventScroll: true })
      trigger.current?.scrollIntoView({ block: 'nearest', behavior: 'instant' })
    }
  }, [open, busy])
  return { trigger, region }
}
