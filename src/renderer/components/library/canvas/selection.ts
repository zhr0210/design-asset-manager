/** Everything between two assets in the order shown, both included; just the target when the start is no longer shown. */
export function rangeOf(shown: readonly string[], from: string | null, to: string): string[] {
  const start = from === null ? -1 : shown.indexOf(from), end = shown.indexOf(to)
  if (start < 0 || end < 0) return [to]
  return shown.slice(Math.min(start, end), Math.max(start, end) + 1)
}

/** ⌘A belongs to text while a text field has the focus; a card's own checkbox is not one. */
export function editsText(element: Element | null): boolean {
  if (!(element instanceof HTMLElement)) return false
  return element.isContentEditable || element.matches('textarea,select,input:not([type=checkbox],[type=range],[type=radio],[type=button])')
}

/** Text that can be read and copied beside the canvas; ⌘A pressed there is not about the assets. */
export function readsText(element: Element | null, regions = '[role="dialog"],.gallery-details'): boolean {
  return Boolean(element?.isConnected && element.closest(regions))
}
