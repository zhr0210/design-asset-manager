import {currentTagSuggestions,assetInAiFolder} from './ai-folders.workflow'
import type {AssetSearchField,AssetMediaType} from '../contracts/asset-search.contract'
export type AssetDiscoveryMode = 'lexical-only'

export type AssetDiscoveryEvidenceKind =
  | 'title'
  | 'filename'
  | 'tag'
  | 'description'
  | 'ocr'
  | 'prompt'
  | 'ai-tag'
  | 'semantic'
  | 'image-example'
  | 'color'

export type AssetDiscoveryEvidenceMatch = 'exact' | 'phrase' | 'term' | 'vector' | 'measured'

export interface AssetDiscoveryAssetLike {
  id: string
  title?: string | null
  fileName?: string | null
  fileType?: string | null
  tags?: readonly string[] | null
  tagAliases?: readonly string[] | null
  tagAnalysis?:import('../contracts/tag-execution.contract').TagCurrentSummary|null
  visualAi?: import('../contracts/visual-ai.contract').VisualAiSummary
  aiPrompt?: string | null
  aiCaption?: string | null
  aiCaptionIsUserEdited?:boolean|number
  aiCaptionSource?:string
  aiOcrText?: string | null
  sourceSiteId?: string | null
}

export interface AssetDiscoveryRequest<T extends AssetDiscoveryAssetLike> {
  assets: readonly T[]
  query?: string | null
  sourceSiteId?: string | null
  tagScope?: 'confirmed-only' | 'includes-pending'
  tagQueries?: readonly string[] | null
  fields?:readonly AssetSearchField[]
  aiFolderId?:string
  untagged?:boolean
  mediaType?:AssetMediaType
}

export interface AssetDiscoveryEvidence {
  kind: AssetDiscoveryEvidenceKind
  match: AssetDiscoveryEvidenceMatch
  label: string
}

export interface AssetDiscoveryExplanation {
  lane: 'lexical' | 'semantic' | 'hybrid'
  evidence: readonly AssetDiscoveryEvidence[]
  similarity?:number
  spaceId?:string
}

export interface AssetDiscoveryMatch<T extends AssetDiscoveryAssetLike> {
  asset: T
  explanation: AssetDiscoveryExplanation | null
}

export interface AssetDiscoveryProjection<T extends AssetDiscoveryAssetLike> {
  mode: AssetDiscoveryMode
  state: 'all-assets' | 'matched' | 'no-matches'
  matches: readonly AssetDiscoveryMatch<T>[]
}

interface LexicalField {
  scope:AssetSearchField
  kind: AssetDiscoveryEvidenceKind
  label: string
  value: string
  priority: number
}

type PreparedField = LexicalField & { normalized: string }

interface RankedEvidence {
  evidence: AssetDiscoveryEvidence
  rank: number
}

interface RankedMatch<T extends AssetDiscoveryAssetLike> {
  match: AssetDiscoveryMatch<T>
  rank: number
  sourceOrder: number
}

const MAX_EVIDENCE_PREVIEW_LENGTH = 72

export function assetMediaType(fileType?:string|null): AssetMediaType | undefined {
  const type = fileType?.toLowerCase().replace(/^\./,'')
  if (!type) return
  if (['mp4','webm','mov'].includes(type)) return 'video'
  if (['ttf','otf','woff','woff2'].includes(type)) return 'font'
  if (type === 'txt') return 'text'
  if (type === 'pdf') return 'document'
  if (['png','jpg','jpeg','gif','webp','bmp','tif','tiff','avif','heif','heic','svg'].includes(type)) return 'image'
}

