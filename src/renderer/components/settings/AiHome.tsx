import React from 'react'
import PiConnectionsPanel from '../asset/PiConnectionsPanel'
import AutomationPanel from './AutomationPanel'
import InferenceHostPanel, { useInferenceHost } from './InferenceHostPanel'

export default function AiHome({ initialConnectionRef }: { initialConnectionRef?: string }) {
  const [status, setStatus, failed] = useInferenceHost()
  return <>
    <InferenceHostPanel failed={failed} status={status} setStatus={setStatus} />
    <AutomationPanel host={status} />
    <PiConnectionsPanel initialConnectionRef={initialConnectionRef} />
  </>
}
