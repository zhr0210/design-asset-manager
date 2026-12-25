import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { createLastLibrary } from '../src/main/local-host/last-library'
import { createWorkspaceTransitions, quitRefusal } from '../src/main/local-host/workspace-transitions'

let revision = 1, writes = 0
const transitions = createWorkspaceTransitions({
  snapshot: async () => ({ fingerprint: String(revision), drafts: 1, nativeDrafts: 0, accounts: 0 }),
  flush: async () => {}, notify: () => {}
})
const operation = transitions.request('browser:one', 'switch-library', async () => { writes++; return 'switched' })
assert.equal(transitions.busy(), true, 'preparing review excludes another global freeze owner')
await new Promise(resolve => setTimeout(resolve, 0))
const first = transitions.pending('browser:one')!
assert.equal(first.drafts, 1)
assert.equal(transitions.busy(), true, 'pending review excludes native close even before applying')
assert.equal(transitions.pending('browser:two'), null)
await assert.rejects(transitions.confirm('browser:two', first.id), /UNTRUSTED_TRANSITION/)
revision++
assert.equal((await transitions.confirm('browser:one', first.id)).changed, true, 'late edits force review again')
assert.equal(writes, 0)
transitions.cancel('browser:one', first.id)
assert.deepEqual(await operation, { success: false, code: 'TRANSITION_CANCELLED', error: '已取消，所有界面的输入继续保留。' })
assert.equal(writes, 0)
assert.equal(transitions.busy(), false, 'cancelling releases the global coordination guard')
const second = transitions.request('browser:one', 'quit', async () => { writes++; return 'quit' })
await new Promise(resolve => setTimeout(resolve, 0))
await transitions.confirm('browser:one', transitions.pending('browser:one')!.id)
assert.equal(await second, 'quit')
assert.equal(writes, 1)
assert.equal(transitions.busy(), true, 'successful quit never admits a new native close')
await assert.rejects(transitions.request('browser:one', 'switch-library', async () => { writes++ }), /请先完成/)
console.log('PASS transition checks all drafts, rejects another owner, reviews late edits again, and preserves cancellation')

for (const drafts of [0,1]) {
  for (const fail of [false,true]) {
    await test(`coalesce refreshes until the switch ends (drafts ${drafts}, failed ${fail})`,async()=>{
      const seen:string[]=[]
      const host=createWorkspaceTransitions({
        snapshot:async()=>({fingerprint:'same',drafts,nativeDrafts:0,accounts:0}),
        flush:async()=>{},notify:(_,frozen)=>{if(!frozen)seen.push('unfreeze')}
      })
      const operation=host.request('browser:other','switch-library',async()=>{
        host.afterApply('workspace',()=>seen.push('stale'))
        host.afterApply('assistant:other',()=>seen.push('other'))
        host.afterApply('workspace',()=>seen.push(host.applying()?'blocked':'refreshed'))
        assert.deepEqual(seen,drafts?['unfreeze']:[])
        if(fail)throw Error('SWITCH_FAILED')
        return 'ready'
      })
      const checked=fail?assert.rejects(operation,/SWITCH_FAILED/):operation
      if(drafts){
        await new Promise(resolve=>setImmediate(resolve))
        const confirmation=host.confirm('browser:other',host.pending('browser:other')!.id)
        if(fail)await assert.rejects(confirmation,/SWITCH_FAILED/)
        else await confirmation
      }
      await checked
      assert.deepEqual(seen.filter(v=>v!=='unfreeze'),['refreshed','other'])
      assert.equal(seen[seen.indexOf('refreshed')-1],'unfreeze')
      host.afterApply('workspace',()=>seen.push('immediate'))
      assert.equal(seen.at(-1),'immediate')
    })
  }
}

const expiryMs = 5 * 60_000
const settle = () => new Promise<void>(resolve => setImmediate(resolve))
function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>(done => { resolve = done })
  return { promise, resolve }
}