export function projectAssetDiscovery<T extends AssetDiscoveryAssetLike>(
  request: AssetDiscoveryRequest<T>
): AssetDiscoveryProjection<T> {
  const query = normalizeText(request.query)
  const constrainedAssets = request.assets.filter(asset=>inScope(asset,request))

  if (!query) {
    return {
      mode: 'lexical-only',
      state: 'all-assets',
      matches: constrainedAssets.map(asset => {
        const evidence=tagEvidence(asset,request)
        return {asset,explanation:evidence.length?{lane:'lexical',evidence}:null}
      })
    }
  }

  const terms = tokenizeQuery(query)
  if (!terms.length) return {mode:'lexical-only',state:'no-matches',matches:[]}
  const matches = constrainedAssets
    .map((asset, sourceOrder) => createRankedMatch(
      asset,
      sourceOrder,
      query,
      terms,
      request.tagScope ?? 'confirmed-only',request.fields
    ))
    .filter((candidate): candidate is RankedMatch<T> => candidate !== null)
    .sort((left, right) => {
      if (left.rank !== right.rank) return right.rank - left.rank
      return left.sourceOrder - right.sourceOrder
    })
    .map(({match}) => {
      const tags=tagEvidence(match.asset,request)
      if(!tags.length || !match.explanation)return match
      const fields=match.explanation.evidence.filter(e=>!tags.some(tag=>tag.label===e.label))
      return {...match,explanation:{...match.explanation,evidence:[...tags,...fields].slice(0,3)}}
    })

  return {
    mode: 'lexical-only',
    state: matches.length > 0 ? 'matched' : 'no-matches',
    matches
  }
}

function matchesTagQueries(asset: AssetDiscoveryAssetLike, queries: readonly string[] | null | undefined, scope: 'confirmed-only'|'includes-pending'): boolean {
  return (queries ?? []).every((query) => {
    const normalized = normalizeText(query)
    if (normalized === 'special:untagged') return (asset.tags ?? []).length === 0
    if (normalized === 'special:ai_pending') return Boolean(currentTagSuggestions(asset)?.pendingTags.length)
    if (!normalized.startsWith('tag:')) return true
    const expected = normalized.slice(4).trim()
    return [...(asset.tags ?? []), ...(asset.tagAliases ?? []), ...(scope==='includes-pending'?currentTagSuggestions(asset)?.pendingTags??[]:[])].some((tag) => normalizeText(tag) === expected)
  })
}

function createRankedMatch<T extends AssetDiscoveryAssetLike>(
  asset: T,
  sourceOrder: number,
  query: string,
  terms: readonly string[],
  tagScope: 'confirmed-only' | 'includes-pending',scopes?:readonly AssetSearchField[]
): RankedMatch<T> | null {
  const fields = createLexicalFields(asset, tagScope,scopes)
  const termEvidence = terms.map((term) => (
    fields
      .filter((field) => field.normalized.includes(term))
      .map((field) => rankEvidence(field, term, query))
      .sort((left, right) => right.rank - left.rank)
  ))

  if (termEvidence.some((items) => items.length === 0)) return null

  const allEvidence = [
    ...termEvidence.flat(),
    ...fields
      .filter((field) => field.normalized.includes(query))
      .map((field) => rankEvidence(field, query, query))
  ].sort((left, right) => right.rank - left.rank)

  // Keep exact identity evidence within the bounded explanation without changing rank.
  const exactIdentity=(e:AssetDiscoveryEvidence)=>e.match==='exact'&&['title','filename','tag'].includes(e.kind)
  const evidence=deduplicateEvidence(allEvidence)
    .sort((a,b)=>Number(exactIdentity(b))-Number(exactIdentity(a))).slice(0,3)
  const coverageRank = termEvidence.reduce((sum, items) => sum + items[0].rank, 0)
  const phraseRank = fields.reduce((best, field) => {
    const normalized = field.normalized
    if (!normalized.includes(query)) return best
    return Math.max(best, rankEvidence(field, query, query).rank)
  }, 0)

  return {
    match: {
      asset,
      explanation: {
        lane: 'lexical',
        evidence
      }
    },
    rank: coverageRank + phraseRank,
    sourceOrder
  }
}

