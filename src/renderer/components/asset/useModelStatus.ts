import { useCallback, useEffect, useRef, useState } from 'react'
import { requireWorkspaceClient } from '../../workspace-client'

export function useModelStatus<T>(load: () => Promise<T>) {
  const [result, setResult] = useState<{ status: T | null; failed: boolean }>({ status: null, failed: false })
  const serial = useRef(0)
  const pending = useRef(false)
  const read = useCallback(async () => {
    const id = ++serial.current
    pending.current = true
    try {
      const status = await load()
      if (serial.current === id) setResult({ status, failed: false })
    } catch {
      if (serial.current === id) setResult({ status: null, failed: true })
    } finally {
      if (serial.current === id) pending.current = false
    }
  }, [load])
  useEffect(() => {
    void read()
    const timer = setInterval(() => { if (!pending.current) void read() }, 2000)
    const stop = requireWorkspaceClient().onSettingsChanged?.(() => void read())
    return () => {
      serial.current++
      clearInterval(timer)
      stop?.()
    }
  }, [read])
  return { ...result, read }
}
