const MAX_CONTAINER_DEPTH = 64

export function hasUnpairedSurrogate(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index)
    if (code >= 0xd800 && code <= 0xdbff) {
      const next = value.charCodeAt(index + 1)
      if (!(next >= 0xdc00 && next <= 0xdfff)) return true
      index += 1
    } else if (code >= 0xdc00 && code <= 0xdfff) {
      return true
    }
  }
  return false
}

export class StrictJsonParser {
  private index = 0
  private nodes = 0

  constructor(private readonly source: string, private readonly nodeLimit: number) {}

  parse(): unknown {
    this.whitespace()
    const value = this.value(0)
    this.whitespace()
    if (this.index !== this.source.length) throw new Error('Trailing JSON content.')
    return value
  }

  private value(depth: number): unknown {
    if (depth > MAX_CONTAINER_DEPTH || ++this.nodes > this.nodeLimit) {
      throw new Error('JSON structural bound exceeded.')
    }
    const character = this.source[this.index]
    if (character === '{') return this.object(depth + 1)
    if (character === '[') return this.array(depth + 1)
    if (character === '"') return this.string()
    if (character === 't' && this.literal('true')) return true
    if (character === 'f' && this.literal('false')) return false
    if (character === 'n' && this.literal('null')) return null
    return this.number()
  }

  private object(depth: number): Record<string, unknown> {
    this.index += 1
    const output: Record<string, unknown> = Object.create(null) as Record<string, unknown>
    const keys = new Set<string>()
    this.whitespace()
    if (this.source[this.index] === '}') { this.index += 1; return output }
    while (true) {
      if (this.source[this.index] !== '"') throw new Error('Expected JSON object key.')
      const key = this.string()
      if (keys.has(key)) throw new Error('Duplicate JSON object key.')
      keys.add(key)
      this.whitespace()
      if (this.source[this.index++] !== ':') throw new Error('Expected JSON colon.')
      this.whitespace()
      output[key] = this.value(depth)
      this.whitespace()
      const separator = this.source[this.index++]
      if (separator === '}') return output
      if (separator !== ',') throw new Error('Expected JSON object separator.')
      this.whitespace()
    }
  }

  private array(depth: number): unknown[] {
    this.index += 1
    const output: unknown[] = []
    this.whitespace()
    if (this.source[this.index] === ']') { this.index += 1; return output }
    while (true) {
      output.push(this.value(depth))
      this.whitespace()
      const separator = this.source[this.index++]
      if (separator === ']') return output
      if (separator !== ',') throw new Error('Expected JSON array separator.')
      this.whitespace()
    }
  }

  private string(): string {
    const start = this.index
    this.index += 1
    let escaped = false
    while (this.index < this.source.length) {
      const code = this.source.charCodeAt(this.index)
      if (!escaped && code === 34) {
        this.index += 1
        const decoded = JSON.parse(this.source.slice(start, this.index)) as unknown
        if (typeof decoded !== 'string' || hasUnpairedSurrogate(decoded)) {
          throw new Error('Invalid JSON string.')
        }
        return decoded
      }
      if (!escaped && code < 32) throw new Error('Control character in JSON string.')
      if (!escaped && code === 92) escaped = true
      else escaped = false
      this.index += 1
    }
    throw new Error('Unterminated JSON string.')
  }

  private number(): number {
    const match = /-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/y
    match.lastIndex = this.index
    const result = match.exec(this.source)
    if (!result) throw new Error('Invalid JSON value.')
    this.index = match.lastIndex
    const value = Number(result[0])
    if (!Number.isFinite(value)) throw new Error('Non-finite JSON number.')
    return value
  }

  private literal(value: string): boolean {
    if (!this.source.startsWith(value, this.index)) return false
    this.index += value.length
    return true
  }

  private whitespace(): void {
    while (this.index < this.source.length && /[\u0009\u000a\u000d\u0020]/.test(this.source[this.index])) {
      this.index += 1
    }
  }
}
