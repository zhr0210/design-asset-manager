import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createVisualAdmission } from '../src/main/visual-ai/visual-admission'
const material = () =>
  createVisualAdmission({
    memory: () => ({ free: 24 * 1024 ** 3, total: 32 * 1024 ** 3 }),
    codec: async bytes => ({ jpeg: bytes, pixels: 1, additionalRss: 0 }),
  })
await test('the whole ordered selection needs one reviewed foreground slot and no reusable image cache', async () => {
  const admission = material(),
    signal = new AbortController().signal
  const lease = admission.open('assistant', { sessionToken: 's', leaseIdentity: 'l' })
  try {
    await lease.prepare('july', async () => Uint8Array.of(7))
    await lease.prepare('june', async () => Uint8Array.of(6))
    assert.equal(
      typeof lease.withImages,
      'function',
      'the existing single-image executor cannot preserve a confirmed pair',
    )
    await assert.rejects(
      lease.withImages(['july', 'june'], signal, async () => 0),
      /REVIEW/,
    )
    lease.consume()
    for (const ids of [[], ['july'], ['july', 'other'], ['june', 'june'], ['june', 'july']]) {
      await assert.rejects(
        lease.withImages(ids, signal, async () => assert.fail('wrong scope')),
        /VISUAL_ASSET/,
      )
    }
    const result = await lease.withImages(['july', 'june'], signal, async (images, controller) => {
      assert.equal(admission.resourceStatus().requests, 1)
      assert.equal(controller.aborted, false)
      return images.map(j => j[0])
    })
    assert.deepEqual(result, [7, 6])
    assert.equal(admission.resourceStatus().requests, 0)
    assert.equal(admission.resourceStatus().preparedCache.entries, 0)
  } finally {
    lease.dispose()
  }
  assert.equal(admission.resourceStatus().materialBytes, 0)
})
await test('clearing an assistant request interrupts the runtime without returning its budget before exit', async () => {
  const admission = material(),
    lease = admission.open('assistant', { sessionToken: 's', leaseIdentity: 'l' })
  await lease.prepare('poster', async () => Uint8Array.of(7))
  lease.consume()
  try {
    await assert.rejects(
      lease.withImages(['poster'], new AbortController().signal, async (_images, signal) => {
        lease.dispose()
        assert.equal(signal.aborted, true)
        assert.equal(admission.resourceStatus().requests, 1)
        assert.ok(admission.resourceStatus().materialBytes > 0)
        return 'late response'
      }),
      /abort/i,
    )
  } finally {
    lease.dispose()
  }
  assert.equal(admission.resourceStatus().requests, 0)
  assert.equal(admission.resourceStatus().materialBytes, 0)
})
