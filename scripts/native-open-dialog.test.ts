import assert from 'node:assert/strict'
import { cancelNativeOpenDialogs, configureNativeOpenDialog, configureProductOpenDialog, createNativeOpenDialog, showNativeOpenDialog } from '../src/main/platform/native-open-dialog'

const calls: string[] = []
let destroyed = false
let ownerAvailable = true
const owner = {
  isDestroyed: () => destroyed,
  isMinimized: () => true,
  restore: () => { calls.push('restore') },
  show: () => { calls.push('show') },
  focus: () => { calls.push('focus') }
}
let release: () => void = () => undefined
const wait = new Promise<void>((resolve) => { release = resolve })
let presented = 0
const open = createNativeOpenDialog({
  getOwner: () => ownerAvailable ? owner : null,
  present: async (actualOwner, options) => {
    assert.equal(actualOwner, owner)
    assert.deepEqual(options.properties, ['openFile'])
    assert.deepEqual(options.filters, [{ name: 'Database', extensions: ['db'] }])
    presented += 1
    calls.push('present')
    if (presented === 1) await wait
    return { canceled: true, filePaths: [] }
  }
})
const options = { properties: ['openFile' as const], filters: [{ name: 'Database', extensions: ['db'] }] }
const first = open(options)
const second = open(options)
await Promise.resolve()
assert.equal(presented, 1, 'A second dialog must not steal focus while the first is open.')
assert.deepEqual(calls, ['restore', 'show', 'focus', 'present'])
release()
assert.deepEqual(await first, { canceled: true, filePaths: [] })
await second
assert.equal(presented, 2, 'Cancellation must release the next dialog.')
destroyed = true
await assert.rejects(open(options), /NATIVE_DIALOG_WINDOW_UNAVAILABLE/)
assert.equal(presented, 2, 'A destroyed window must never fall back to a detached dialog.')
destroyed = false
ownerAvailable = false
await assert.rejects(open(options), /NATIVE_DIALOG_WINDOW_UNAVAILABLE/)
ownerAvailable = true
await open(options)
assert.equal(presented, 3, 'A later valid window must recover after a failed request.')
assert.equal(open.cancel(), false, 'Nothing is open, so there is nothing to cancel.')

// Quitting ends the wait although the system dialog itself stays until its window goes.
let answer: (value: { canceled: boolean; filePaths: string[] }) => void = () => undefined
let shown = 0
const slow = createNativeOpenDialog({
  getOwner: () => owner,
  present: () => { shown += 1; return new Promise(resolve => { answer = resolve }) }
})
const kept = slow(options), queued = slow(options)
await new Promise(resolve => setImmediate(resolve))
assert.equal(shown, 1)
assert.equal(slow.cancel(), true)
assert.equal(slow.onScreen(), true, 'Cancelling the wait does not take the dialog off the screen.')
assert.deepEqual(await kept, { canceled: true, filePaths: [] })
assert.deepEqual(await queued, { canceled: true, filePaths: [] })
const afterwards = slow(options)
await new Promise(resolve => setImmediate(resolve))
assert.equal(shown, 1, 'The abandoned dialog is still on screen, so no other may cover it.')
answer({ canceled: false, filePaths: ['/late'] })
await new Promise(resolve => setImmediate(resolve))
assert.equal(shown, 2, 'The cancelled request in the queue never opens a dialog.')
answer({ canceled: false, filePaths: ['/wanted'] })
assert.deepEqual(await afterwards, { canceled: false, filePaths: ['/wanted'] }, 'A late answer never reaches the next request.')
assert.equal(slow.onScreen(), false)

// The product decides per request; the system dialog is handed to it.
configureNativeOpenDialog({ getOwner: () => owner, present: async () => ({ canceled: false, filePaths: ['/system'] }) })
let page = false
configureProductOpenDialog(async (request, native) => page ? { canceled: false, filePaths: ['/page'] } : native(request))
assert.deepEqual((await showNativeOpenDialog(options)).filePaths, ['/system'])
page = true
assert.deepEqual((await showNativeOpenDialog(options)).filePaths, ['/page'])
assert.equal(cancelNativeOpenDialogs(), false)
console.log('Native dialog ownership and cancellation checks passed')
