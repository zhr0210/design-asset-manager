import { miniCpmInstruction, compactTextView, orientTextView } from '../../src/main/background-analysis/minicpm'
import { randomUUID } from 'node:crypto'
import {
  runAnalysis,
  type AnalysisPorts,
  type FieldRequest,
  type PhysicalReading,
} from '../../src/main/background-analysis/analysis-run'
import { analysisPrompt, type AnalysisField } from '../../src/main/background-analysis/analysis-fields'
import { checkSplit, evaluateReadings, strata, type Observation } from './analysis-score'
import { sha, type PanelItem } from './analysis-panel'

export const recipe = 'analysis-fields-v1'
export const directions = '请按指定字段返回。'
export const primary: AnalysisField[] = ['tags', 'caption', 'text']

export function trialOrder() {
  return ['A', 'A', 'A', ...Array.from({ length: 3 }, () => ['A', 'B', 'B', 'A']).flat()]
}

export async function controlResponse(q: PhysicalReading) {
  q.signal.throwIfAborted()
  const fixed = {
    tags: ['圆形', '波浪'],
    caption: '图中有圆形和波浪。',
    style: ['几何'],
    text: { state: 'read', text: 'SAMPLE' },
  }
  const output = q.fields
    .filter(field => !(q.fields.length > 1 && field === 'text'))
    .map(field => [field, fixed[field]])
  return { choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(Object.fromEntries(output)) } }] }
}

interface Setup {
  combined: boolean
  signal: AbortSignal
  modelSha256: string
  invoke: AnalysisPorts['invoke']
  fields?: AnalysisField[]
  optimized?: true
  originals?: readonly PanelItem[]
}

async function textView(item: PanelItem, originals?: readonly PanelItem[]) {
  const full = originals?.find(x => x.id === item.id)
  if (!full || !full.complete || full.sourceSha256 !== item.sourceSha256 || sha(full.image) !== full.inputSha256)
    throw Error('ANALYSIS_CHANGED')
  const compact = item.complete ? undefined : await compactTextView(full.image)
  if (!item.complete && !compact) return item
  const oriented = await orientTextView(compact ?? item.image)
  const image = oriented ?? compact
  return image ? {
    image,
    complete: true,
    inputSha256: sha(image),
    preprocessing: ['minicpm-ocr-v2', compact && 'compact', oriented && 'orient'].filter(Boolean).join('-'),
  } : item
}

export async function measurePanel(panel: readonly PanelItem[], setup: Setup) {
  const { combined, signal, modelSha256, invoke, fields = primary } = setup
  checkSplit(panel)
  if (!panel.length || new Set(panel.map(s => s.partition)).size !== 1) throw Error('ANALYSIS_PANEL_INVALID')
  const token = randomUUID()
  const started = performance.now()
  const samples = []
  for (const item of panel) {
    signal.throwIfAborted()
    const { id, sourceSha256, inputSha256, complete, image, preprocessing } = item
    const reading = setup.optimized && fields.includes('text') ? await textView(item, setup.originals) : item
    const approved: FieldRequest[] = fields.map(field => {
      const view = field === 'text' ? reading : item
      return {
        id: id + '-' + field,
        field,
        signal,
        input: {
          libraryIdentity: 'isolated-measurement',
          generation: token,
          sessionToken: token,
          assetId: id,
          assetRevision: sourceSha256,
          previewGeneration: view.inputSha256,
          view: 'whole',
          preprocessing: view.preprocessing,
          coverage: view.complete ? 'whole' : 'partial',
          inputSha256: view.inputSha256,
          modelSha256,
          authorization: fields.join('-'),
          recipe,
        },
      }
    })
    const observation: Observation = { id }
    const receipts = new Map<string, string>()
    const { results, calls } = await runAnalysis(
      approved,
      {
        inspect: async r => (receipts.has(r.id) ? 'stored' : 'needed'),
        read: async input => input.inputSha256 === reading.inputSha256 ? reading.image : image,
        invoke,
        commit: async (r, result, callId) => {
          if (r.field !== result.field || receipts.has(r.id)) throw Error('ANALYSIS_ATTRIBUTION')
          if (result.field === 'text') observation.reading = result.value
          else if (result.field === 'caption') observation.caption = result.value
          else observation[result.field] = result.value
          receipts.set(r.id, callId)
          return 'stored'
        },
      },
      { combined, retryMissing: true, signal },
    )
    signal.throwIfAborted()
    for (const r of results) {
      if (
        (r.status === 'stored') !== receipts.has(r.id) ||
        (receipts.has(r.id) && !r.callIds.includes(receipts.get(r.id)!))
      )
        throw Error('ANALYSIS_ATTRIBUTION')
    }
    const textInput = reading === item ? undefined : {
      inputSha256: reading.inputSha256,
      preprocessing: reading.preprocessing,
      complete: reading.complete,
    }
    samples.push({ id, sourceSha256, inputSha256, preprocessing, complete, textInput, observation, results, calls })
  }
  const elapsedMs = performance.now() - started
  const observations = samples.map(s => s.observation)
  const calls = samples.flatMap(s => s.calls)
  if (new Set(calls.map(c => c.id)).size !== calls.length) throw Error('ANALYSIS_ATTRIBUTION')
  const results = samples.flatMap(s => s.results)
  const byLayer = strata.flatMap(layer => {
    const rows = panel.filter(s => s.stratum.includes(layer))
    if (!rows.length) return []
    const ids = new Set(rows.map(s => s.id))
    return [
      {
        layer,
        series: new Set(rows.map(s => s.series)).size,
        scores: evaluateReadings(
          rows,
          observations.filter(s => ids.has(s.id)),
          fields,
        ),
      },
    ]
  })
  const editions = panel.filter(s => s.series === 'edition')
  const julyHits = observations
    .filter(o => editions.some(s => s.id === o.id) && o.reading?.text.includes('JULY'))
    .map(o => o.id)
  return {
    fields,
    combined,
    logical: results.length,
    accepted: results.filter(r => r.status === 'stored').length,
    retries: calls.filter(c => c.retry).length,
    elapsedMs,
    calls,
    samples: samples.map(({ calls: _, ...sample }) => sample),
    scores: evaluateReadings(panel, observations, fields),
    byLayer,
    julyOnly:
      editions.length === 2 && fields.includes('text')
        ? julyHits.length === 1 && editions.some(s => s.id === julyHits[0] && s.truth.text.endsWith('JULY'))
        : null,
    promptSha256: (combined ? [fields] : fields.map(f => [f])).map(group =>
      sha((setup.optimized && miniCpmInstruction(group)) || analysisPrompt(group) + '\n' + directions),
    ),
    captionFactErrorRate: null,
    editMs: null,
    edits: null,
    abandonRate: null,
    releaseQualified: false,
  }
}
