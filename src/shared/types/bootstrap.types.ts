
export type BootstrapStatus =
  | 'not_initialized'
  | 'checking'
  | 'recommendation_ready'
  | 'installing'
  | 'verifying'
  | 'completed'
  | 'failed'
  | 'skipped'

export type BootstrapMode = 'full' | 'lightweight' | 'external_inference_only' | 'manual'
