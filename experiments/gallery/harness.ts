import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
const agent = new Client({ name: 'gallery-harness', version: '1' })
const call = async (name: string, args: Record<string, unknown>) => {
  const result = await agent.callTool({ name, arguments: args })
  if (result.isError) throw Error(name)
  return JSON.parse((result.content as { text: string }[])[0].text)
}
try {
  await agent.connect(
    new StdioClientTransport({
      command: process.execPath,
      args: ['--import', 'tsx', 'stdio.ts', ...process.argv.slice(2)],
    }),
  )
  const tools = (await agent.listTools()).tools.map((t) => t.name)
  const { items } = await call('search', { query: '护肤' })
  const refs = items.map((a: { ref: string }) => a.ref)
  const { contents } = await agent.readResource({ uri: 'dam://preview/' + refs[0] })
  let output = '手动建议'
  if (tools.includes('start')) {
    const id = await call('start', {
      refs,
      question: '请根据这两张图片，用一句中文反推摄影提示词。',
      consent: true,
    })
    let job
    do {
      await new Promise((r) => setTimeout(r, 250))
      job = await call('status', { id })
    } while (job.state === 'running')
    if (job.state !== 'done') throw Error(job.state)
    output = job.output
  }
  const id = await call('propose', { ref: refs[0], companion: refs[1], prompt: output })
  console.log(
    JSON.stringify(
      {
        tools,
        images: refs.length,
        mime: contents[0].mimeType,
        output,
        receipt: await call('receipt', { id }),
      },
      null,
      2,
    ),
  )
} finally {
  await agent.close()
}
