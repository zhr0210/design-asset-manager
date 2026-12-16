import { projectAssetDiscovery } from '../../src/shared/workflows/asset-discovery.workflow'
import { reciprocalRank, insertCandidate } from '../../src/main/retrieval-workspace/ranking'
import type { Asset } from './corpus.ts'
import type { Query } from './sdk.ts'
export type Similarity = (query: string) => Promise<Map<string, number>>
export async function rank(
  assets: Asset[],
  { query, folder, mode = 'guided', color }: Query,
  similarity?: Similarity,
) {
  const q = query.trim().toLowerCase()
  const rows = assets.filter((a) => (!folder || a.folder === folder) && (!color || a.color === color))
  let degraded = false
  const scores =
    q && similarity && mode !== 'text'
      ? await similarity(query).catch(() => {
          degraded = true
          return new Map<string, number>()
        })
      : new Map<string, number>()
  const candidates: { id: string; similarity: number }[] = []
  let coverage = 0
  for (const a of rows) {
    const value = scores.get(a.id)
    if (value === undefined || !Number.isFinite(value)) continue
    coverage++
    if (mode === 'rrf' || value >= 0.2) insertCandidate(candidates, { id: a.id, similarity: value })
  }
  const semantic = new Map(candidates.map((a, i) => [a.id, { rank: i + 1, value: a.similarity }]))
  const fields = rows.map((a) => ({
    id: a.id,
    fileName: a.name,
    tags: [a.tag],
    aiCaption: a.description,
    aiOcrText: a.ocr,
    aiPrompt: a.prompt,
  }))
  const { matches: hits } = projectAssetDiscovery({ assets: fields, query, tagScope: 'confirmed-only' })
  const labels: Record<string, string> = {
    filename: '文件名',
    tag: '已确认标签',
    ocr: 'OCR',
    description: '描述',
    prompt: '已保存提示词',
  }
  const lexical = new Map(
    hits.map(({ asset, explanation }, i) => [
      asset.id,
      {
        rank: i + 1,
        text: explanation?.evidence.map((e) => labels[e.kind] ?? e.label).join(' · ') ?? '全部',
      },
    ]),
  )
  const matches = []
  for (const a of rows) {
    const hit = lexical.get(a.id)
    const text = hit?.text
    const vector = semantic.get(a.id)
    if (!text && !vector) continue
    const reason = [text, vector && 'EmbeddingGemma 2 ' + vector.value.toFixed(3), color && '主色 ' + color]
      .filter(Boolean)
      .join(' · ')
    const exact = mode === 'guided' && [a.name, a.tag].some((v) => v.toLowerCase() === q)
    const score =
      (exact ? 1 : 0) + (hit ? reciprocalRank(hit.rank) : 0) + (vector ? reciprocalRank(vector.rank) : 0)
    matches.push({ a, reason, score })
  }
  return {
    degraded,
    coverage,
    scope: rows.length,
    total: matches.length,
    matches: matches.sort((a, b) => b.score - a.score).slice(0, 100),
  }
}