await test('review expiry cannot cancel or unfreeze a confirming flush or operation', async context => {
  context.mock.timers.enable({ apis: ['setTimeout'] })
  const flush = deferred<void>(), commit = deferred<string>()
  const notifications: { owner: string | null; frozen?: boolean }[] = []
  let flushes = 0, operations = 0, result: unknown = 'pending'
  const host = createWorkspaceTransitions({
    snapshot: async () => ({ fingerprint: 'same', drafts: 1, nativeDrafts: 0, accounts: 0 }),
    flush: async () => { if (++flushes === 2) await flush.promise },
    notify: (owner, frozen) => { notifications.push({ owner, frozen }) }
  })
  const request = host.request('browser:one', 'switch-library', async () => { operations++; return commit.promise })
  void request.then(value => { result = value })
  await settle()
  const id = host.pending('browser:one')!.id
  context.mock.timers.tick(expiryMs - 1)
  const confirmation = host.confirm('browser:one', id)
  await settle()
  const notificationCount = notifications.length

  context.mock.timers.tick(expiryMs * 2)
  await settle()
  assert.equal(result, 'pending', 'the original command must not report cancellation during its flush')
  assert.equal(host.pending('browser:one')!.id, id)
  assert.equal(host.busy(), true)
  assert.equal(operations, 0)
  assert.equal(notifications.length, notificationCount, 'expiry must not send a thaw while confirmation awaits flush')

  flush.resolve()
  await settle()
  assert.equal(host.applying(), true)
  assert.equal(operations, 1)
  context.mock.timers.tick(expiryMs * 2)
  await settle()
  assert.equal(result, 'pending', 'the command must stay pending until the operation returns its outcome')
  assert.equal(host.applying(), true)
  assert.equal(notifications.length, notificationCount, 'expiry must not thaw an in-flight operation')

  commit.resolve('switched')
  assert.deepEqual(await confirmation, { changed: false })
  assert.equal(await request, 'switched')
  assert.equal(host.busy(), false)
  assert.equal(host.applying(), false)
})

await test('changed review receives a fresh expiry after confirmation', async context => {
  context.mock.timers.enable({ apis: ['setTimeout'] })
  let version = 1, operations = 0
  const host = createWorkspaceTransitions({
    snapshot: async () => ({ fingerprint: String(version), drafts: 1, nativeDrafts: 0, accounts: 0 }),
    flush: async () => {}, notify: () => {}
  })
  const request = host.request('browser:one', 'switch-library', async () => { operations++ })
  await settle()
  const id = host.pending('browser:one')!.id
  context.mock.timers.tick(expiryMs - 1)
  version++
  assert.deepEqual(await host.confirm('browser:one', id), { changed: true })
  assert.equal(host.pending('browser:one')!.changed, true)
  context.mock.timers.tick(expiryMs - 1)
  assert.equal(host.pending('browser:one')!.id, id, 'the old expiry must not cancel the revised review')
  context.mock.timers.tick(1)
  assert.equal((await request as { code: string }).code, 'TRANSITION_CANCELLED')
  assert.equal(operations, 0)
  assert.equal(host.busy(), false)
})

await test('failed confirmation flush receives a fresh expiry without committing', async context => {
  context.mock.timers.enable({ apis: ['setTimeout'] })
  let flushes = 0, operations = 0
  const host = createWorkspaceTransitions({
    snapshot: async () => ({ fingerprint: 'same', drafts: 1, nativeDrafts: 0, accounts: 0 }),
    flush: async () => { if (++flushes === 2) throw Error('synthetic flush failure') },
    notify: () => {}
  })
  const request = host.request('browser:one', 'switch-library', async () => { operations++ })
  await settle()
  const id = host.pending('browser:one')!.id
  context.mock.timers.tick(expiryMs - 1)
  await assert.rejects(host.confirm('browser:one', id), /synthetic flush failure/)
  context.mock.timers.tick(expiryMs - 1)
  assert.equal(host.pending('browser:one')!.id, id, 'a failed flush leaves time to retry or cancel explicitly')
  context.mock.timers.tick(1)
  assert.equal((await request as { code: string }).code, 'TRANSITION_CANCELLED')
  assert.equal(operations, 0)
  assert.equal(host.busy(), false)
})

await test('idle review still expires without executing its operation', async context => {
  context.mock.timers.enable({ apis: ['setTimeout'] })
  let operations = 0
  const host = createWorkspaceTransitions({
    snapshot: async () => ({ fingerprint: 'same', drafts: 1, nativeDrafts: 0, accounts: 0 }),
    flush: async () => {}, notify: () => {}
  })
  const request = host.request('browser:one', 'switch-library', async () => { operations++ })
  await settle()
  context.mock.timers.tick(expiryMs - 1)
  assert.ok(host.pending('browser:one'))
  context.mock.timers.tick(1)
  assert.equal((await request as { code: string }).code, 'TRANSITION_CANCELLED')
  assert.equal(operations, 0)
  assert.equal(host.busy(), false)
})

