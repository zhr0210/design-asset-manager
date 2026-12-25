import React, { useState } from 'react'
import PiConnectionsPanel from '../asset/PiConnectionsPanel'
import AutomationPanel from './AutomationPanel'
import InferenceHostPanel, { useInferenceHost } from './InferenceHostPanel'
import LocalInferencePanel, { useLocalInference } from './LocalInferencePanel'
import { Button } from '../ui/WorkspacePrimitives'

export default function AiHome({ initialConnectionRef }: { initialConnectionRef?: string }) {
  const [status, setStatus, failed] = useInferenceHost()
  const [local, setLocal] = useLocalInference()
  const [other, setOther] = useState(false)
  const here = Boolean(local?.connected || local?.state === 'installing' && !status?.configured)
  return <>
    {local && <LocalInferencePanel status={local} setStatus={setLocal} host={status} />}
    {here && !other
      ? <div className="ui-group"><Button variant="ghost" onClick={() => setOther(true)}>改用另一台电脑…</Button></div>
      : <InferenceHostPanel failed={failed} status={status} local={local?.connected} setStatus={next => { setStatus(next); setOther(false) }} />}
    <AutomationPanel host={status} />
    <PiConnectionsPanel initialConnectionRef={initialConnectionRef} />
  </>
}
