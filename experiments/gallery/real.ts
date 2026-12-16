import { openLab } from './launch.ts'
import { mkdirSync } from 'node:fs'
import { brief } from './corpus.ts'
import assert from 'node:assert/strict'
const dir = '../../.scratch/gallery'
mkdirSync(dir, { recursive: true })
const lab = await openLab({ local: true })
try {
  const [desktop, web] = lab.pages
  desktop.setDefaultTimeout(310000)
  web.setDefaultTimeout(8000)
  const external: string[] = []
  for (const page of lab.pages)
    page.on('request', (request) => {
      if (!request.url().startsWith(new URL(page.url()).origin + '/') && !request.url().startsWith('data:'))
        external.push(new URL(request.url()).protocol)
    })
  const input = desktop.getByRole('textbox', { name: '搜索素材' })
  await input.fill(brief)
  const before = performance.now()
  await input.press('Enter')
  await desktop.getByText(/图文 6\/6/).waitFor()
  await desktop.getByRole('checkbox', { name: '勾选 dew.png' }).first().click({ trial: true })
  const actionableMs = performance.now() - before
  assert.deepEqual(external, [])
  for (const name of ['dew', 'mist'])
    await desktop
      .getByRole('checkbox', { name: '勾选 ' + name + '.png', exact: true })
      .first()
      .check()
  const searchMs = performance.now() - before
  await desktop.getByText('助手', { exact: true }).click()
  await desktop
    .getByRole('textbox', { name: '提问' })
    .fill('按顺序描述两张海报，用一句中文反推提示词，只返回提示词。')
  await desktop.getByRole('button', { name: '确认发送' }).click({ trial: true })
  await desktop.screenshot({ path: dir + '/local-before.png' })
  const start = performance.now()
  await desktop.getByText('确认发送').click()
  await desktop.getByText('送到检查器').click()
  const inferenceMs = performance.now() - start
  const draft = await desktop.getByLabel('推演提示词').inputValue()
  assert.ok(draft.trim())
  await desktop.screenshot({ path: dir + '/local-review.png' })
  await desktop.getByText('确认保存').click()
  await desktop.getByText('已保存', { exact: true }).waitFor()
  await web.reload()
  await web.getByText(draft, { exact: true }).waitFor()
  await web.getByText('提示词来源', { exact: true }).click()
  await web.getByText(/Qwen4-35B-A3B.*dew.png v1.*mist.png v1.*人工确认/).waitFor()
  await web.screenshot({ path: dir + '/local-readback.png' })
  console.log(
    JSON.stringify(
      {
        actionableMs,
        searchMs,
        inferenceMs,
        draft,
        originVerified: true,
        peer: true,
        externalRequests: external.length,
      },
      null,
      2,
    ),
  )
} finally {
  await lab.close()
}
