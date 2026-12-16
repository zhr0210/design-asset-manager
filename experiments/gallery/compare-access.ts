import { openLab } from './launch.ts'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { serve } from './mcp.ts'
import { measurements } from './metrics.ts'
import { corpus, digest } from './corpus.ts'
import sharp from 'sharp'
import assert from 'node:assert/strict'

const expected = digest(
  await sharp(Buffer.from((await corpus())[1].preview, 'base64'))
    .raw()
    .toBuffer(),
)
const lab = await openLab()
const {
  host,
  pages: [, p],
} = lab
const { record, report } = measurements()
const click = (name: string) => p.getByRole('button', { name, exact: true }).click()
const verify = async (kind: string, get: () => Promise<string>) => {
  const start = performance.now()
  const png = await get()
  const pixels = await sharp(Buffer.from(png, 'base64')).raw().toBuffer()
  record(kind, 500, start)
  assert.equal(digest(pixels), expected)
}
try {
  p.setDefaultTimeout(5000)
  await p.getByRole('checkbox', { name: '勾选 mist.png' }).check()
  for (let i = 0; i < 3; i++) {
    await click('设置')
    if (!i) await p.getByText('插件与固定操作').click()
    await click('启用参考插件')
    await click('返回画廊')
    await p.getByRole('button', { name: '预览所选' }).waitFor()
    await verify('plugin', async () => {
      await click('预览所选')
      const img = p.getByRole('dialog').getByRole('img', { name: 'mist.png' })
      await img.waitFor()
      return (await img.getAttribute('src'))!.split(',')[1]
    })
    await click('关闭预览')
    await click('设置')
    await click('停用')
    await click('返回画廊')
    assert.equal(await p.getByRole('button', { name: '预览所选' }).count(), 0)

    const c = host.connect('design', ['search', 'preview'])
    const [{ ref }] = (await c.search({ query: 'mist.png' })).items
    await verify('connector', async () => (await c.preview(ref)).png)
    host.revoke('design')
    await assert.rejects(c.preview(ref), /EXPIRED/)

    const [a, b] = InMemoryTransport.createLinkedPair()
    const agent = new Client({ name: 'comparison', version: '1' })
    const server = await serve(host.connect('agent', ['search', 'preview']), b)
    try {
      await agent.connect(a)
      const result = await agent.callTool({ name: 'search', arguments: { query: 'mist.png' } })
      const hit = JSON.parse((result.content as { text: string }[])[0].text).items[0]
      const uri = 'dam://preview/' + hit.ref
      await verify('mcp', async () => {
        const [preview] = (await agent.readResource({ uri })).contents
        assert.ok('blob' in preview)
        return preview.blob
      })
      host.revoke('agent')
      await assert.rejects(agent.readResource({ uri }))
    } finally {
      await agent.close()
      await server.close()
    }
  }
  console.log(
    JSON.stringify({ previewPixels: expected, revocation: true, recovered: true, report: report() }, null, 2),
  )
} finally {
  await lab.close()
}
