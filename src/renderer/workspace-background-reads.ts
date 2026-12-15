import { getWorkspaceClient } from './workspace-client'
import { workspaceFrozen } from './workspace-input-lock'

export function whileWorkspaceReady(start: (resuming: boolean) => () => void) {
  const client = getWorkspaceClient()
  const initial = client?.connectionState?.()
  let connected = !initial || (initial.connected && !initial.reconciling)
  let frozen = workspaceFrozen()
  let paused = false
  let stop: (() => void) | undefined
  function update() {
    if (connected && !frozen) stop ??= start(paused)
    else {
      paused = true
      stop?.()
      stop = undefined
    }
  }
  const connection = client?.onConnectionChanged?.(state => {
    connected = state.connected && !state.reconciling
    update()
  })
  const flush = client?.transitions?.onFlush?.(request => {
    if (request.freeze) { frozen = true; update() }
  })
  const transition = client?.transitions?.onState?.(state => {
    frozen = state.frozen
    update()
  })
  update()
  return () => { connection?.(); flush?.(); transition?.(); stop?.() }
}
