export function summarize(raw: number[], budget: number) {
  if (!raw.length || raw.some((t) => !Number.isFinite(t) || t < 0)) throw Error('INVALID_SAMPLE')
  const sorted = [...raw].sort((a, b) => a - b)
  const percentile = (p: number) => sorted[Math.ceil(p * raw.length) - 1]
  return {
    n: raw.length,
    p50: percentile(0.5),
    p95: percentile(0.95),
    max: sorted.at(-1),
    budget,
    over: raw.filter((t) => t > budget).length,
    raw,
  }
}
export function measurements() {
  const entries = new Map<string, { budget: number; raw: number[] }>()
  return {
    record(key: string, budget: number, start: number) {
      const entry = entries.get(key) ?? { budget, raw: [] }
      entry.raw.push(Number((performance.now() - start).toFixed(2)))
      entries.set(key, entry)
    },
    report: () =>
      Object.fromEntries([...entries].map(([key, { raw, budget }]) => [key, summarize(raw, budget)])),
  }
}
