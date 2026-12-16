import sharp from 'sharp'
import { createHash } from 'node:crypto'

export const digest = (png: Buffer) => createHash('sha256').update(png).digest('hex')
export const brief = '暗色背景，中间是绿色透明瓶子的护肤广告'
const designs = [
  ['dew.png', '夜色', 'DEW', '护肤', brief, '#082e28', '#53e794'],
  ['mist.png', '微光', 'MIST', '护肤', brief, '#182223', '#8cc6a6'],
  ['dew.png', '微光', 'PEACH', '香氛', '粉色香水瓶', '#ffd7bf', '#ef726b'],
  ['orbit.png', '夜色', 'ORBIT 82', '天文', '星空中的蓝色行星', '#1a1946', '#6895fa'],
  ['sun.png', '微光', 'SOLEIL', '日出', '海面上的金色太阳', '#eed1a2', '#e15f22'],
  ['moon.png', '夜色', 'LUNE', '月亮', '夜空中的白色月亮', '#312323', '#fff0c7'],
]
export async function material(png: Buffer) {
  const {
    dominant: { r, g, b },
  } = await sharp(png).stats()
  const preview = await sharp(png)
    .resize({ width: 320, height: 400, fit: 'inside', withoutEnlargement: true })
    .png()
    .toBuffer()
  return {
    preview: preview.toString('base64'),
    png: png.toString('base64'),
    sha: digest(png),
    color: '#' + Buffer.from([r, g, b]).toString('hex'),
  }
}
export async function corpus() {
  return Promise.all(
    designs.map(async ([name, folder, ocr, tag, description, bg, fg], i) => {
      const shape =
        i < 3
          ? `<ellipse cx="200" cy="411" rx="119" ry="15" opacity=".3"/><rect x="164" y="88" width="72" height="72" rx="9" fill="#bba887"/><rect x="126" y="150" width="148" height="255" rx="38" fill="url(#glass)" stroke="${fg}" stroke-width="3"/><rect x="143" y="184" width="6" height="176" rx="3" fill="white" opacity=".6"/>`
          : `<circle cx="200" cy="236" r="115" fill="${fg}"/><path d="M0 344 Q124 286 220 342T410 314V500H0Z" fill="#000" opacity=".3"/>`
      const xml = `<svg width="400" height="500" xmlns="http://www.w3.org/2000/svg"><defs><linearGradient id="glass"><stop stop-color="${fg}"/><stop offset=".7" stop-color="${fg}" stop-opacity=".18"/><stop offset="1" stop-color="${fg}"/></linearGradient></defs><rect width="400" height="500" fill="${bg}"/>${shape}<g fill="white" text-anchor="middle" font-family="Helvetica"><text x="200" y="54" letter-spacing="5" font-size="15">STUDIO / 0${i + 1}</text><text x="200" y="271" font-size="32" letter-spacing="4">${ocr}</text><text x="200" y="464" font-size="13" letter-spacing="5">FORM  &amp;  LIGHT</text></g></svg>`
      const png = await sharp(Buffer.from(xml)).png().toBuffer()
      return {
        id: String(i),
        name,
        folder,
        ocr,
        tag,
        description,
        version: 1,
        prompt: '',
        note: '保留笔记',
        suggestion: '未确认灵感',
        ...(await material(png)),
      }
    }),
  )
}
export type Asset = Awaited<ReturnType<typeof corpus>>[number] & {
  source?: string
  revision?: string
  origins?: import('./sdk.ts').Origins
}
