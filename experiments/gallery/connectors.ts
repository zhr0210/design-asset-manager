import { randomUUID, createHash } from 'node:crypto'
import { mkdirSync, copyFileSync } from 'node:fs'
import { openLab } from './launch.ts'
import { approve } from './review-driver.ts'
import { chromium } from 'playwright'
import { readFileSync, writeFileSync, mkdtempSync, rmSync, readdirSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { createServer } from 'node:http'
import { execFileSync } from 'node:child_process'
import assert from 'node:assert/strict'

const home = mkdtempSync(join(tmpdir(), 'gallery-connectors-'))
const cancelOnly = process.argv.includes('--cancel')
const interrupt = process.argv.includes('--interrupt')
let aborted = false
const lab = await openLab({
  dir: home,
  local: !cancelOnly && !interrupt && !process.argv.includes('--design'),
  infer: interrupt
    ? async () => '合成结果'
    : cancelOnly
      ? async (_, __, signal) =>
          new Promise((resolve) =>
            signal.addEventListener('abort', () => {
              aborted = true
              resolve('late')
            }),
          )
      : undefined,
})
const {
  host,
  pages: [desktop, web],
} = lab
const designClient = host.connect('design', [
  'search',
  'preview',
  'stage',
  'analyze',
  'receipt',
  'details',
  'copy',
])
const { ref } = (await designClient.search({ query: 'mist', mode: 'text' })).items[0]
const { png, sha } = await designClient.copy(ref)
const grant = randomUUID()
let url = '',
  proposal = '',
  answer = ''
const analysisLabel = '仅本机分析 · ' + (interrupt || cancelOnly ? '测试替身' : 'Qwen4')
const extensionClient = host.connect('browser-extension', ['stage', 'analyze', 'receipt'])
const server = createServer(async (req, res) => {
  if (req.method === 'POST') {
    try {
      if (req.headers['x-lab'] !== grant || req.headers.origin !== url.slice(0, -1) || req.url !== '/capture')
        throw Error()
      let body = ''
      for await (const chunk of req) {
        body += chunk
        if (body.length > 200000) throw Error()
      }
      const {
        method,
        args: [arg, requestId],
      } = JSON.parse(body)
      let result
      switch (method) {
        case 'stage':
          if (arg !== png) throw Error()
          result = await extensionClient.stage(arg, { source: url })
          break
        case 'discard':
          extensionClient.discard(arg)
          result = true
          break
        case 'start':
          result = extensionClient.start([arg], '图中的瓶身文字是什么？只回答英文单词。', true, requestId)
          break
        case 'cancel':
          extensionClient.cancel(arg)
          result = true
          break
        case 'status':
          result = extensionClient.status(arg)
          if (result.state === 'done') answer = result.output
          break
        case 'offer':
          proposal = extensionClient.offer(arg, requestId)
          result = extensionClient.receipt(proposal).state
          break
        case 'lookup':
          result = extensionClient.receipt(arg).state
          break
        default:
          throw Error()
      }
      return res.end(JSON.stringify(result))
    } catch {
      res.writeHead(400)
      return res.end()
    }
  }
  res.setHeader('Content-Type', 'text/html; charset=utf-8')
  res.end('<img alt="MIST" src="data:image/png;base64,' + png + '">')
})
try {
  if (process.argv.includes('--design')) {
    const input = join(home, 'copy.png'),
      output = join(home, 'result.png')
    writeFileSync(input, Buffer.from(png, 'base64'))
    execFileSync(
      '/Applications/Blender.app/Contents/MacOS/Blender',
      [
        '--background',
        '--factory-startup',
        '--disable-autoexec',
        '--python-exit-code',
        '1',
        '--python',
        resolve('edit.py'),
        '--',
        input,
        output,
      ],
      { timeout: 60000 },
    )
    const edited = readFileSync(output).toString('base64')
    const stage = await designClient.stage(edited, { parent: ref })
    const id = designClient.offer(stage)
    assert.equal(designClient.receipt(id).state, 'pending')
    await approve(desktop, /design.*另存派生图.*mist.png/, '来源 · ' + sha)
    assert.equal(designClient.receipt(id).state, 'committed')
    await web.reload()
    await web.getByRole('checkbox', { name: '勾选 派生.png' }).waitFor()
    const [derived] = (await designClient.search({ query: '派生' })).items
    assert.equal(derived.source, sha)
    const hash = (data: string) => createHash('sha256').update(Buffer.from(data, 'base64')).digest('hex')
    assert.equal(hash(png), sha)
    assert.equal(hash((await designClient.copy(ref)).png), sha)
    const changed = await designClient.preview(derived.ref)
    assert.notEqual(changed.sha, sha)
    console.log(
      JSON.stringify({
        blender: true,
        reviewed: true,
        peer: true,
        original: sha,
        derived: changed.sha,
        parent: derived.source,
      }),
    )
  } else {
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
    const address = server.address()
    if (!address || typeof address === 'string') throw Error()
    url = 'http://127.0.0.1:' + address.port + '/'
    const cache = join(homedir(), 'Library/Caches/ms-playwright')
    const chrome = join(
      cache,
      readdirSync(cache)
        .filter((x) => /^chromium-\d+$/.test(x))
        .sort()
        .at(-1)!,
      'chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing',
    )
    const extension = join(home, 'extension')
    mkdirSync(extension)
    copyFileSync('extension/manifest.json', join(extension, 'manifest.json'))
    writeFileSync(
      join(extension, 'capture.js'),
      'const GRANT=' +
        JSON.stringify(grant) +
        ', ANALYSIS_LABEL=' +
        JSON.stringify(analysisLabel) +
        ', LAB_ORIGIN=' +
        JSON.stringify(url.slice(0, -1)) +
        ';\n' +
        readFileSync('extension/capture.js', 'utf8'),
    )
    const context = await chromium.launchPersistentContext(join(home, 'chrome'), {
      executablePath: chrome,
      headless: true,
      args: ['--disable-extensions-except=' + extension, '--load-extension=' + extension],
    })
    try {
      const page = context.pages()[0]
      await page.goto(url)
      page.setDefaultTimeout(5000)
      await page.getByAltText('MIST').click()
      await page.getByText('已选入临时区').waitFor()
      await page.getByText(analysisLabel).click()
      if (interrupt) {
        const resume = Promise.withResolvers<void>()
        await page.getByText('提交收录提案').waitFor()
        await page.route(
          '**/capture',
          async (route) => {
            await resume.promise
            await route.continue()
          },
          { times: 1 },
        )
        await page.getByText('取消采集').click()
        try {
          assert.equal(await page.getByText('提交收录提案').count(), 0)
        } finally {
          resume.resolve()
        }
        await page.getByText('已取消').waitFor()
        await page.getByAltText('MIST').click()
        const dropStatus = async (route: import('playwright').Route) => {
          if (route.request().postDataJSON().method === 'status') return route.abort()
          await route.continue()
        }
        await page.route('**/capture', dropStatus)
        await page.getByText(analysisLabel).click()
        await page.getByText('核对任务').waitFor()
        await page.unroute('**/capture', dropStatus)
        await page.route('**/capture', (route) => route.abort(), { times: 1 })
        await page.getByText('取消采集').click()
        assert.equal(await page.getByText('核对任务').count(), 0)
        await page.getByText('重试取消').click()
        await page.getByText('已取消').waitFor()
        await page.getByAltText('MIST').click()
        await page.getByText(analysisLabel).click()
        await page.getByText('提交收录提案').waitFor()
        await page.route('**/capture', (route) => route.abort(), { times: 1 })
        await page.getByText('提交收录提案').click()
        await page.getByText('核对原提案').click()
        await page.getByText('未查到提案', { exact: false }).waitFor()
        assert.equal(host.inbox().length, 0)
        await page.route(
          '**/capture',
          async (route) => {
            await route.fetch()
            await route.abort()
          },
          { times: 1 },
        )
        await page.getByText('提交收录提案').click()
        await page.getByText('核对原提案').waitFor()
        await approve(web, /browser-extension.*收录.*采集.png/)
        for (const body of ['{}', '"unrecognized"']) {
          await page.route('**/capture', (r) => r.fulfill({ body }), { times: 1 })
          await page.getByText('核对原提案').click()
          await page.getByText('送审结果未知').waitFor()
          assert.equal(await page.getByText('提交收录提案').count(), 0)
        }
        await page.getByText('核对原提案').click()
        await page.getByText('已收录').waitFor()
        assert.equal((await designClient.search({ query: '' })).total, 7)
        console.log(
          JSON.stringify({
            discardLocked: true,
            interruptedCancelRecovered: true,
            lookupCreatesNothing: true,
            invalidReceiptRecoverable: true,
            verifiedCommit: true,
            total: 7,
          }),
        )
      } else if (cancelOnly) {
        await page.getByText('取消分析').click()
        await page.getByText('已取消', { exact: true }).waitFor()
        assert.ok(aborted)
        assert.equal(await page.getByText('提交收录提案').count(), 0)
        assert.equal((await designClient.search({ query: '' })).total, 6)
        console.log(JSON.stringify({ cancelled: true, aborted, total: 6 }))
      } else {
        await page.getByText('提交收录提案').waitFor({ timeout: 310000 })
        assert.ok(answer.trim())
        const discarded = answer
        await desktop.getByRole('button', { name: '设置', exact: true }).click()
        await desktop.getByText(/Qwen4-35B-A3B.*Splash.*搜索覆盖/).waitFor()
        await desktop.getByText('返回画廊').click()
        await page.getByText('取消采集').click()
        await page.getByText('已取消').waitFor()
        assert.equal((await designClient.search({ query: '' })).total, 6)
        await page.getByAltText('MIST').click()
        await page.getByText(analysisLabel).click()
        const release = Promise.withResolvers<void>()
        await page.route('**/capture', async (route) => {
          if (route.request().postDataJSON().method !== 'offer') return route.continue()
          const response = await route.fetch()
          await release.promise
          await route.fulfill({ response })
        })
        await page.getByText('提交收录提案').click({ timeout: 310000 })
        try {
          await page.getByText('正在送审').waitFor()
          assert.equal(await page.getByText('取消采集').count(), 0)
        } finally {
          release.resolve()
        }
        await page.getByText('待核对').waitFor()
        assert.equal((await designClient.search({ query: '' })).total, 6)
        assert.equal(extensionClient.receipt(proposal).state, 'pending')
        await approve(web, /browser-extension.*收录.*采集.png/, '来源 · ' + url)
        assert.equal(extensionClient.receipt(proposal).state, 'committed')
        await desktop.reload()
        await desktop.getByRole('checkbox', { name: '勾选 采集.png' }).waitFor()
        const [item] = (await designClient.search({ query: '采集', mode: 'text' })).items
        assert.equal(item.source, url)
        console.log(
          JSON.stringify({
            extension: true,
            lockedWhileOffering: true,
            reviewed: true,
            peer: true,
            discarded,
            temporary: answer,
            before: 6,
            after: (await designClient.search({ query: '' })).total,
            sourceVerified: true,
          }),
        )
      }
    } finally {
      await context.close()
    }
  }
} finally {
  if (server.listening) await new Promise<void>((done) => server.close(() => done()))
  await lab.close()
  rmSync(home, { recursive: true, force: true })
}
