import { MAX_TRACE_EDGE } from './vector-document'

export interface PixelImage {
  data: Uint8Array
  width: number
  height: number
}

interface Paint { r: number; g: number; b: number; a: number }
interface Bin extends Paint { count: number; cluster: number }

function distance(p: Paint, q: Paint) {
  return (p.r-q.r)**2 + (p.g-q.g)**2 + (p.b-q.b)**2 + 2*(p.a-q.a)**2
}
function bin(): Bin {
  return { r: 0, g: 0, b: 0, a: 0, count: 0, cluster: 0 }
}
function mean(value: Bin) {
  const n = value.count
  value.r /= n
  value.g /= n
  value.b /= n
  value.a /= n
}

// Accumulate actual channel means inside a bounded histogram. The histogram key never becomes a fill color.
export function indexedColors({width,height,data}: PixelImage, limit: number) {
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
    part.count++
    part.r += red
    part.g += green
    part.b += blue
    part.a += alpha
    indices[i/4] = index + 1
  }
  if (!bins.length) throw Error('图片完全透明，没有可见图形。')
  for (const part of bins) mean(part)
  const centers: Paint[] = []
  const closest = new Float64Array(bins.length).fill(Infinity)
  while (centers.length < limit && centers.length < bins.length) {
    let champion = 0, score = 0
    const last = centers.at(-1)
    for (let i=0; i<bins.length; i++) {
      const part = bins[i]
      if (last) closest[i] = Math.min(closest[i],distance(part,last))
      const importance = (last ? closest[i] : 1)*Math.sqrt(part.count)
      if (importance > score) { champion = i; score = importance }
    }
    if (!score) break
    centers.push(bins[champion])
  }
  for (let pass=0; pass<6; pass++) {
    const sums = centers.map(bin)
    let changed = false
    for (const part of bins) {
      let best = 0, error = Infinity
      for (let i=0; i<centers.length; i++) {
        const d = distance(part,centers[i])
        if (d < error) { best = i; error = d }
      }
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
    if (indices[i]) pixels[i] = slots[bins[indices[i]-1].cluster]
  }
  return {palette,pixels}
}
