import sharp from 'sharp'
import type { ExportFormat } from '../../shared/contracts/asset-export.contract'

const PIXELS = 100_000_000
const VECTOR_EDGE = 2048

/** Produces an upright copy without camera or location metadata; colour profiles are kept. */
export async function convertPicture(bytes: Uint8Array, source: string, format: Exclude<ExportFormat, 'original'>, maxEdge?: number) {
  let input = sharp(bytes, { limitInputPixels: PIXELS, failOn: 'error' })
  const { width = 0, height = 0, pages = 1 } = await input.metadata()
  if (!width || !height) throw Error('无法读取图片尺寸。')
  if (pages > 1) throw Error('动画图片只能导出原件。')
  if (source === 'svg') {
    const target = maxEdge ?? Math.max(VECTOR_EDGE, width, height)
    input = sharp(bytes, { limitInputPixels: PIXELS, density: Math.min(9600, Math.max(1, 72 * target / Math.max(width, height))) })
  }
  let picture = input.rotate().keepIccProfile()
  const edge = maxEdge ?? (source === 'svg' ? VECTOR_EDGE : undefined)
  if (edge) picture = picture.resize(edge, edge, { fit: 'inside', withoutEnlargement: true })
  if (format === 'jpeg') picture = picture.flatten({ background: '#ffffff' }).jpeg({ quality: 92, chromaSubsampling: '4:4:4' })
  else if (format === 'webp') picture = picture.webp({ quality: 92 })
  else picture = picture.png()
  const { data, info } = await picture.toBuffer({ resolveWithObject: true })
  return { bytes: data as Uint8Array, width: info.width, height: info.height }
}
