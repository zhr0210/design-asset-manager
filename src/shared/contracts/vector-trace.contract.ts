export interface TraceOptions {
  colors: number
  detail: 'pixel' | 'balanced' | 'smooth'
  denoise: boolean
}

export function validateTraceOptions(raw: unknown): TraceOptions {
  const options = raw as TraceOptions
  if (!options || typeof options !== 'object' || Array.isArray(options) ||
      Object.keys(options).some(key => !['colors', 'detail', 'denoise'].includes(key)) ||
      !Number.isInteger(options.colors) || options.colors < 2 || options.colors > 16 ||
      !['pixel', 'balanced', 'smooth'].includes(options.detail) || typeof options.denoise !== 'boolean') {
    throw Error('请检查描摹参数。')
  }
  return { colors: options.colors, detail: options.detail, denoise: options.denoise }
}
