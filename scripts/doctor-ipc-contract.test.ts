import assert from 'node:assert/strict'
import fs from 'node:fs'
import {
  CHANNEL_DOCTOR_CLEAR_LAST_REPORT,
  CHANNEL_DOCTOR_GET_LAST_REPORT,
  CHANNEL_DOCTOR_LIST_CHECKS,
  CHANNEL_DOCTOR_REPAIR_CHECK,
  CHANNEL_DOCTOR_RUN_ALL,
  CHANNEL_DOCTOR_RUN_CHECK,
  CHANNEL_DOCTOR_RUN_CHECKS
} from '../src/shared/contracts/doctor.contract'
import type { DoctorRunRequest } from '../src/shared/contracts/doctor.contract'
import { createWorkspaceClient } from '../src/shared/client/workspace-client'

assert.equal(CHANNEL_DOCTOR_RUN_ALL, 'doctor:runAll')
assert.equal(CHANNEL_DOCTOR_RUN_CHECKS, 'doctor:runChecks')
assert.equal(CHANNEL_DOCTOR_RUN_CHECK, 'doctor:runCheck')
assert.equal(CHANNEL_DOCTOR_REPAIR_CHECK, 'doctor:repairCheck')
assert.equal(CHANNEL_DOCTOR_GET_LAST_REPORT, 'doctor:getLastReport')
assert.equal(CHANNEL_DOCTOR_CLEAR_LAST_REPORT, 'doctor:clearLastReport')
assert.equal(CHANNEL_DOCTOR_LIST_CHECKS, 'doctor:listChecks')

const request: DoctorRunRequest = { checkIds: ['system', 'path'], timeoutMs: 1000 }
assert.deepEqual(request.checkIds, ['system', 'path'])

const calls: Array<{ channel: string; args: unknown[] }> = []
const client = createWorkspaceClient({
  nativeFiles: true,
  invoke: async (channel, ...args) => {
    calls.push({ channel, args })
    return { success: true }
  },
  on() {},
  removeListener() {}
})

assert.equal(Object.isFrozen(client), true)
assert.equal('invoke' in client, false)
assert.equal('on' in client, false)
assert.equal('removeListener' in client, false)
assert.equal('ipcRenderer' in client, false)
assert.equal('transport' in client, false)

assert.deepEqual(Object.keys(client.doctor).sort(), [
  'clearLastReport',
  'getLastReport',
  'listChecks',
  'repairCheck',
  'runAll',
  'runCheck',
  'runChecks'
])
assert.equal('invoke' in client.doctor, false)

await client.doctor.runAll()
await client.doctor.runAll(request)
await client.doctor.runChecks(['system', 'path'], { timeoutMs: 1500 })
await client.doctor.runCheck('path', { timeoutMs: 2000 })
await client.doctor.repairCheck('path', { timeoutMs: 2500 })
await client.doctor.getLastReport()
await client.doctor.clearLastReport()
await client.doctor.listChecks()

assert.deepEqual(calls, [
  { channel: CHANNEL_DOCTOR_RUN_ALL, args: [undefined] },
  { channel: CHANNEL_DOCTOR_RUN_ALL, args: [{ checkIds: ['system', 'path'], timeoutMs: 1000 }] },
  { channel: CHANNEL_DOCTOR_RUN_CHECKS, args: [{ timeoutMs: 1500, checkIds: ['system', 'path'] }] },
  { channel: CHANNEL_DOCTOR_RUN_CHECK, args: [{ timeoutMs: 2000, checkId: 'path' }] },
  { channel: CHANNEL_DOCTOR_REPAIR_CHECK, args: [{ timeoutMs: 2500, checkId: 'path' }] },
  { channel: CHANNEL_DOCTOR_GET_LAST_REPORT, args: [] },
  { channel: CHANNEL_DOCTOR_CLEAR_LAST_REPORT, args: [] },
  { channel: CHANNEL_DOCTOR_LIST_CHECKS, args: [] }
])

const preloadSource = fs.readFileSync('src/preload/index.ts', 'utf8')
assert.match(preloadSource, /import \{ createWorkspaceClient \} from '\.\.\/shared\/client\/workspace-client'/)
assert.match(preloadSource, /const client = createWorkspaceClient\(\{/)
assert.match(preloadSource, /contextBridge\.exposeInMainWorld\('damClient', client\)/)
assert.equal((preloadSource.match(/contextBridge\.exposeInMainWorld\(/g) ?? []).length, 1)
assert.doesNotMatch(preloadSource, /contextBridge\.exposeInMainWorld\([^)]*ipcRenderer/)

const contractSource = fs.readFileSync('src/shared/contracts/doctor.contract.ts', 'utf8')
assert.match(contractSource, /import type \{ DoctorCheckResult, DoctorReport \}/)
assert.doesNotMatch(contractSource, /interface\s+DoctorReport/)