function createLexicalFields(
  asset: AssetDiscoveryAssetLike,
  tagScope: 'confirmed-only' | 'includes-pending',scopes?:readonly AssetSearchField[]
): PreparedField[] {
  const fields: LexicalField[] = [
    { scope:'name',kind: 'title', label: '标题', value: asset.title || '', priority: 500 },
    { scope:'name',kind: 'filename', label: '文件名', value: asset.fileName || '', priority: 450 },
    {
      kind: 'description',
      scope:'description',label: asset.aiCaptionIsUserEdited?'人工描述':asset.aiCaptionSource?'AI 画面描述':'描述',
      value: asset.aiCaption || '',
      priority: 250
    },
    { scope:'ocr',kind: 'ocr', label: 'OCR', value: asset.aiOcrText || '', priority: 200 },
    { scope:'prompt',kind: 'prompt', label: '反推提示词', value: asset.aiPrompt || asset.visualAi?.prompt || '', priority: 180 }
  ]

  for (const tag of asset.tags ?? []) {
    fields.push({
      kind: 'tag',
      scope:'tags',
      label: '标签',
      value: tag,
      priority: 400
    })
  }

  if (tagScope === 'includes-pending') for (const tag of currentTagSuggestions(asset)?.pendingTags ?? []) fields.push({scope:'ai-tags',kind:'ai-tag',label:'AI 建议标签',value:tag,priority:320})
  if (!asset.aiCaptionIsUserEdited&&(!asset.aiCaption||!asset.aiCaptionSource)&&asset.visualAi?.caption&&asset.visualAi.caption!==asset.aiCaption) fields.push({scope:'description',kind:'description',label:'AI 画面描述',value:asset.visualAi.caption,priority:240})
  for (const alias of asset.tagAliases ?? []) fields.push({ scope:'tags',kind: 'tag', label: '标签别名', value: alias, priority: 390 })
  const selected = []
  for (const field of fields) {
    if (!field.value || (scopes && !scopes.includes(field.scope))) continue
    const normalized = normalizeText(field.value)
    if (normalized) selected.push(Object.assign(field,{normalized}))
  }
  return selected
}

/** Shared semantic field policy for Host indexing and renderer explanations. */
export function assetDiscoverySearchText(asset: AssetDiscoveryAssetLike, scope: 'confirmed-only' | 'includes-pending'): string {
  return createLexicalFields(asset, scope).map(field => field.normalized).join('\n')
}

/** What an asset says about itself, for finding it by meaning. Unconfirmed AI tags stay out: they must not steer a search limited to confirmed ones. */
export function assetMeaningText(asset: AssetDiscoveryAssetLike): string {
  const caption = asset.aiCaption || asset.visualAi?.caption
  return [asset.title || asset.fileName, (asset.tags ?? []).join('、'), caption?.slice(0, 600), asset.aiOcrText?.slice(0, 300)]
    .map(part => part?.trim()).filter(Boolean).join('\n')
}
type SearchConditions = Omit<AssetDiscoveryRequest<AssetDiscoveryAssetLike>, 'assets'>

function inScope(asset:AssetDiscoveryAssetLike, request:SearchConditions):boolean {
  return (!request.untagged || !asset.tags?.length) &&
    (!request.mediaType || assetMediaType(asset.fileType) === request.mediaType) &&
    (!request.aiFolderId || assetInAiFolder(asset,request.aiFolderId)) &&
    (!request.sourceSiteId || asset.sourceSiteId === request.sourceSiteId) &&
    (!request.tagQueries?.length || matchesTagQueries(asset,request.tagQueries,request.tagScope??'confirmed-only'))
}

function tagEvidence(asset:AssetDiscoveryAssetLike,request:SearchConditions):AssetDiscoveryEvidence[] {
  if (request.tagScope!=='includes-pending'||!request.tagQueries?.length) return []
  const expected=new Set(request.tagQueries.map(normalizeText).filter(q=>q.startsWith('tag:')).map(q=>q.slice(4).trim()))
  const confirmed=new Set([...(asset.tags??[]),...(asset.tagAliases??[])].map(normalizeText))
  return (currentTagSuggestions(asset)?.pendingTags??[])
    .filter(tag=>expected.has(normalizeText(tag))&&!confirmed.has(normalizeText(tag)))
    .map(tag=>({kind:'ai-tag',match:'exact',label:'AI 建议标签：'+createBoundedExcerpt(tag,tag)}))
}

type RankOmission = 'phrase' | 'field' | 'boundary'

function fieldRank(priority:number,normalized:string,term:string,omit?:RankOmission) {
  if(omit==='field')priority=0
  if(omit==='boundary')return priority*100+10
  return priority*100+(normalized===term?30:normalized.startsWith(term)?20:10)
}

/** Compute membership and sorting without allocating display excerpts for every candidate. */
export function createDiscoveryScorer(request:SearchConditions,omit?:RankOmission) {
  const query=normalizeText(request.query),terms=tokenizeQuery(query)
  return (asset:AssetDiscoveryAssetLike):number|null=>{
    if(!inScope(asset,request))return null
    if(!query)return 0
    if(!terms.length)return null
    const fields=createLexicalFields(asset,request.tagScope??'confirmed-only',request.fields)
    const bestRank=(term:string)=>{
      let best=0
      for(const field of fields)if(field.normalized.includes(term))best=Math.max(best,fieldRank(field.priority,field.normalized,term,omit))
      return best
    }
    let score=0
    for(const term of terms){
      const rank=bestRank(term)
      if(!rank)return null
      score+=rank
    }
    return omit==='phrase'?score:score+bestRank(query)
  }
}

