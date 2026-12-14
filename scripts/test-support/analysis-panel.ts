import { createHash } from 'node:crypto'
import sharp from 'sharp'
import type { LabelledItem } from './analysis-score'

export type PanelItem = LabelledItem & {
  image: Buffer
  inputSha256: string
  complete: boolean
  preprocessing: string
}
type Example = {
  series: string
  stratum: LabelledItem['stratum']
  text: string
  size?: number
  contrast?: string
  height?: number
}
const examples: Example[] = [
  { series: 'edition', stratum: ['english'], text: 'TIDAL\nJUNE' },
  { series: 'edition', stratum: ['english'], text: 'TIDAL\nJULY' },
  { series: 'market', stratum: ['mixed'], text: '集市\nPIER 09' },
  { series: 'moon', stratum: ['chinese'], text: '明月\n中秋' },
  { series: 'blank', stratum: ['blank'], text: '' },
  {
    series: 'flyer',
    stratum: ['chinese', 'long', 'small'],
    text: '展览\n开放时间 09:00–18:00\n周一闭馆',
    height: 4096,
    size: 15,
  },
  { series: 'fine', stratum: ['english', 'small'], text: 'MUSEUM\n12 Apr. 2024', size: 11 },
  { series: 'fine', stratum: ['english', 'small'], text: 'MUSEUM\n12 Apr. 2024', size: 11, contrast: '#b2a79f' },
  { series: 'side', stratum: ['rotated', 'mixed'], text: '东\nGATE A' },
  { series: 'overlay', stratum: ['transparent', 'mixed'], text: '蓝\nBLUE' },
  { series: 'overlay', stratum: ['transparent', 'blank'], text: '' },
]
export const sha = (bytes: Uint8Array | string) => createHash('sha256').update(bytes).digest('hex')

export async function analysisPanel(maxEdge: 1024 | 4096 = 1024) {
  const items: PanelItem[] = []
  for (const [i, { series, stratum, text, size = 36, contrast = '#193755', height = 640 }] of examples.entries()) {
    const labels = text ? text.split('\n') : []
    const ink = labels
      .map(
        (line, j) =>
          '<text x="32" y="' +
          (78 + (j * (height - 120)) / (labels.length - 1)) +
          '" font-size="' +
          (j ? size : 55) +
          '">' +
          line +
          '</text>',
      )
      .join('')
    const background = stratum.includes('transparent') ? '' : '<rect width="100%" height="100%" fill="#f6efe5"/>'
    const svg =
      '<svg xmlns="http://www.w3.org/2000/svg" width="440" height="' +
      height +
      '">' +
      background +
      '<circle cx="220" cy="246" r="118" fill="#9f4325"/><path d="M0 340 Q 250 180 440 305 V490 H0Z" fill="#205567"/>' +
      '<g font-family="sans-serif" fill="' +
      contrast +
      '">' +
      ink +
      '</g></svg>'
    const data = await sharp(Buffer.from(svg))
      .rotate(stratum.includes('rotated') ? 90 : 0)
      .png()
      .toBuffer()
    const image = await sharp(data)
      .flatten({ background: '#ffffff' })
      .toColourspace('srgb')
      .resize(maxEdge, maxEdge, { fit: 'inside', withoutEnlargement: true })
      .png()
      .toBuffer()
    items.push({
      id: 's' + (i + 1),
      series,
      stratum,
      partition: 'development',
      truth: { tags: ['圆形', '波浪'], text },
      sourceSha256: sha(data),
      inputSha256: sha(image),
      image,
      complete: height <= maxEdge,
      preprocessing: 'rgb-white-png-fit-' + maxEdge,
    })
  }
  return items
}
