import { measurePalette } from './palette.ts'
import sharp from 'sharp'
import { createHash } from 'node:crypto'

export const digest = (png: Buffer) => createHash('sha256').update(png).digest('hex')
export const brief = '暗色背景，中间是绿色透明瓶子的护肤广告'
const designs = [
  ['dew.png', '夜色', 'DEW', '护肤', brief],
  ['mist.png', '微光', 'MIST', '护肤', brief],
  ['dew.png', '微光', 'PEACH', '香氛', '粉色香水瓶'],
  ['orbit.png', '夜色', 'ORBIT 82', '天文', '星空中的蓝色行星'],
  ['sun.png', '微光', 'SOLEIL', '日出', '海面上的金色太阳'],
  ['moon.png', '夜色', 'LUNE', '月亮', '夜空中的白色月亮'],
]
export async function material(png: Buffer) {
  const {
    dominant: { r, g, b },
  } = await sharp(png).stats()
  const preview = await sharp(png)
    .resize({ width: 320, height: 400, fit: 'inside', withoutEnlargement: true })
    .png({ compressionLevel: 9, palette: true, quality: 92 })
    .toBuffer()
  return {
    preview: preview.toString('base64'),
    png: png.toString('base64'),
    sha: digest(png),
    palette: await measurePalette(png),
    color: '#' + Buffer.from([r, g, b]).toString('hex'),
  }
}
const repeat = (n: number, draw: (i: number) => string) =>
  Array.from({ length: n }, (_, i) => draw(i)).join('')
