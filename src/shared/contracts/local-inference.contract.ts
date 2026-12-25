/** Models this app installs and runs on the same computer. Once ready they are reached like any other inference host. */
export const LOCAL_INFERENCE_CHANGED = 'local-inference:changed'
export type LocalInferenceState = 'absent' | 'installing' | 'paused' | 'failed' | 'ready'

export interface LocalInferenceStatus {
  supported: boolean
  state: LocalInferenceState
  /** Models installed here answer for this app right now, rather than another host or none. */
  inUse: boolean
  /** The saved connection leads to this computer, whether or not it works at the moment. */
  connected: boolean
  phase: 'downloading' | 'checking' | null
  doneBytes: number
  totalBytes: number
  error: string | null
}
export const unsupportedLocalInference: LocalInferenceStatus = { supported: false, state: 'absent', inUse: false, connected: false, phase: null, doneBytes: 0, totalBytes: 0, error: null }
export interface LocalInferenceApi {
  read(): Promise<LocalInferenceStatus>
  /** Downloads what is missing, tries the models and connects. Also continues after a pause and switches back from another host. */
  install(): Promise<LocalInferenceStatus>
  pause(): Promise<LocalInferenceStatus>
  remove(): Promise<LocalInferenceStatus>
}

const errors: Record<string, string> = {
  MODEL_DISK_SPACE_INSUFFICIENT: '磁盘空间不够。请先腾出约 5 GB，再继续。',
  NATIVE_RUNTIME_SOURCE_UNAVAILABLE: '下载运行程序时连不上 GitHub。请检查网络或代理后继续，已下载的部分会保留。',
  MODEL_SOURCE_UNAVAILABLE: '下载中断了。请检查网络后继续，已下载的部分会保留。',
  MODEL_FILE_INTEGRITY_FAILED: '下载的文件不完整，请重试。',
  LOCAL_MODEL_START_FAILED: '模型下载好了，但在这台电脑上启动失败。请重试，或改用另一台电脑。',
  LOCAL_MODEL_CHANGED: '模型文件缺失或被改动，需要重新下载。',
  LOCAL_CONNECT_FAILED: '模型已经装好，但没能保存连接。请允许 DAM 使用钥匙串后重试。',
}
export const localInferenceError = (code: string | null) => (code && errors[code]) || '安装没有完成，请重试。'
