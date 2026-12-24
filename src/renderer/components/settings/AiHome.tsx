import React, { useEffect, useState } from 'react'
import PiConnectionsPanel from '../asset/PiConnectionsPanel'
import AutomationPanel from './AutomationPanel'
import InferenceHostPanel, { useInferenceHost } from './InferenceHostPanel'

export default function AiHome({ initialConnectionRef }: { initialConnectionRef?: string }) {
  const [status, setStatus] = useInferenceHost()
  // Without a host, another service is the only way forward, so it starts open.
  const wanted = Boolean(initialConnectionRef || (status && !status.configured))
  const [open, setOpen] = useState(wanted)
  useEffect(() => { if (wanted) setOpen(true) }, [wanted])
  return <>
    <InferenceHostPanel status={status} setStatus={setStatus} />
    <AutomationPanel host={status} />
    <details className="ui-more" open={open} onToggle={event => setOpen(event.currentTarget.open)}>
      <summary>其他模型服务</summary>
      <PiConnectionsPanel initialConnectionRef={initialConnectionRef} />
    </details>
  </>
}
