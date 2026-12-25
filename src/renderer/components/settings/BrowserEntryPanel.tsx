import React, { useEffect, useState } from 'react'
import { getWorkspaceClient } from '../../workspace-client'
import { Button, Notice } from '../ui/WorkspacePrimitives'
import { Group, Row } from '../ui/Group'
import { workspaceMutationErrorMessage } from '../../../shared/client/workspace-connection-error'

/** A native user prepares the ordinary one-use entry for their chosen browser. */
export default function BrowserEntryPanel() {
  const [entry, setEntry] = useState<{ entry: string; expiresAt: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => {
    if (!entry) return
    const timer = setTimeout(() => setEntry(null), Math.max(0, Date.parse(entry.expiresAt) - Date.now()))
    return () => clearTimeout(timer)
  }, [entry])
  if (!(window as Window & { damClient?: unknown }).damClient) return null
  const prepare = async () => {
    setBusy(true); setEntry(null); setError('')
    try {
      const client = getWorkspaceClient()
      if (!client) throw Error('本机 DAM 尚未连接。')
      setEntry(await client.prepareBrowserEntry())
    } catch (cause) { setError(workspaceMutationErrorMessage(cause, '准备入口失败，请检查本机连接后重试。')) }
    finally { setBusy(false) }
  }
  return <Group title="在浏览器里使用" footer="地址只能在这台电脑上打开一次，60 秒后失效。浏览器和桌面看到的是同一个资料库。">
    <Row label="用浏览器打开 DAM"><Button disabled={busy} onClick={() => void prepare()}>{busy ? '正在准备…' : '准备浏览器入口'}</Button></Row>
    {entry && <div className="ui-group-form"><input className="ui-input" aria-label="本机浏览器启动地址" readOnly value={entry.entry} onFocus={event => event.target.select()} /></div>}
    {error && <Notice tone="danger">{error}</Notice>}
  </Group>
}