function poster(id: number) {
  let seed = 73 + id
  const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647
  const gradient = (name: string, colors: string[], direction = '') =>
    `<linearGradient id="${name}" ${direction}>${colors.map((c, i) => `<stop offset="${i / (colors.length - 1)}" stop-color="${c}"/>`).join('')}</linearGradient>`
  const vertical = 'x2="0" y2="1"'
  const label = (
    text: string,
    y: number,
    size: number,
    spacing = 2,
    x = 200,
    face = 'Helvetica',
    anchor = 'middle',
  ) =>
    `<text x="${x}" y="${y}" font-size="${size}" font-family="${face}" text-anchor="${anchor}" letter-spacing="${spacing}">${text}</text>`
  const dots = (n: number, w: number, h: number, r: number) =>
    repeat(
      n,
      () =>
        `<circle cx="${rand() * w}" cy="${rand() * h}" r="${rand() * r + 0.2}" opacity="${rand() * 0.7 + 0.1}"/>`,
    )
  const frame = (
    ink: string,
    defs: string,
    body: string,
  ) => `<svg xmlns="http://www.w3.org/2000/svg" width="400" height="500" fill="${ink}"><defs>
    <filter id="blur" x="-100%" y="-100%" width="300%" height="300%"><feGaussianBlur stdDeviation="9"/></filter>
    <radialGradient id="halo"><stop stop-color="${ink}" stop-opacity=".65"/><stop offset="1" stop-color="${ink}" stop-opacity="0"/></radialGradient>
    ${defs}</defs><rect width="400" height="500" fill="url(#bg)"/>${body}</svg>`
  const foil = gradient('foil', ['#605947', '#faf6d6', '#ab9676', '#665948', '#ebe2bf', '#fffce5', '#827052'])
  if (id === 0)
    return frame(
      '#f6f5dd',
      gradient('bg', ['#032420', '#0c4c38', '#41834e', '#042920'], 'x2=".52" y2="1"') +
        foil +
        gradient('green', [
          '#011f17',
          '#94d894',
          '#0a7642',
          '#074a27',
          '#488d35',
          '#90bf54',
          '#004124',
          '#022c20',
        ]) +
        `<radialGradient id="drop" cx=".3" cy=".25"><stop stop-color="white"/><stop offset=".3" stop-color="#fff" stop-opacity="0"/><stop offset="1" stop-color="#001f12" stop-opacity=".7"/></radialGradient>`,
      `<g fill="url(#halo)" opacity=".48"><circle cx="70" cy="224" r="160"/><circle cx="356" cy="150" r="65"/><circle cx="370" cy="403" r="190"/></g>
    ${label('D E W', 91, 76, 2, 200, 'Baskerville')}${label('BOTANICAL SERUM', 115, 10, 4)}
    <ellipse cx="160" cy="425" rx="145" ry="12" fill="#001911" filter="url(#blur)"/>
    <rect x="182" y="139" width="36" height="71" rx="18" fill="url(#green)"/>
    <rect x="161" y="191" width="78" height="51" rx="6" fill="url(#foil)"/>
    <path d="M163 238H237V248Q269 253 269 282V403Q269 427 247 427H153Q131 427 131 403V282Q131 253 163 248Z" fill="url(#green)" stroke="#bbd798"/>
    <path d="M135 283Q200 294 265 283V402Q265 420 244 420H156Q135 420 135 402Z" fill="#023d26" opacity=".45"/>
    <path d="M135 283Q200 294 265 283M143 406Q200 419 257 406M146 279V395M154 265L175 254" stroke="#d7ffbe" fill="none" stroke-width="3" opacity=".65"/>
    ${repeat(65, () => `<circle cx="${141 + rand() * 119}" cy="${268 + rand() * 136}" r="${0.7 + rand() * 2.6}" fill="url(#drop)"/>`)}
    ${label('DEW', 342, 32, 2, 200, 'Baskerville')}${label('Nº 01   /   30 ML', 370, 8, 1)}${label('FORM  &amp;  LIGHT', 471, 10, 4)}`,
    )
  if (id === 1)
    return frame(
      '#f0fff5',
      gradient('bg', ['#102622', '#375950', '#8cada0', '#caddcc'], 'x2=".35" y2="1"') +
        gradient('frost', ['#46736c', '#d8f2df', '#97c9b8', '#629d91', '#518374', '#265347', '#a2c6af']) +
        gradient('cap', ['#42645e', '#eefdf3', '#aec9c3', '#688e89']),
      `<ellipse cx="330" cy="222" rx="220" ry="249" fill="url(#halo)"/>
    <g transform="translate(5 188) rotate(-18)" opacity=".56">${dots(920, 290, 135, 1.2)}</g>
    ${label('MIST', 104, 90, 5, 26, 'Helvetica', 'start')}${label('HYDRA TONER', 133, 12, 3, 32, 'Helvetica', 'start')}
    <ellipse cx="225" cy="443" rx="130" ry="10" filter="url(#blur)" fill="#27483d"/>
    <g transform="rotate(11 221 300)">
    <rect x="202" y="140" width="49" height="37" rx="6" fill="url(#cap)"/><circle cx="213" cy="155" r="4" fill="#203931"/>
    <rect x="188" y="177" width="77" height="37" rx="3" fill="url(#cap)"/>
    <rect x="165" y="212" width="123" height="230" rx="26" fill="url(#frost)" stroke="#dcffea"/>
    <rect x="175" y="227" width="100" height="195" rx="22" fill="#c4e4bc" opacity=".23" filter="url(#blur)"/>
    <path d="M173 239V418M281 240V409M184 430H271" fill="none" stroke="#effff9" opacity=".8" stroke-width="2"/>
    <g fill="#123d34">${label('MIST', 313, 30, 3, 227)}${label('02  —  HYDRA', 335, 8, 1, 227)}${label('100 ML', 400, 9, 1, 227)}</g></g>
    <g fill="#15362f">${label('FORM &amp; LIGHT', 474, 9, 2, 28, 'Helvetica', 'start')}</g>`,
    )
  if (id === 2)
    return frame(
      '#47261d',
      gradient('bg', ['#ffebcf', '#ffb88d', '#ef906d'], 'x2=".8" y2="1"') +
        foil +
        gradient('amber', ['#ad4532', '#fff6cb', '#ffb580', '#ffdfae', '#e5704d', '#8f2d24', '#fff5cd']),
      `<path d="M0 142L400 363V473L0 275Z" fill="#fff1cd" opacity=".6" filter="url(#blur)"/>
    ${label('PEACH', 108, 83, -1, 200, 'Baskerville')}${label('EAU DE PARFUM', 136, 11, 4)}
    <path d="M69 378L276 381L420 453L190 424Z" fill="#802f26" opacity=".52" filter="url(#blur)"/>
    <g transform="rotate(-9 170 320)">
    <rect x="123" y="183" width="102" height="51" rx="10" fill="#52271d"/>
    <rect x="144" y="234" width="60" height="23" fill="url(#foil)"/>
    <rect x="60" y="255" width="229" height="131" rx="28" fill="url(#amber)" stroke="#fff2d1" stroke-width="4"/>
    <rect x="75" y="267" width="199" height="101" rx="22" fill="#e97446" opacity=".62" stroke="#a1341d" stroke-width="3"/>
    <path d="M78 288H271M86 377H260" stroke="#fff5d5" stroke-width="4"/>
    <rect x="113" y="277" width="124" height="79" fill="#ffe9cd"/>
    ${label('PEACH', 316, 24, 1, 175, 'Baskerville')}${label('PARIS', 335, 8, 2, 175)}</g>
    ${label('N° 03     /     COLLECTION PRIVÉE', 469, 10, 2)}`,
    )
  const stars = `<g fill="white">${dots(680, 400, 500, 0.9)}</g>`
  if (id === 3)
    return frame(
      '#f2f3ff',
      gradient('bg', ['#070d25', '#182974', '#060c27'], vertical) +
        `<radialGradient id="planet" cx=".76" cy=".22" r=".84"><stop stop-color="#b6edff"/><stop offset=".35" stop-color="#4d93fe"/><stop offset=".67" stop-color="#143dc3"/><stop offset=".77" stop-color="#0b1964"/><stop offset="1" stop-color="#050618"/></radialGradient>`,
      stars +
        `${label('ORBIT 82', 44, 17, 3, 24, 'Helvetica', 'start')}${label('82', 197, 199, -12, 11, 'Helvetica', 'start')}
    <circle cx="245" cy="278" r="115" fill="url(#planet)"/>
    <g transform="rotate(-27 243 274)" fill="none" stroke="#bef4ff" stroke-width=".8">${repeat(8, (i) => `<ellipse cx="243" cy="274" rx="${183 + 9 * i}" ry="${32 + i * 7}" opacity="${1 - i * 0.1}"/>`)}</g>
    <circle cx="81" cy="300" r="6" fill="#ff6443"/><path d="M24 437H376" stroke="white"/>
    ${label('PLANETARY SYSTEMS', 467, 10, 2, 24, 'Helvetica', 'start')}${label('04 / 06', 467, 10, 1, 376, 'Helvetica', 'end')}`,
    )
  if (id === 4)
    return frame(
      '#fff4cd',
      gradient('bg', ['#183667', '#8396af', '#ffc076', '#ff7e38'], vertical) +
        gradient('ocean', ['#e6883a', '#2260a3', '#07276c', '#06193d'], vertical),
      `<circle cx="200" cy="266" r="196" fill="url(#halo)"/><circle cx="200" cy="267" r="68" fill="#fff2ad"/>
    <rect y="289" width="400" height="211" fill="url(#ocean)"/>
    ${repeat(860, () => {
      const y = rand() * 210,
        x = rand() * 430 - 15
      return `<path d="M${x} ${290 + y}h${rand() * 37}" stroke="${Math.abs(x - 190) < rand() * (30 + y * 0.4) ? '#ffe17b' : rand() > 0.5 ? '#6c9fd0' : '#071d54'}" stroke-width="${rand() * 2}" opacity="${rand() * 0.9}"/>`
    })}
    ${label('SOLEIL', 102, 65, 4, 200, 'Baskerville')}${label('LE MATIN SUR LA MER', 127, 9, 4)}
    ${label('05     /     ÉTUDES DE LUMIÈRE', 469, 10, 2)}`,
    )
  return frame(
    '#f7efd9',
    gradient('bg', ['#030912', '#18284a', '#070f23'], vertical) +
      `<mask id="phase"><circle cx="200" cy="214" r="123" fill="white"/><circle cx="248" cy="176" r="123" fill="black"/></mask>`,
    stars +
      `<circle cx="176" cy="240" r="184" fill="url(#halo)" opacity=".38"/>
    <g mask="url(#phase)"><rect width="400" height="360"/><g fill="#7e7f83" opacity=".24">${dots(1600, 400, 360, 3)}</g></g>
    ${repeat(7, (i) => `<circle cx="${68 + i * 44}" cy="47" r="9"/><ellipse cx="${68 + i * 44 + (i < 3 ? 1 : -1) * i}" cy="47" rx="${Math.abs(3 - i) * 3}" ry="9" fill="#091224"/>`)}
    ${label('LUNE', 431, 68, 12, 206, 'Baskerville')}${label('PHASES OF THE MOON', 465, 9, 4)}`,
  )
}
export async function corpus() {
  return Promise.all(
    designs.map(async ([name, folder, ocr, tag, description], i) => {
      const xml = poster(i)
      const png = await sharp(Buffer.from(xml))
        .png({ compressionLevel: 9, adaptiveFiltering: true })
        .toBuffer()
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
  tags?: string[]
  pendingTags?: import('./sdk.ts').PendingTag[]
  source?: string
  revision?: string
  origins?: import('./sdk.ts').Origins
}
