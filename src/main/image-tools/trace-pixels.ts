import { validateTraceOptions, type TraceOptions } from '../../shared/contracts/vector-trace.contract'
import { indexedColors, type PixelImage } from './trace-palette'
import { MAX_VECTOR_NODES, tooComplex, vectorHeader, verifyVector } from './vector-document'

type Point = { x: number; y: number }
const turn = (a: Point,b: Point,c: Point) => (b.x-a.x)*(c.y-b.y) - (b.y-a.y)*(c.x-b.x)

function simplify(ring: Point[], tolerance: number, budget: { remaining: number }) {
  if (!tolerance || ring.length <= 4) return ring
  const start = ring[0]
  let split = 0, diameter = 0
  for (let i=1; i<ring.length; i++) {
    const d = (ring[i].x-start.x)**2 + (ring[i].y-start.y)**2
    if (d > diameter) { diameter = d; split = i }
  }
  const keep = new Uint8Array(ring.length)
  keep[0] = keep[split] = 1
  const stack = [[0,split],[split,ring.length]]
  while (stack.length) {
    const [lo,hi] = stack.pop()!
    const a = ring[lo], b = ring[hi % ring.length]
    const dx = b.x-a.x, dy = b.y-a.y
    const length = dx*dx + dy*dy
    let greatest = tolerance*tolerance, index = 0
    budget.remaining -= hi-lo
    if (budget.remaining < 0) throw tooComplex()
    for (let k=lo+1; k<hi; k++) {
      const x = ring[k].x-a.x, y = ring[k].y-a.y
      const t = length ? Math.min(1,Math.max(0,(x*dx+y*dy)/length)) : 0
      const distance = (x-t*dx)**2 + (y-t*dy)**2
      if (distance > greatest) { index = k; greatest = distance }
    }
    if (index) {
      keep[index] = 1
      stack.push([lo,index],[index,hi])
    }
  }
  const result = ring.filter((_,i) => keep[i])
  const area = result.reduce((sum,a,i) => {
    const b = result[(i+1)%result.length]
    return sum+a.x*b.y-a.y*b.x
  },0)
  return area ? result : ring
}

// Store outgoing grid edges with the paint on the right, so touching corners stay independent.
function outlines(width: number, height: number, labels: Uint8Array, label: number, budget: { edges: number }) {
  const stride = width+1
  const outgoing = new Uint8Array(stride*(height+1))
  for (let y=0; y<height; y++) for (let x=0; x<width; x++) {
    const i = y*width+x
    if (labels[i] !== label) continue
    const corner = i+y
    if (!y || labels[i-width] !== label) { outgoing[corner] |= 1; budget.edges++ }
    if (x+1 === width || labels[i+1] !== label) { outgoing[corner+1] |= 2; budget.edges++ }
    if (y+1 === height || labels[i+width] !== label) { outgoing[corner+stride+1] |= 4; budget.edges++ }
    if (!x || labels[i-1] !== label) { outgoing[corner+stride] |= 8; budget.edges++ }
    if (budget.edges > 300_000) throw tooComplex()
  }
  return outgoing
}

function polygon(start: number, stride: number, edges: Uint8Array) {
  const offsets = [1,stride,-1,-stride]
  const vertices: Point[] = []
  let at = start, direction = -1
  do {
    const mask = edges[at]
    if (!mask) throw Error('轮廓没有闭合。')
    let next = direction < 0 ? 0 : (direction+1)%4
    while (!(mask & (1<<next))) next = (next+3)%4
    if (direction !== next) vertices.push({x:at%stride,y:Math.floor(at/stride)})
    edges[at] &= ~(1<<next)
    at += offsets[next]
    direction = next
  } while (at !== start)
  if (vertices.length > 3 && turn(vertices.at(-1)!,vertices[0],vertices[1]) === 0) vertices.shift()
  return vertices
}

export function tracePixels(image: PixelImage, options: TraceOptions) {
  const { colors,detail } = validateTraceOptions(options)
  const { width,height } = image
  const { pixels,palette } = indexedColors(image,colors,detail !== 'pixel')
  const tolerance = {pixel:0,balanced:0.6,smooth:1.35}[detail]
  const budget = {edges:0,remaining:12_000_000}
  let nodes = 0, paths = 0
  const lines = [vectorHeader(width,height)]
  // A continuous opaque base prevents anti-aliased edges between adjacent opaque colors from exposing the canvas.
  const base = tolerance ? palette.findIndex(p => p.opacity === '1') : -1
  palette.forEach(({fill,opacity},i) => {
    const mask = base === i ? pixels.map(slot => slot && palette[slot-1].opacity === '1' ? i+1 : 0) : pixels
    const edges = outlines(width,height,mask,i+1,budget)
    const commands: string[] = []
    for (let vertex=0; vertex<edges.length; vertex++) {
      while (edges[vertex]) {
        const ring = simplify(polygon(vertex,width+1,edges),tolerance,budget)
        nodes += ring.length
        if (nodes > MAX_VECTOR_NODES) throw tooComplex()
        commands.push('M'+ring.map(p => p.x+' '+p.y).join('L')+'Z')
      }
    }
    if (commands.length) lines.push('<path id="shape-'+(++paths)+'" fill="'+fill+'" fill-opacity="'+opacity+
      '" fill-rule="evenodd" d="'+commands.join('')+'"/>\n')
  })
  const document = lines.join('')+'</svg>\n'
  verifyVector(document)
  return document
}
