import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { IpcMainInvokeEvent } from 'electron'
import { assistantFixture, command, owner, request, waitFor, latch } from './test-support/assistant'
import { createAssistantWorkspace } from '../src/main/assistant/assistant-workspace'
import type { AssistantNavigation } from '../src/shared/contracts/assistant.contract'
const desktop = 'native:101'
async function make() {
  const f = await assistantFixture()
  const focus = { count: 0 }
  const trusted = {} as IpcMainInvokeEvent
  const nav: { owner: string; value: AssistantNavigation }[] = []
  const actions: string[] = []
  const opening = latch(),
    opened = latch()
  let delay = false
  const workspace = createAssistantWorkspace({
    host: f.host,
    platform: 'darwin',
    admission: f.admission,
    runtime: () => f.runtime,
    focusWorkspace() {
      focus.count++
    },
    publish(owner, channel, value) {
      if (channel === 'assistant:navigate') nav.push({ owner, value: value as AssistantNavigation })
    },
    createWindow({ onHide, onClosed }) {
      return {
        isTrusted: context => context === trusted,
        async show() {
          actions.push('show')
          opening.resolve()
          if (delay) await opened.wait
        },
        hide(notify = true) {
          actions.push('hide')
          if (notify) onHide()
        },
        destroy() {
          actions.push('destroy')
          onClosed()
        },
        recoverDisplays() {
          actions.push('recover')
        },
        changed() {},
        pin(value) {
          actions.push(value ? 'pin' : 'unpin')
        },
      }
    },
  })
  return {
    f,
    focus,
    actions,
    workspace,
    trusted,
    nav,
    opening,
    opened,
    setDelayed: () => {
      delay = true
    },
  }
}

await test('the browser never acts on the desktop window, and every navigation returns focus exactly once', async () => {
  const { focus, workspace, actions, trusted, nav } = await make()
  assert.equal((await workspace.open(desktop, request, false)).surface, 'inline')
  assert.deepEqual(actions, [])
  const a = await workspace.open(desktop, { ...request, surface: 'window' }, false)
  assert.equal(a.surface, 'window')
  const b = await workspace.open(owner, request, true)
  assert.equal(b.surface, 'inline')
  assert.equal(workspace.ownerOfWindow(trusted), desktop)
  assert.throws(() => workspace.ownerOfWindow({ kind: 'browser-client', id: '101', role: 'workspace' }))
  assert.throws(() => workspace.ownerOfWindow({} as IpcMainInvokeEvent))
  await assert.rejects(workspace.act(owner, command(a.snapshot, { kind: 'pin' })))
  await workspace.act(owner, command(b.snapshot, { kind: 'settings' }))
  assert.equal(focus.count, 0)
  assert.deepEqual(actions, ['show'])
  assert.equal(nav.shift()?.owner, owner)
  await workspace.act(desktop, command(a.snapshot, { kind: 'settings' }))
  assert.equal(focus.count, 1)
  assert.deepEqual(actions, ['show', 'hide'])
  assert.equal(nav.length, 1)
  assert.equal(nav[0].value.settings, true)
  const s = await workspace.open(desktop, { ...request, surface: 'window' }, false)
  await workspace.act(desktop, command(s.snapshot, { kind: 'hide' }))
  assert.equal(focus.count, 2)
  assert.equal(nav.length, 2)
  assert.equal(nav[1].value.settings, undefined)
  const reopened = await workspace.open(desktop, { ...request, surface: 'window' }, false)
  await workspace.act(desktop, command(reopened.snapshot, { kind: 'send', question: '对比' }))
  await waitFor(() => workspace.read(desktop)?.phase === 'complete')
  const reply = workspace.read(desktop)!
  await workspace.act(desktop, command(reply, { kind: 'locate', replyId: reply.reply!.id, index: 2 }))
  assert.equal(focus.count, 3)
  assert.equal(nav.length, 3)
  assert.equal(nav[2].owner, desktop)
  assert.equal(nav[2].value.target?.assetId, 'fixture-blue')
  await workspace.act(desktop, command(workspace.read(desktop)!, { kind: 'dock' }))
  assert.equal(workspace.trusted(trusted), false)
  assert.equal(nav.at(-1)?.value.dock, true)
  assert.equal(workspace.read(desktop)?.reply?.id, reply.reply!.id)
  assert.equal((await workspace.open(desktop, request, false)).surface, 'inline')
  workspace.release(desktop)
  assert.equal(actions.at(-1), 'destroy')
  assert.ok(workspace.read(owner))
  await workspace.suspendAndDrain()
  assert.equal(workspace.read(owner), null)
})
await test('destroying a window during first load cannot return the old attachments to its opener', async () => {
  const { workspace, actions, setDelayed, opening, opened } = await make()
  setDelayed()
  const pending = workspace.open(desktop, { ...request, surface: 'window' }, false)
  await opening.wait
  const drain = workspace.suspendAndDrain()
  assert.equal(actions.at(-1), 'destroy')
  opened.resolve()
  await assert.rejects(pending)
  await drain
  assert.equal(workspace.read(desktop), null)
})
