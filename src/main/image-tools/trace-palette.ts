import { MAX_TRACE_EDGE } from './vector-document'

export interface PixelImage {
  data: Uint8Array
  width: number
  height: number
}

interface Paint { r: number; g: number; b: number; a: number }
interface Bin extends Paint { count: number; cluster: number; stable: number }

function distance(p: Paint, q: Paint) {
  return (p.r-q.r)**2 + (p.g-q.g)**2 + (p.b-q.b)**2 + 2*(p.a-q.a)**2
}
function bin(): Bin {
  return { r: 0, g: 0, b: 0, a: 0, count: 0, cluster: 0, stable: 0 }
}
function mean(value: Bin) {
  const n = value.count
  value.r /= n
  value.g /= n
  value.b /= n
  value.a /= n
}

function insidePatch(p: Uint8Array,i: number,row: number) {
  const same = (other: number) => Math.abs(p[i+3]-p[other+3]) <= 3 &&
    Math.abs(p[i]-p[other]) <= 12 && Math.abs(p[i+1]-p[other+1]) <= 12 && Math.abs(p[i+2]-p[other+2]) <= 12
  return same(i-4) && same(i+4) && same(i-row) && same(i+row)
}

function choosePaint(part: Paint, centers: Paint[], flat: boolean) {
  let best = -1, error = Infinity
  const hasAlpha = flat && centers.some(c => Math.abs(c.a-part.a) < 4)
  for (let i=0; i<centers.length; i++) {
    const color = centers[i]
    if (hasAlpha && Math.abs(color.a-part.a) >= 4) continue
    const d = distance(part,color)
    if (d < error) { best = i; error = d }
  }
  if (flat && part.a < 128 && centers[best].a >= 128 && !centers.some(c => c.a < 128)) return -1
  return best
}

// Accumulate actual channel means inside a bounded histogram. The histogram key never becomes a fill color.
export function indexedColors({width,height,data}: PixelImage, limit: number, flatArt: boolean) {
  if (![width,height].every(edge => Number.isInteger(edge) && edge >= 1 && edge <= MAX_TRACE_EDGE) ||
      !(data instanceof Uint8Array) || data.length !== width*height*4) throw Error('描摹输入尺寸不正确。')
  const bins: Bin[] = []
  const byKey = new Map<number,number>()
  const indices = new Uint32Array(width*height)
  for (let i=0; i<data.length; i+=4) {
    const alpha = data[i+3]
    if (!alpha) continue
    const red = data[i], green = data[i+1], blue = data[i+2]
    const key = ((red >> 4) << 12) | ((green >> 4) << 8) | ((blue >> 4) << 4) | (alpha >> 4)
    let index = byKey.get(key)
    if (index === undefined) {
      index = bins.length
      byKey.set(key,index)
      bins.push(bin())
    }
    const part = bins[index]
    const x = (i/4)%width
    if (flatArt && x && x+1<width && i>=4*width && i<data.length-4*width && insidePatch(data,i,width*4)) part.stable++
    part.count++
    part.r += red
    part.g += green
    part.b += blue
    part.a += alpha
    indices[i/4] = index + 1
  }
  if (!bins.length) throw Error('图片完全透明，没有可见图形。')
  for (const part of bins) mean(part)
  // Exclude color mixtures that occur only on anti-aliased edges. Keep all colors for pixel detail and sparse marks.
  const solid = bins.filter(part => part.stable >= 3)
  const flat = solid.length > 0 && solid.reduce((s,p) => s+p.stable,0)*4 >= bins.reduce((s,p) => s+p.count,0)
    && [false,true].every(side => !bins.some(p => (p.a>=128)===side && p.stable) || solid.some(p => (p.a>=128)===side))
  const samples = flat ? solid : bins
  const centers: Paint[] = []
  const closest = new Float64Array(samples.length).fill(Infinity)
  while (centers.length < limit && centers.length < samples.length) {
    let champion = 0, score = 0
    const last = centers.at(-1)
    for (let i=0; i<samples.length; i++) {
      const part = samples[i]
      if (last) closest[i] = Math.min(closest[i],distance(part,last))
      if (flat && closest[i] < 24**2 && centers.some(c => Math.abs(c.a-part.a)<4 && distance(c,part)<24**2)) continue
      const importance = (last ? closest[i] : 1)*Math.sqrt(part.count)
      if (importance > score) { champion = i; score = importance }
    }
    if (!score) break
    centers.push(samples[champion])
  }
  for (let pass=0; pass<6; pass++) {
    const sums = centers.map(bin)
    let changed = false
    for (const part of samples) {
      const best = choosePaint(part,centers,false)
      if (part.cluster !== best) changed = true
      part.cluster = best
      const sum = sums[best]
      sum.count += part.count
      sum.r += part.r*part.count
      sum.g += part.g*part.count
      sum.b += part.b*part.count
      sum.a += part.a*part.count
    }
    sums.forEach((sum,i) => {
      if (sum.count) { mean(sum); centers[i] = sum }
    })
    if (!changed) break
  }
  for (const part of bins) part.cluster = choosePaint(part,centers,flat)
  const palette: {fill:string; opacity:string}[] = []
  const slots = centers.map(color => {
    const fill = '#'+[color.r,color.g,color.b].map(c => Math.round(c).toString(16).padStart(2,'0')).join('')
    const alpha = Math.round(color.a)
    const opacity = alpha === 255 ? '1' : (alpha/255).toFixed(6)
    const existing = palette.findIndex(p => p.fill === fill && p.opacity === opacity)
    return existing >= 0 ? existing+1 : palette.push({fill,opacity})
  })
  const pixels = new Uint8Array(indices.length)
  for (let i=0; i<pixels.length; i++) {
    if (indices[i]) pixels[i] = slots[bins[indices[i]-1].cluster] ?? 0
  }
  return {palette,pixels}
}
