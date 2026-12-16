import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { randomUUID } from 'node:crypto'
const agent = new Client({ name: 'gallery-harness', version: '1' })
const call = async (name: string, args: Record<string, unknown>) => {
  const result = await agent.callTool({ name, arguments: args })
  if (result.isError) throw Error(name)
  return JSON.parse((result.content as { text: string }[])[0].text)
}
try {
  await agent.connect(new StdioServerTransport(process.stdin, process.stdout))
  const tools = (await agent.listTools()).tools.map((t) => t.name)
  const { items } = await call('search', { query: '护肤', mode: 'text' })
  const refs = items.map((a: { ref: string }) => a.ref)
  assert.equal(refs.length, 2)
  const { contents } = await agent.readResource({ uri: 'dam://preview/' + refs[0] })
  assert.equal(contents[0].mimeType, 'image/png')
  let output = '手动建议'
  if (tools.includes('start')) {
    const id = randomUUID()
    assert.equal(
      await call('start', {
        refs,
        question: '请根据这两张图片，用一句中文反推摄影提示词。',
        consent: true,
        requestId: id,
      }),
      id,
    )
    let job
    do {
      await new Promise((r) => setTimeout(r, 250))
      job = await call('status', { id })
    } while (job.state === 'running')
    if (job.state !== 'done') throw Error(job.state)
    output = job.output
  }
  const id = await call('propose', { ref: refs[0], companion: refs[1], prompt: output })
  const before = await call('receipt', { id })
  assert.equal(before.state, 'pending')
  const reviewed = once(process, 'message')
  process.send!({ output })
  await reviewed
  const receipt = await call('receipt', { id })
  assert.equal(receipt.state, 'committed')
  process.send!({ tools, images: refs.length, mime: contents[0].mimeType, output, before, receipt })
} finally {
  await agent.close()
  process.stdin.destroy()
  process.disconnect()
}
