import { workspaceOwner, type MainInvokeContext } from '../local-host/client-context'
import {
  basicMessage,
  type createBasicAnalysisController,
} from '../background-analysis/basic-analysis-controller'
import type { MainIpcHandleRegistrar } from './ipc-registrar'
export function registerBasicAnalysisIpc(d: {
  controller?: ReturnType<typeof createBasicAnalysisController>

  isMain(e: MainInvokeContext): boolean
  handle: MainIpcHandleRegistrar
}) {
  const bind = (name: string,action: (owner: string, input: any) => unknown) =>
    d.handle('basic-analysis:' + name, async (event, input) => {
      try {
        if (!d.controller) throw Error('BASIC_UNAVAILABLE')
        if (!d.isMain(event)) throw Error('BASIC_SCOPE_EXPIRED')
        return { ok: true, value: await action(workspaceOwner(event), input) }
      } catch (e) {
        return { ok: false, error: basicMessage(e) }
      }
    })
  bind('prepare', (o, i) => d.controller!.prepare(o, i))
  bind('run', (o, i) => d.controller!.run(o, i))
  bind('discard', (o, i) => d.controller!.discard(o, i))
  bind('inspect', (o, i) => d.controller!.inspect(o, i))
  bind('cancel', (o, i) => d.controller!.cancel(o, i))
  bind('captions', (_o, i) => d.controller!.captions(i))
  bind('attempts', (_o, i) => d.controller!.attempts(i))
  bind('recover', (_o, i) => d.controller!.recover(i))
}