/** Refresh metadata in a frozen result without inventing a new vector rank or
 * colour measurement. Callers must first verify the same content/view and
 * current Library/folder authority; all textual hard conditions are current. */
export function refreshAssetDiscoveryMatch<T extends AssetDiscoveryAssetLike>(previous:AssetDiscoveryMatch<T>,asset:T,
 request:Omit<AssetDiscoveryRequest<T>,'assets'>):AssetDiscoveryMatch<T>|null{
 if(!projectAssetDiscovery({...request,assets:[asset],query:''}).matches.length)return null
 const lexical=projectAssetDiscovery({...request,assets:[asset],
   query:previous.explanation?.lane==='semantic'?'':request.query}).matches[0]
 const retained=previous.explanation?.evidence.filter(e=>['color','semantic','image-example'].includes(e.kind))??[]
 const vector=retained.some(e=>e.match==='vector')
 if(!vector&&!lexical)return null
 if(!retained.length)return{asset,explanation:lexical?.explanation??null}
 return{asset,explanation:{...previous.explanation!,lane:vector?(previous.explanation?.lane==='hybrid'&&lexical?.explanation?'hybrid':'semantic'):'lexical',
   evidence:[...(lexical?.explanation?.evidence??[]),...retained]}}
}

function rankEvidence(field: PreparedField, matchedTerm: string, fullQuery: string): RankedEvidence {
  const normalized = field.normalized
  const match: AssetDiscoveryEvidenceMatch = normalized === fullQuery
    ? 'exact'
    : normalized.includes(fullQuery)
      ? 'phrase'
      : 'term'

  return {
    evidence: {
      kind: field.kind,
      match,
      label: `${field.label}：${createBoundedExcerpt(field.value, matchedTerm)}`
    },
    rank: fieldRank(field.priority,normalized,matchedTerm)
  }
}

function createBoundedExcerpt(value: string, matchedTerm: string): string {
  const text = value.trim().replace(/\s+/gu, ' ')
  if (text.length <= MAX_EVIDENCE_PREVIEW_LENGTH) return text

  const normalizedText = normalizeText(text)
  const normalizedTerm = normalizeText(matchedTerm)
  const matchStart = normalizedText.indexOf(normalizedTerm)
  if (matchStart < 0) {
    return `${text.slice(0, MAX_EVIDENCE_PREVIEW_LENGTH - 1)}…`
  }

  const contextLength = Math.max(
    8,
    Math.floor((MAX_EVIDENCE_PREVIEW_LENGTH - normalizedTerm.length - 2) / 2)
  )
  const sliceStart = Math.max(0, matchStart - contextLength)
  const sliceEnd = Math.min(text.length, matchStart + normalizedTerm.length + contextLength)
  const prefix = sliceStart > 0 ? '…' : ''
  const suffix = sliceEnd < text.length ? '…' : ''
  const excerpt = `${prefix}${text.slice(sliceStart, sliceEnd)}${suffix}`

  return excerpt.length <= MAX_EVIDENCE_PREVIEW_LENGTH
    ? excerpt
    : `${excerpt.slice(0, MAX_EVIDENCE_PREVIEW_LENGTH - 1)}…`
}

function deduplicateEvidence(items: readonly RankedEvidence[]): AssetDiscoveryEvidence[] {
  const seen = new Set<string>()
  const evidence: AssetDiscoveryEvidence[] = []

  for (const item of items) {
    const key = `${item.evidence.kind}:${item.evidence.label}`
    if (seen.has(key)) continue
    seen.add(key)
    evidence.push(item.evidence)
  }

  return evidence
}

function normalizeText(value?: string | null): string {
  return typeof value === 'string'
    ? value.normalize('NFKC').trim().replace(/\s+/gu, ' ').toLowerCase()
    : ''
}

function tokenizeQuery(query: string): string[] {
  return Array.from(new Set(
    query
      .split(/[\s,，。！？!?；;：:、]+/u)
      .map((term) => term.trim())
      .filter(Boolean)
  ))
}
