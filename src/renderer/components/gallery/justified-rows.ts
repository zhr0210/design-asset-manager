export interface Tile { left: number; top: number; width: number; height: number }

/** Lays pictures out in reading order. Every row has one height and fills the width; no picture is cropped.
 * Very long pictures are limited to a sane frame and shown whole inside it. */
export function justifiedRows(ratios: readonly number[], width: number, target: number, options: { gap: number; caption: number; rowGap: number }) {
  const { gap, caption, rowGap } = options, tiles: Tile[] = []
  const shapes = ratios.map(ratio => Math.min(Math.max(Number.isFinite(ratio) && ratio > 0 ? ratio : 1, .5), 2.8))
  let top = 0, start = 0
  while (start < shapes.length) {
    let end = start, sum = 0
    const fitted = (count: number, total: number) => (width - gap * (count - 1)) / total
    while (end < shapes.length) {
      const next = fitted(end - start + 1, sum + shapes[end])
      // Stop when leaving this picture for the next row keeps the height closer to the requested one.
      if (end > start && next < target && target - next > fitted(end - start, sum) - target) break
      sum += shapes[end++]
      if (next <= target) break
    }
    const full = fitted(end - start, sum)
    // The last row keeps the requested size instead of stretching a few pictures across the window.
    const height = Math.max(1, end === shapes.length && full > target * 1.25 ? Math.min(target, full) : full)
    let left = 0
    for (let i = start; i < end; i++) {
      tiles.push({ left, top, width: shapes[i] * height, height })
      left += shapes[i] * height + gap
    }
    top += height + caption + rowGap
    start = end
  }
  return { tiles, height: Math.max(0, top - rowGap) }
}
