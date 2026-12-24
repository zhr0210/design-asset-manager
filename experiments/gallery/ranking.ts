import { projectAssetDiscovery } from '../../src/shared/workflows/asset-discovery.workflow'
import { reciprocalRank, insertCandidate } from '../../src/main/retrieval-workspace/ranking'
import { confirmed } from './tags.ts'
import type { Asset } from './corpus.ts'
import type { Query } from './sdk.ts'
export type SimilarityAsset = Pick<Asset, 'id' | 'version' | 'sha' | 'png'>
export function selectSemanticCandidates(scores: Map<string, number>, mode: 'rrf' | 'guided', floor = 0.2) {
  const finite = [...scores].filter(([, v]) => Number.isFinite(v))
  if (mode === 'rrf') return new Map(finite)
  const aboveFloor = finite.filter(([, v]) => v >= floor)
  if (!aboveFloor.length) return new Map<string, number>()
  const sorted = finite.map(([, v]) => v).sort((a, b) => a - b)
  const mid = Math.floor(sorted.length / 2)
  const median = sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2
  if (finite.length >= 4 && median + Number.EPSILON >= 0.45) {
    const top = sorted[sorted.length - 1]
    const minAbsolutePeak = 0.64,
      minPeakLift = 0.055,
      clusterBand = 0.035
    if (top < minAbsolutePeak || top - median + Number.EPSILON < minPeakLift) return new Map<string, number>()
    const cutoff = Math.max(floor, median + minPeakLift, top - clusterBand)
    return new Map(aboveFloor.filter(([, v]) => v + Number.EPSILON >= cutoff))
  }
  return new Map(aboveFloor)
}
export type Similarity = (query: string, assets: readonly SimilarityAsset[]) => Promise<Map<string, number>>
export async function rank(
  assets: Asset[],
  { query, folder, mode = 'guided', color, offset = 0 }: Query,
  similarity?: Similarity,
) {
  if (!Number.isSafeInteger(offset) || offset < 0) throw Error('INVALID')
  const q = query.trim().toLowerCase()
  const hex = color?.toLowerCase()
  const rows = assets.filter(
    (a) =>
      (!folder || a.folder === folder) && (!hex || a.color === hex || a.palette.some((s) => s.hex === hex)),
  )
  let degraded = false
  const scores =
    q && similarity && mode !== 'text'
      ? await similarity(query, assets).catch(() => {
          degraded = true
          return new Map<string, number>()
        })
      : new Map<string, number>()
  const candidates: { id: string; similarity: number }[] = []
  const accepted = selectSemanticCandidates(scores, mode === 'rrf' ? 'rrf' : 'guided')
  let coverage = 0
  for (const a of rows) {
    const value = scores.get(a.id)
    if (value === undefined || !Number.isFinite(value)) continue
    coverage++
    if (accepted.has(a.id)) insertCandidate(candidates, { id: a.id, similarity: value })
  }
  const semantic = new Map(candidates.map((a, i) => [a.id, { rank: i + 1, value: a.similarity }]))
  const fields = rows.map((a) => ({
    id: a.id,
    fileName: a.name,
    tags: confirmed(a),
    aiCaption: a.description,
    aiOcrText: a.ocr,
    aiPrompt: a.prompt,
  }))
  const { matches: hits } = projectAssetDiscovery({
    assets: fields,
    query,
    tagScope: 'confirmed-only',
  })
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
    const reason = [
      text,
      vector && 'EmbeddingGemma 2 ' + vector.value.toFixed(3),
      color && (a.color === hex ? '主色 ' : '配色 ') + color,
    ]
      .filter(Boolean)
      .join(' · ')
    const exact = mode === 'guided' && [a.name, ...confirmed(a)].some((v) => v.toLowerCase() === q)
    const score =
      (exact ? 1 : 0) + (hit ? reciprocalRank(hit.rank) : 0) + (vector ? reciprocalRank(vector.rank) : 0)
    matches.push({ a, reason, score })
  }
  return {
    degraded,
    coverage,
    scope: rows.length,
    total: matches.length,
    matches: matches.sort((a, b) => b.score - a.score).slice(offset, offset + 100),
  }
}
