import { fork } from 'node:child_process'
import { once } from 'node:events'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { openLab } from './launch.ts'
import { serveAgent } from './stdio.ts'
import { approve } from './review-driver.ts'
import assert from 'node:assert/strict'

const local = process.argv.includes('--local')
const lab = await openLab({ local })
const child = fork('agent.ts', [], {
  execArgv: ['--import', 'tsx'],
  stdio: ['pipe', 'pipe', 'inherit', 'ipc'],
  env: { PATH: process.env.PATH },
})
const exit = once(child, 'exit')
const signal = AbortSignal.timeout(330000)
const message = () =>
  Promise.race([
    once(child, 'message', { signal }),
    exit.then(() => {
      throw Error('agent exited early')
    }),
  ])
try {
  const pending = message()
  const server = await serveAgent(lab.host, local, new StdioServerTransport(child.stdout!, child.stdin!))
  try {
    const [{ output }] = await pending
    const [desktop, web] = lab.pages
    await approve(desktop, /stdio.*推演提示词.*dew.png/, output)
    await web.reload()
    await web.getByText(output, { exact: true }).waitFor()
    const finished = message()
    child.send('checked')
    const [result] = await finished
    assert.equal((await exit)[0], 0)
    console.log(JSON.stringify({ ...result, peer: true }, null, 2))
  } finally {
    await server.close()
  }
} finally {
  if (child.exitCode === null && child.signalCode === null) child.kill()
  await exit
  await lab.close()
}
