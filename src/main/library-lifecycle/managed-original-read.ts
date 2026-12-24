import { verifyVectorBytes } from '../image-tools/vector-document'
import { renderSystemPreview } from '../capture-intake/sharp-system-preview.adapter'
import { createHash } from 'node:crypto'
import type Database from 'better-sqlite3'
import { ActiveLibraryHostError } from '../../shared/contracts/active-library.contract'
import { readVerifiedOwnedFile } from '../platform/verified-owned-file'

import { MAX_IMAGE_TOOL_BYTES as MAX_IMAGE_SOURCE_BYTES } from '../../shared/contracts/image-tools.contract'

type Binding = { root: string; managed: string; database: Database.Database }
type OriginalRow = { format:string; reference: string; sourceGeneration: string; sourceBytes: number; revision: string; preview: string }

type Source = {
    revision: string;
    preview: string;
    sourceGeneration: string;
    format: string;
};

export function findManagedSource(active: Pick<Binding,'database'>,assetId:string){
    return active.database.prepare(`SELECT l.revision,c.grid_thumbnail_ref AS preview,r.source_generation AS sourceGeneration,r.source_format AS format
    FROM asset_lifecycle l JOIN promotion_links p ON p.design_asset_identity=l.design_asset_identity
    JOIN asset_candidates c ON c.candidate_identity=p.candidate_identity JOIN capture_requests r ON r.capture_request_identity=c.capture_request_identity
    WHERE l.design_asset_identity=? AND l.lifecycle_state='active' AND l.ownership='managed'`).get(assetId) as Source | undefined;
}

const focusTypes = new Map([['png','image/png'],['jpeg','image/jpeg'],['webp','image/webp'],['mp4','video/mp4']])

export async function readFocusOriginal(active: Binding,assetId:string,revision:string,videoLimit:number){
  const source=findManagedSource(active,assetId)
  const type=source?.format==='svg'?'image/png':source&&focusTypes.get(source.format)
  if(!source||!type||source.revision!==revision)throw unavailable()
  const original=await readManagedOriginal(active,assetId,revision,source.preview,
    source.format==='mp4'?videoLimit:MAX_IMAGE_SOURCE_BYTES)
  return {bytes:source.format==='svg'?await renderSystemPreview(original.bytes,'svg'):original.bytes,type}
}

/** The untouched original with the name the owner sees, for handing out a copy. */
export async function readOriginalFile(active: Binding, assetId: string, videoLimit: number) {
  const source = findManagedSource(active, assetId)
  if (!source) throw unavailable()
  const { title } = active.database.prepare('SELECT title FROM assets WHERE id=?').get(assetId) as { title: string }
  const { bytes } = await readManagedOriginal(active, assetId, source.revision, source.preview,
    source.format === 'mp4' ? videoLimit : MAX_IMAGE_SOURCE_BYTES)
  return { bytes, title, format: source.format }
}

/** Main only. Caller holds the exact Active Library lease throughout this read. */
export async function readManagedOriginal(active: Binding, assetId: string, revision: string, preview: string, maximumBytes=MAX_IMAGE_SOURCE_BYTES): Promise<{ bytes: Uint8Array; identity: string }> {
  const inspect = () => active.database.prepare(`
    SELECT c.managed_original_ref AS reference, r.source_generation AS sourceGeneration, r.source_format AS format,
      r.source_bytes AS sourceBytes, l.revision, c.grid_thumbnail_ref AS preview
    FROM asset_lifecycle l JOIN promotion_links p ON p.design_asset_identity=l.design_asset_identity
    JOIN asset_candidates c ON c.candidate_identity=p.candidate_identity
    JOIN capture_requests r ON r.capture_request_identity=c.capture_request_identity
    WHERE l.design_asset_identity=? AND l.lifecycle_state='active' AND l.ownership='managed'
  `).get(assetId) as OriginalRow | undefined
  const row = inspect()
  if (!row || row.revision !== revision || row.preview !== preview ||
    !row.reference?.startsWith('managed-original:') || !/^sha256:[a-f0-9]{64}$/.test(row.sourceGeneration) ||
    !Number.isSafeInteger(row.sourceBytes) || row.sourceBytes <= 0 || row.sourceBytes > maximumBytes) throw unavailable()
  const checked = await readVerifiedOwnedFile({
    root: active.root, role: active.managed, relative: row.reference.slice('managed-original:'.length),
    expectedSize: row.sourceBytes, expectedDigest: row.sourceGeneration.slice('sha256:'.length), maximumBytes
  }).catch(() => { throw unavailable() })
  if (JSON.stringify(inspect()) !== JSON.stringify(row)) throw unavailable()
  if (row.format==='svg') verifyVectorBytes(checked.bytes)
  const {format,...originalEvidence}=row
  const identity = createHash('sha256').update(JSON.stringify([originalEvidence, checked.fileIdentity, checked.directoryIdentities])).digest('hex')
  return { bytes: checked.bytes, identity }
}

function unavailable() { return new ActiveLibraryHostError('library-operation-failed', '受管原件不可用或已变化，请重新检查素材。') }