await test('quitting is silent only when nothing is pending and no other window is connected', async () => {
  for (const [onlyClient, drafts, silent] of [[true, 0, true], [false, 0, false], [undefined, 0, false], [true, 1, false]] as const) {
    let quits = 0
    const host = createWorkspaceTransitions({
      snapshot: async () => ({ fingerprint: 'same', drafts, nativeDrafts: 0, accounts: 0, onlyClient }),
      flush: async () => {}, notify: () => {},
    })
    const operation = host.request('browser:one', 'quit', async () => { quits++ })
    await new Promise(resolve => setTimeout(resolve, 0))
    assert.equal(quits, silent ? 1 : 0)
    assert.equal(host.pending('browser:one') === null, silent)
    if (!silent) host.cancel('browser:one', host.pending('browser:one')!.id)
    await operation
  }
})

await test('a refused quit is explained unless its review is already on screen', async () => {
  const refuse = (message: string) => createWorkspaceTransitions({ snapshot: async () => ({ fingerprint: 'same', drafts: 1, nativeDrafts: 0, accounts: 0 }),
    flush: async () => { throw Error(message) }, notify: () => {} }).request('native:1', 'quit', async () => {}).then(() => '', quitRefusal)
  assert.match((await refuse('另一个界面未回应，暂未切库或退出。请回到该界面检查连接。'))!, /过一分钟再退出/)
  assert.equal(await refuse('另一界面仍有尚未保存的表单或笔记编辑，请先保存或取消编辑。'), '另一界面仍有尚未保存的表单或笔记编辑，请先保存或取消编辑。')
  assert.equal(await refuse('ENOENT: /private/path'), '有内容还没有处理完，请稍后再退出。')
  const host = createWorkspaceTransitions({ snapshot: async () => ({ fingerprint: 'same', drafts: 1, nativeDrafts: 0, accounts: 0 }), flush: async () => {}, notify: () => {} })
  const first = host.request('native:1', 'quit', async () => {})
  await new Promise(resolve => setTimeout(resolve, 0))
  assert.equal(await host.request('native:1', 'quit', async () => {}).then(() => '', quitRefusal), null)
  host.cancel('native:1', host.pending('native:1')!.id)
  await first
})

await test('the last library is remembered, except after the owner closes it', () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'dam-last-library-')), file = path.join(directory, 'last-library.json')
  try {
    const first = createLastLibrary(file)
    assert.equal(first.opensAtStart(), false)
    first.closed()
    assert.equal(fs.existsSync(file), false)
    first.opened('/libraries/one')
    assert.deepEqual([createLastLibrary(file).directory(), createLastLibrary(file).opensAtStart()], ['/libraries/one', true])
    assert.equal(fs.statSync(file).mode & 0o077, process.platform === 'win32' ? fs.statSync(file).mode & 0o077 : 0)
    first.closed()
    assert.deepEqual([createLastLibrary(file).directory(), createLastLibrary(file).opensAtStart()], ['/libraries/one', false])
    assert.deepEqual(fs.readdirSync(directory), ['last-library.json'])
    for (const damaged of ['{', '{"directory":"relative","open":true}', 'null']) {
      fs.writeFileSync(file, damaged)
      assert.equal(createLastLibrary(file).opensAtStart(), false)
    }
  } finally { fs.rmSync(directory, { recursive: true }) }
})

await test('a quit waits for the command whose file selection it just cancelled',async()=>{
  let cancelSelection!:()=>void
  const host=createWorkspaceTransitions({
    snapshot:async()=>({fingerprint:'same',drafts:0,nativeDrafts:0,accounts:0,onlyClient:true}),
    flush:async()=>{},notify:()=>{}
  })
  await host.settled()
  const opening=host.request('main','switch-library',()=>new Promise(resolve=>{cancelSelection=()=>resolve('cancelled')}))
  while(!host.applying())await new Promise(resolve=>setImmediate(resolve))
  await assert.rejects(host.request('main','quit',async()=>'quit'),/请先完成或取消/)
  let settled=false
  const quitting=host.settled().then(()=>{settled=true;return host.request('main','quit',async()=>'quit')})
  await new Promise(resolve=>setImmediate(resolve))
  assert.equal(settled,false)
  cancelSelection()
  assert.equal(await opening,'cancelled')
  assert.equal(await quitting,'quit')
})

await test('an open review does not hold a quit back to fire later',async()=>{
  const host=createWorkspaceTransitions({
    snapshot:async()=>({fingerprint:'same',drafts:1,nativeDrafts:0,accounts:0}),flush:async()=>{},notify:()=>{}
  })
  const switching=host.request('browser','switch-library',async()=>'switched')
  await host.settled()
  const open=host.pending('browser')!
  await assert.rejects(host.request('main','quit',async()=>'quit'),/请先完成或取消/)
  host.cancel('browser',open.id)
  await switching
})
