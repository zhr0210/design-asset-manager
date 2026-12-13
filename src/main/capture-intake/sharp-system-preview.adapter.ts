import {verifyVectorBytes} from '../image-tools/vector-document'
import { createHash } from 'node:crypto'
import { readVerifiedOwnedFile } from '../platform/verified-owned-file'
import fs from 'node:fs/promises'
import path from 'node:path'
import sharp from 'sharp'

// Release preview file handles so Windows can replace or remove owned files.
if (process.platform === 'win32') sharp.cache({ files: 0 })

import { assertInsideManagedRoot, ensureDirectoryInsideExistingManagedRoot } from '../platform/filesystem-guard'
import { isInsideDirectory } from '../platform/path-normalizer'
import type {
  CaptureIdentityKind,
  GenerateSystemPreviewInput,
  SystemPreviewOutcome,
  SupportedCaptureFormat
} from './capture-intake.types'

export interface SharpSystemPreviewDependencies {
  approvedTrace?:{bytes:Uint8Array;previewDigest:string}
  videoRuntime?:import('../work-mode/windows-video-runtime').WorkVideoRuntime
  /** Recovery-owned deterministic identity only; ordinary creation remains EXCL. */
  reuseVerifiedExisting?: boolean
  readSource?(input: GenerateSystemPreviewInput): Promise<Uint8Array>
  createIdentity(kind: CaptureIdentityKind): string
}

/**
 * Main-only required-preview Adapter. It accepts a path only from the trusted
 * Capture Gateway and publishes a new, format-matching derivative with EXCL.
 */
export function createSharpSystemPreviewAdapter(
  dependencies: SharpSystemPreviewDependencies
): (input: GenerateSystemPreviewInput) => Promise<SystemPreviewOutcome> {
  return async (input) => {
    try {
      const trace=dependencies.approvedTrace?.bytes
      if (trace && 'sha256:'+createHash('sha256').update(trace).digest('hex')!==input.sourceGeneration) return {kind:'failed'}
      const source = trace ?? (dependencies.readSource ? await dependencies.readSource(input) : input.managedOriginalPath)
      const info = trace ? {format:'svg' as const,dimensions:verifyVectorBytes(trace)} : await inspectSource(source)
      if (!info) return { kind: 'failed' }
      const { format } = info
      const previewGenerationIdentity = dependencies.createIdentity('capture-attempt')
      const fileName = safePreviewFileName(previewGenerationIdentity, format)
      const previewPath = path.join(input.activeLibrary.requiredPreviewsDirectory, fileName)
      assertPreviewPath(input, previewPath)

      await ensureDirectoryInsideExistingManagedRoot(
        input.activeLibrary.libraryRootDirectory,
        input.activeLibrary.requiredPreviewsDirectory
      )
      const frame = format === 'mp4'
        ? await dependencies.videoRuntime!.frame(input.managedOriginalPath,0,input.activeLibrary.intakeStagingDirectory)
        : undefined
      const dimensions = frame ? {width:frame.metadata.width,height:frame.metadata.height} : info.dimensions
      const output = frame ? await renderSystemPreview(frame.png,'png') : await renderSystemPreview(source,format)
      if (trace && createHash('sha256').update(output).digest('hex')!==dependencies.approvedTrace?.previewDigest) return {kind:'failed'}
      try { await fs.writeFile(previewPath, output, { flag: 'wx' }) }
      catch (error) {
        if (!dependencies.reuseVerifiedExisting || (error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
        await readVerifiedOwnedFile({ root: input.activeLibrary.libraryRootDirectory, role: input.activeLibrary.requiredPreviewsDirectory, relative: fileName, expectedSize: output.length, expectedDigest: createHash('sha256').update(output).digest('hex'), maximumBytes: 32 * 1024 * 1024 })
      }
      return {
        kind: 'ready',
        previewGenerationIdentity,
        gridThumbnailRef: `preview:${previewGenerationIdentity}`,
        gridThumbnailPath: previewPath,
        evidence: {
          sourceGeneration: input.sourceGeneration,
          dimensions,
          format
        }
      }
    } catch {
      return { kind: 'failed' }
    }
  }
}

/** Stable filesystem name for a persisted preview identity (OS-safe). */
export function safePreviewFileName(
  previewGenerationIdentity: string,
  format: SupportedCaptureFormat
): string {
  const extension = format === 'jpeg' ? 'jpg' : format==='mp4'||format==='svg'?'png':format
  const stem = previewGenerationIdentity.replace(/[^A-Za-z0-9._-]/gu, '-')
  return `${stem}.${extension}`
}

async function inspectSource(filePath: string | Uint8Array) {
  let header:Uint8Array
  if(typeof filePath==='string'){const handle=await fs.open(filePath,'r');try{header=Buffer.alloc(16);await handle.read(header,0,16,0)}finally{await handle.close()}}else header=filePath.subarray(0,16)
  if(Buffer.from(header.subarray(4,8)).toString('ascii')==='ftyp')return {format:'mp4' as const}
  const {format,width,height,orientation} = await sharp(filePath, { failOn: 'error' }).metadata()
  if (!width || !height || (format !== 'jpeg' && format !== 'png' && format !== 'webp')) return null
  const swap = orientation !== undefined && orientation >= 5 && orientation <= 8
  return {format,dimensions:swap ? {width:height,height:width} : {width,height}} as const
}

export async function renderSystemPreview(
  sourcePath: string | Uint8Array,
  format: SupportedCaptureFormat
): Promise<Buffer> {
  if (format==='svg') {
    if (typeof sourcePath==='string') throw Error('VECTOR_BYTES_REQUIRED')
    verifyVectorBytes(sourcePath)
  }
  const pipeline = sharp(sourcePath, { failOn: 'error' })
    .rotate()
    .resize({ width: 1600, height: 1600, fit: 'inside', withoutEnlargement: true })
  if (format === 'jpeg') return pipeline.jpeg({ quality: 88, mozjpeg: true }).toBuffer()
  if (format === 'webp') return pipeline.webp({ quality: 88 }).toBuffer()
  return pipeline.png({ compressionLevel: 9 }).toBuffer()
}

function assertPreviewPath(
  input: GenerateSystemPreviewInput,
  previewPath: string
): void {
  const root = path.resolve(input.activeLibrary.libraryRootDirectory)
  const previews = path.resolve(input.activeLibrary.requiredPreviewsDirectory)
  const original = path.resolve(input.managedOriginalPath)
  const preview = path.resolve(previewPath)
  if (preview === original || !isInsideDirectory(root, previews) ||
    !isInsideDirectory(previews, preview) || !isInsideDirectory(root, original)) {
    throw new Error('Preview path escaped its owned storage role.')
  }
  assertInsideManagedRoot(root, preview)
}
