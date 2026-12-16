import { openLab } from './launch.ts'
import { mkdirSync } from 'node:fs'
import { brief } from './corpus.ts'
import assert from 'node:assert/strict'
const dir = '../../.scratch/gallery'
mkdirSync(dir, { recursive: true })
const opened = performance.now()
const lab = await openLab({ local: true })
try {
  const [desktop, web] = lab.pages
  desktop.setDefaultTimeout(310000)
  web.setDefaultTimeout(8000)
  const external: string[] = []
  for (const page of lab.pages)
    page.on('request', (request) => {
      if (new URL(request.url()).origin !== new URL(page.url()).origin && !request.url().startsWith('data:'))
        external.push(new URL(request.url()).protocol)
    })
  const decoded = async (page: typeof web, selector: string) => {
    await page.waitForFunction(
      (selector) => {
        const images = Array.from(document.querySelectorAll<HTMLImageElement>(selector))
        return images.length && images.every((img) => img.complete && img.naturalWidth > 0)
      },
      selector,
      { timeout: 8000 },
    )
  }
  const input = desktop.getByRole('textbox', { name: '搜索素材' })
  await desktop.getByRole('checkbox').first().click({ trial: true })
  const firstInteractiveMs = performance.now() - opened
  await decoded(desktop, '#grid img')
  await desktop.screenshot({ animations: 'disabled', path: dir + '/gallery.png' })
  await input.fill(brief)
  const before = performance.now()
  await input.press('Enter')
  await desktop.getByText(/正在加载本机 EmbeddingGemma 2 索引/).waitFor({ timeout: 5000 })
  assert.ok(await lab.ready)
  await desktop.getByText(/图文 6\/6/).waitFor()
  await desktop.getByRole('checkbox', { name: '勾选 dew.png' }).first().click({ trial: true })
  const actionableMs = performance.now() - before
  assert.deepEqual(external, [])
  const hotMs = []
  for (const query of ['帆船与海鸥', '未确认灵感', brief]) {
    await input.fill(query)
    const time = performance.now()
    await input.press('Enter')
    await desktop.getByText(/图文 6\/6/).waitFor()
    if (query === brief)
      await desktop.getByRole('checkbox', { name: '勾选 dew.png' }).first().click({ trial: true })
    else await desktop.getByText(/无匹配/).waitFor()
    hotMs.push(performance.now() - time)
  }
  assert.equal(lab.metrics?.images, 6)
  assert.equal(lab.metrics?.texts, 4)
  assert.equal(lab.metrics?.starts, 1)
  const selectedAt = performance.now()
  for (const name of ['dew', 'mist'])
    await desktop
      .getByRole('checkbox', { name: '勾选 ' + name + '.png', exact: true })
      .first()
      .check()
  const selectMs = performance.now() - selectedAt
  await desktop.getByText('助手', { exact: true }).click()
  await desktop
    .getByRole('textbox', { name: '提问' })
    .fill('按顺序参考两张海报，只输出一句中文反推绘画提示词，不要附带额外说明。')
  await desktop.getByRole('button', { name: '确认发送' }).click({ trial: true })
  await decoded(desktop, '#attachments img')
  await desktop.screenshot({ animations: 'disabled', path: dir + '/local-before.png' })
  const start = performance.now()
  await desktop.getByText('确认发送').click()
  const stages = new Set<string>()
  let firstTextMs: number | undefined,
    longest = 0
  const review = desktop.getByText('送到检查器')
  while (!(await review.isVisible())) {
    const job = await desktop.locator('#job').innerText()
    if (/失败|未启动|未确认|未能确认/.test(job) || performance.now() - start > 310000)
      throw Error(job.slice(0, 70))
    const stage = job.split('\n')[0].replace(/ · [\d.]+s$/, '')
    if (stage.includes('…')) stages.add(stage)
    const partial = await desktop.locator('#job div').allTextContents()
    if (partial[0]) {
      firstTextMs ??= performance.now() - start
      longest = Math.max(longest, partial[0].length)
      if (partial[0].length >= 12 && !stages.has('已观察流式正文')) {
        await desktop.screenshot({ animations: 'disabled', path: dir + '/local-stream.png' })
        stages.add('已观察流式正文')
      }
    }
    await new Promise((done) => setTimeout(done, 100))
  }
  assert.ok(firstTextMs && stages.has('已观察流式正文'))
  await review.click()
  const inferenceMs = performance.now() - start
  const draft = await desktop.getByLabel('推演提示词').inputValue()
  assert.ok(draft.trim())
  await decoded(desktop, '.review-images img')
  await desktop.screenshot({ animations: 'disabled', path: dir + '/local-review.png' })
  await desktop.getByText('确认保存').click()
  await desktop.getByText('已保存', { exact: true }).waitFor()
  await web.reload()
  await web.getByText(draft, { exact: true }).waitFor()
  await web.getByText('提示词来源', { exact: true }).click()
  await web.getByText(/Qwen4-35B-A3B.*dew.png v1.*mist.png v1.*人工确认/).waitFor()
  await web.waitForFunction(() => {
    const details = document.querySelector('figcaption details[open]')
    const dock = document.querySelector('#dock')
    return details && dock && details.getBoundingClientRect().bottom < dock.getBoundingClientRect().top
  })
  await decoded(web, '#grid img')
  assert.deepEqual(external, [])
  await web.screenshot({ animations: 'disabled', path: dir + '/local-readback.png' })
  console.log(
    JSON.stringify(
      {
        actionableMs,
        firstInteractiveMs,
        hotMs,
        selectMs,
        encoder: lab.metrics,
        stages: [...stages],
        firstTextMs,
        longest,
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
