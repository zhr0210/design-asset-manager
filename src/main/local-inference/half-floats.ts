import fs from 'node:fs/promises'

const F16 = 1, BF16 = 30, CHUNK = 8 * 1024 ** 2
const scalarBytes: Record<number, number> = { 0: 1, 1: 1, 2: 2, 3: 2, 4: 4, 5: 4, 6: 4, 7: 1, 10: 8, 11: 8, 12: 8 }

/** Every bfloat16 as a float16. Both take two bytes, so a file keeps its layout. */
export function halfTable() {
  const table = new Uint16Array(65536), one = new Float32Array(1), bits = new Uint32Array(one.buffer)
  for (let i = 0; i < 65536; i++) {
    bits[0] = i << 16
    const sign = i & 0x8000, size = i & 0x7fff, exponent = (size >>> 7) - 112
    if (exponent >= 31) table[i] = sign | (size > 0x7f80 ? 0x7e00 : 0x7c00)
    else if (exponent > 0) table[i] = sign | exponent << 10 | (size & 127) << 3
    else table[i] = sign | Math.round(Math.abs(one[0]) * 2 ** 24)
  }
  return table
}

/** Where a GGUF file says which number format a tensor uses, and where the tensors in bfloat16 are. */
function bfloatTensors(head: Buffer) {
  let at = 0
  const u32 = () => head.readUInt32LE((at += 4) - 4), u64 = () => Number(head.readBigUInt64LE((at += 8) - 8))
  const text = () => { const length = u64(); return head.toString('utf8', at, at += length) }
  function value(type: number): number | undefined {
    if (type === 4) return u32()
    if (type === 8) { text(); return }
    if (type === 9) {
      const inner = u32(), count = u64()
      if (scalarBytes[inner]) at += count * scalarBytes[inner]
      else for (let i = 0; i < count; i++) value(inner)
      return
    }
    if (!scalarBytes[type]) throw Error('LOCAL_MODEL_CHANGED')
    at += scalarBytes[type]
  }
  if (u32() !== 0x46554747) throw Error('LOCAL_MODEL_CHANGED')
  at += 4
  const tensors = u64(), facts = u64(), types: number[] = [], ranges: Array<[number, number]> = []
  let alignment = 32
  for (let i = 0; i < facts; i++) {
    const key = text(), found = value(u32())
    if (key === 'general.alignment' && found) alignment = found
  }
  for (let i = 0; i < tensors; i++) {
    text()
    let count = 1
    for (let left = u32(); left; left--) count *= u64()
    const place = at, type = u32(), offset = u64()
    if (type === BF16) { types.push(place); ranges.push([offset, offset + count * 2]) }
  }
  const data = Math.ceil(at / alignment) * alignment
  return { types, ranges: ranges.map(([from, to]) => [from + data, to + data]) }
}

/** Copies a GGUF file with its bfloat16 tensors as float16, for hardware that is slow with the former or lacks it. */
export async function writeHalfFloats(source: string, target: string, signal: AbortSignal) {
  const input = await fs.open(source, 'r')
  try {
    const { size } = await input.stat(), chunk = Buffer.alloc(CHUNK), table = halfTable()
    const head = Buffer.alloc(Math.min(size, CHUNK))
    await input.read(head, 0, head.length, 0)
    const { types, ranges } = bfloatTensors(head)
    const output = await fs.open(target, 'w', 0o600)
    try {
      for (let start = 0; start < size; start += CHUNK) {
        signal.throwIfAborted()
        const length = Math.min(CHUNK, size - start), end = start + length
        if ((await input.read(chunk, 0, length, start)).bytesRead !== length) throw Error('LOCAL_MODEL_CHANGED')
        // The whole description fits the first chunk, or reading it above would have failed.
        if (!start) for (const place of types) chunk.writeUInt32LE(F16, place)
        for (const [from, to] of ranges)
          for (let i = Math.max(from, start) - start, last = Math.min(to, end) - start; i < last; i += 2) chunk.writeUInt16LE(table[chunk.readUInt16LE(i)], i)
        await output.write(chunk, 0, length, start)
      }
      await output.sync()
    } finally { await output.close() }
  } finally { await input.close() }
}
