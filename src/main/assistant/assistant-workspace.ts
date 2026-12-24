import type { MainInvokeContext } from '../local-host/client-context'
import { isBrowserContext } from '../local-host/client-context'
import type { AssistantWindow } from './assistant-window'
import { createAssistantSessions } from './assistant-session'
import { parseAssistantOpen } from '../../shared/contracts/assistant.contract'

interface Options extends Omit<
  Parameters<typeof createAssistantSessions>[0],
  'changed' | 'navigate' | 'windowAction'
> {
  models?: ReturnType<typeof import('./assistant-models').createAssistantModels>
  createWindow(options: { onHide(): void; onClosed(): void }): AssistantWindow
  publish(owner: string, channel: string, value: unknown): void
  focusWorkspace(): void
}
export function createAssistantWorkspace(options: Options) {
  let desktop: { owner: string; window: AssistantWindow } | undefined
  const sessions = createAssistantSessions({
    ...options,
    changed(owner) {
      if (desktop?.owner === owner) desktop.window.changed()
      else options.publish(owner, 'assistant:changed', null)
    },
    navigate(owner, value) {
      if (desktop?.owner === owner) {
        desktop.window.hide(false)
        options.focusWorkspace()
      }
      options.publish(owner, 'assistant:navigate', value)
    },
    windowAction(owner, kind, pinned) {
      if (desktop?.owner !== owner) return
      const { window } = desktop
      if (kind === 'hide') window.hide()
      if (kind === 'pin') window.pin(pinned)
      if (kind === 'end' || kind === 'dock') {
        desktop = undefined
        window.destroy()
      }
    },
  })
  function ownerOfWindow(context: MainInvokeContext) {
    if (!desktop || isBrowserContext(context) || !desktop.window.isTrusted(context)) throw Error('UNTRUSTED_SENDER')
    return desktop.owner
  }
  async function open(owner: string, input: unknown, browser: boolean) {
    const { surface, ...request } = parseAssistantOpen(input)
    const snapshot = await sessions.open(owner, request)
    if (browser || (desktop?.owner !== owner && surface !== 'window')) return { surface: 'inline' as const, snapshot }
    if (desktop && desktop.owner !== owner) sessions.release(desktop.owner)
    if (!desktop) {
      const window = options.createWindow({
        onHide() {
          if (desktop?.window !== window) return
          options.focusWorkspace()
          options.publish(owner, 'assistant:navigate', {
            libraryIdentity: snapshot.libraryIdentity,
            generation: snapshot.generation,
          })
        },
        onClosed() {
          if (desktop?.window === window) {
            desktop = undefined
            sessions.release(owner)
          }
        },
      })
      desktop = { window, owner }
    }
    const opening = desktop
    await opening.window.show()
    const current = sessions.read(owner)
    if (desktop !== opening || current?.sessionId !== snapshot.sessionId)
      throw Error('助手会话已结束，请重新打开。')
    return { surface: 'window' as const, snapshot: current }
  }
  return {
    ...sessions,
    release(owner: string) {
      options.models?.release(owner)
      sessions.release(owner)
    },
    async suspendAndDrain() {
      await Promise.all([options.models?.suspendAndDrain(), sessions.suspendAndDrain()])
    },
    resume() {
      options.models?.resume()
      sessions.resume()
    },
    open,
    ownerOfWindow,
    trusted: (context: MainInvokeContext) =>
      !isBrowserContext(context) && desktop?.window.isTrusted(context) === true,
    recoverDisplays: () => desktop?.window.recoverDisplays(),
  }
}
