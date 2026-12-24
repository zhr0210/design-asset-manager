import type { ActiveLibraryAssetProjection } from './active-library.contract'
import type { AssetDiscoveryExplanation } from '../workflows/asset-discovery.workflow'
import {isAiFolderId} from '../workflows/ai-folders.workflow'
export interface AssetColorFilter {hex:string;minimumPercentage:number;tolerance:number}
export interface AssetColorCoverage {measured:number;unavailable:number;total:number;recipe:string}
export const ASSET_SEARCH_FIELDS=['name','tags','ai-tags','description','ocr','prompt'] as const
export type AssetSearchField=typeof ASSET_SEARCH_FIELDS[number]
export const ASSET_MEDIA_TYPES = ['image', 'video', 'text', 'font', 'document'] as const
export type AssetMediaType = typeof ASSET_MEDIA_TYPES[number]
export interface AssetSearchScope {
  folderId?: string
  aiFolderId?: string
  untagged?: boolean
  unclassified?: boolean
  mediaType?: AssetMediaType
}
export interface AssetSearchRequest extends AssetSearchScope {
  smartFilter?: {id:string;revision:number}
  sort?: 'relevance' | 'oldest' | 'newest'
  libraryIdentity: string; generation: string; query: string; tagScope: 'confirmed-only' | 'includes-pending';
  sourceSiteId?: string; tagQueries?: readonly string[]; color?:AssetColorFilter;fields?:readonly AssetSearchField[]; limit: number; cursor?: string;
  /** First-page row refreshes have no future reader and must not lease paging state. */
  retainSnapshot?: boolean;
}
export interface AssetSearchIndexStatus {
  state: 'ready' | 'building' | 'recovering' | 'unavailable'; indexGeneration: string;
  indexed: number; pending: number; total: number; watermark: number; error: string | null;
}
export interface AssetSearchPage {
  matches: Array<{ asset: ActiveLibraryAssetProjection; explanation: AssetDiscoveryExplanation | null }>;
  total: number; nextCursor: string | null; index: AssetSearchIndexStatus;
  colors?:AssetColorCoverage;
}
export function validateAssetSearchRequest(value: unknown): AssetSearchRequest {
  const v = value as AssetSearchRequest
  const id = (s: unknown) => typeof s === 'string' && /^[A-Za-z0-9][A-Za-z0-9._:~-]{0,255}$/.test(s)
  if (!v || typeof v !== 'object' || Array.isArray(v) || Object.keys(v).some(k =>
    !['libraryIdentity','generation','query','tagScope','sourceSiteId','folderId','aiFolderId','untagged','unclassified','mediaType','sort','tagQueries','color','fields','limit','cursor','retainSnapshot','smartFilter'].includes(k)) ||
    !id(v.libraryIdentity) || !id(v.generation) || typeof v.query !== 'string' || v.query.length > 1024 ||
    !['confirmed-only','includes-pending'].includes(v.tagScope) || !Number.isInteger(v.limit) || v.limit < 1 || v.limit > 100 ||
    v.sourceSiteId !== undefined && (!id(v.sourceSiteId)) || v.folderId!==undefined&&!id(v.folderId) || v.aiFolderId!==undefined&&!isAiFolderId(v.aiFolderId) || v.cursor !== undefined && (!id(v.cursor)) ||
    v.untagged !== undefined && typeof v.untagged !== 'boolean' ||
    v.unclassified !== undefined && typeof v.unclassified !== 'boolean' ||
    v.mediaType !== undefined && !ASSET_MEDIA_TYPES.includes(v.mediaType) ||
    v.sort !== undefined && !['relevance','oldest','newest'].includes(v.sort) ||
    v.smartFilter !== undefined && (!v.smartFilter||typeof v.smartFilter!=='object'||Object.keys(v.smartFilter).sort().join(',')!=='id,revision'||
      !id(v.smartFilter.id)||!Number.isSafeInteger(v.smartFilter.revision)||v.smartFilter.revision<1) ||
    v.retainSnapshot !== undefined && (typeof v.retainSnapshot !== 'boolean' || v.retainSnapshot === false && v.cursor !== undefined) ||
    v.tagQueries !== undefined && (!Array.isArray(v.tagQueries) || v.tagQueries.length > 30 ||
      v.tagQueries.some(q => typeof q !== 'string' || q.length > 256))) throw Error('ASSET_SEARCH_INPUT_INVALID')
  if(v.color!==undefined){const c=v.color
    if(!c||typeof c!=='object'||Array.isArray(c)||Object.keys(c).sort().join(',')!=='hex,minimumPercentage,tolerance'||
      typeof c.hex!=='string'||!/^#[A-Fa-f0-9]{6}$/.test(c.hex)||!Number.isFinite(c.minimumPercentage)||c.minimumPercentage<1||c.minimumPercentage>100||
      !Number.isFinite(c.tolerance)||c.tolerance<0||c.tolerance>100)throw Error('ASSET_SEARCH_INPUT_INVALID')
  }
  if(v.fields!==undefined&&(!Array.isArray(v.fields)||v.fields.length<1||v.fields.length>ASSET_SEARCH_FIELDS.length||
    new Set(v.fields).size!==v.fields.length||v.fields.some(field=>!ASSET_SEARCH_FIELDS.includes(field))))throw Error('ASSET_SEARCH_INPUT_INVALID')
  return v
}
