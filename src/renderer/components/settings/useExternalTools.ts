import { useCallback, useEffect, useState } from 'react'
import type { ExternalTools, ToolsAnswer } from '../../../shared/contracts/external-tools.contract'
import { getWorkspaceClient } from '../../workspace-client'

const desktop = () => typeof window !== 'undefined' && Boolean((window as Window & { damClient?: unknown }).damClient)
const failure = '外部工具的状态暂时无法读取，请重试。'

/** Desktop only: a browser page neither issues keys nor accepts suggestions. */
export function useExternalTools() {
  const [tools, setTools] = useState<ExternalTools | null>(null)
  const [error, setError] = useState('')
  const api = desktop() ? getWorkspaceClient()?.externalTools : undefined
  const accept = useCallback((answer: ToolsAnswer<ExternalTools> | undefined) => {
    if (answer?.ok) { setTools(answer.value); setError(''); return true }
    setError(answer?.error || failure)
    return false
  }, [])
  const refresh = useCallback(async () => {
    try { accept(await api?.read()) } catch { setError(failure) }
  }, [api, accept])
  useEffect(() => {
    if (!api) return
    void refresh()
    const stops = [api.onChanged(() => void refresh()), getWorkspaceClient()?.onWorkspaceChanged?.(() => void refresh())]
    return () => stops.forEach(stop => stop?.())
  }, [api, refresh])
  return { available: Boolean(api), api, tools, error, setError, accept, refresh }
}
