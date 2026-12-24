import assert from 'node:assert/strict'
import { setTimeout as wait } from 'node:timers/promises'
import { createAssistantModels } from '../src/main/assistant/assistant-models'
import { createAssistantSessions } from '../src/main/assistant/assistant-session'
import { localSplash } from '../src/main/assistant/splash-runtime'
import { createLocalAiDeviceSampler } from '../src/main/local-ai-resources/device-sampler'
import { createVisualAdmission } from '../src/main/visual-ai/visual-admission'
import { assistantFixture, command, owner, request } from './test-support/assistant'

const [profile, ...extra] = process.argv.slice(3)
if (!profile || extra.length) throw Error('SPLASH_PROFILE_REQUIRED')
const runtime = localSplash(profile)
if (!runtime || runtime.maxImages !== 2) throw Error('SPLASH_PAIR_REQUIRED')

const fixture = await assistantFixture()
const sampler = createLocalAiDeviceSampler()
const admission = createVisualAdmission({ memory: sampler.memory, devices: sampler.read })
const models = createAssistantModels({
  qualified: runtime,
  select: async () => null,
  device() { throw Error('SPLASH_UNEXPECTED_CATALOG') },
})
const sessions = createAssistantSessions({
  host: fixture.host, admission, platform: process.platform, runtime: models.runtime,
  changed() {},
  navigate() { throw Error('SPLASH_UNEXPECTED_NAVIGATION') },
})
const read = () => sessions.read(owner)!
const drain = () => void sessions.suspendAndDrain()
process.once('SIGINT', drain)
process.once('SIGTERM', drain)
try {
  await sampler.refresh()
  const { capability } = await sessions.open(owner, request)
  assert.equal(capability.ready, true)
  console.log('active', capability.engine, capability.maxImages, capability.tools)
  for (const cancel of [true, false]) {
    const start = performance.now()
    const question = cancel ? '写一篇一千字的颜色分析，分别描述两图。' :
      '仅回答两张图的主色，按第一张、第二张的顺序，用中文写出两种颜色，不要解释。'
    await sessions.act(owner, command(read(), { kind: 'send', question }))
    let stopped = false, last = ''
    for (;;) {
      const current = read()
      if (!current) throw Error('SPLASH_SESSION_CLOSED')
      if (last !== current.phase) {
        last = current.phase
        console.log(last, Math.round(performance.now() - start))
      }
      if (current.phase === 'failed') throw Error('SPLASH_SESSION_FAILED')
      if (current.phase === 'stopped' || current.phase === 'complete') break
      if (cancel && !stopped && current.phase === 'streaming') {
        stopped = true
        await sessions.act(owner, command(current, { kind: 'stop', replyId: current.reply!.id }))
      }
      if (performance.now() - start > 315000) throw Error('SPLASH_SESSION_TIMEOUT')
      await wait(50)
    }
    assert.equal(read().phase, cancel ? 'stopped' : 'complete')
    if (!cancel) assert.ok(/红[\s\S]*蓝/.test(read().reply!.text), 'unexpected color order')
    assert.equal(admission.resourceStatus().residentBytes, 0)
    console.log('ok', cancel ? 'cancel' : 'red-before-blue')
  }
} finally {
  process.off('SIGINT', drain)
  process.off('SIGTERM', drain)
  await sessions.suspendAndDrain()
  await sampler.stop()
  await fixture.sessions.suspendAndDrain()
}
