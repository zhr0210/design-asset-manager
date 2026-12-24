export const MAX_VECTOR_BYTES = 2 * 1024 * 1024
export const MAX_VECTOR_NODES = 50_000
export const MAX_TRACE_EDGE = 1024
export const tooComplex = () => Error('图形过于复杂，请减少颜色、简化图形或选择更简单的原图。')

export function vectorHeader(width: number, height: number) {
  return '<svg xmlns="http://www.w3.org/2000/svg" width="'+width+'" height="'+height+'" viewBox="0 0 '+width+' '+height+'">\n'
}

// Only the tracer's closed, absolute integer polygons are an interchange format here.
export function verifyVector(document: string) {
  const invalid = () => Error('无法核对 SVG 的路径与结构。')
  if (typeof document !== 'string' || document.length > MAX_VECTOR_BYTES) throw tooComplex()
  const dimensions = /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" width="(\d{1,4})" height="(\d{1,4})" /.exec(document)
  const width = Number(dimensions?.[1])
  const height = Number(dimensions?.[2])
  const prefix = vectorHeader(width, height)
  if (!width || !height || width > MAX_TRACE_EDGE || height > MAX_TRACE_EDGE || !document.startsWith(prefix)) throw invalid()
  const paths = /<path id="shape-([1-9]\d?)" fill="(#[0-9a-f]{6})" fill-opacity="(1|0\.\d{6})" fill-rule="evenodd" d="/y
  const vertex = /([ML])(0|[1-9]\d{0,3}) (0|[1-9]\d{0,3})/y
  let position = prefix.length
  let count = 0
  let nodes = 0
  const paints = new Set<string>()
  while (document.startsWith('<path ', position)) {
    paths.lastIndex = position
    const head = paths.exec(document)
    if (!head || ++count > 16 || head[1] !== String(count)) throw invalid()
    const alpha = Number(head[3])
    const paint = head[2]+head[3]
    if (paints.has(paint) || alpha < 1/255 - 0.000001 || (alpha !== 1 && (Math.round(alpha*255)/255).toFixed(6) !== head[3])) throw invalid()
    paints.add(paint)
    position = paths.lastIndex
    do {
      let length = 0, x0 = 0, y0 = 0, lastX = 0, lastY = 0, area = 0
      while (document[position] !== 'Z') {
        vertex.lastIndex = position
        const point = vertex.exec(document)
        if (!point || point[1] !== (length === 0 ? 'M' : 'L')) throw invalid()
        const x = Number(point[2]), y = Number(point[3])
        if (x > width || y > height || (length && x === lastX && y === lastY)) throw invalid()
        if (++nodes > MAX_VECTOR_NODES) throw tooComplex()
        if (!length) { x0 = x; y0 = y }
        else area += lastX*y - lastY*x
        lastX = x
        lastY = y
        length++
        position = vertex.lastIndex
      }
      if (length < 3 || !(area + lastX*y0 - lastY*x0)) throw invalid()
      position++
    } while (document[position] === 'M')
    if (!document.startsWith('"/>\n', position)) throw invalid()
    position += 4
  }
  if (!count || document.slice(position) !== '</svg>\n') throw invalid()
  return { width, height, paths: count, nodes, bytes: document.length }
}

export function verifyVectorBytes(bytes:Uint8Array) {
  if (!bytes.length || bytes.length>MAX_VECTOR_BYTES) throw tooComplex()
  const text=Buffer.from(bytes).toString('utf8')
  const checked=verifyVector(text)
  if (bytes.byteLength!==checked.bytes) throw Error('无法核对 SVG 内容。')
  return checked
}
