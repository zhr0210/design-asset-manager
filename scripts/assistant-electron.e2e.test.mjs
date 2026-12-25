import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { once } from 'node:events'
import { createHash } from 'node:crypto'
import fs from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { _electron, chromium } from 'playwright'
import sharp from 'sharp'
import { stageApplication } from './test-support/stage-application.mjs'

const repo = dirname(dirname(fileURLToPath(import.meta.url)))
const run = promisify(execFile)
const role = (p, kind, name) => p.getByRole(kind, { name, exact: true })
const btn = (p, name) => role(p, 'button', name)
const shown = t => t.waitFor({ state: 'visible' })
const hidden = t => t.waitFor({ state: 'hidden' })
const digest = async file =>
  createHash('sha256')
    .update(await fs.readFile(file))
    .digest('hex')
async function buildOnlyForTest(app, env) {
  const inputs = await stageApplication(repo, app)
  const dir = join(app, 'src/main/assistant'),
    module = join(dir, 'assistant-workspace.ts')
  await fs.rename(module, join(dir, 'assistant-workspace-real.ts'))
  await fs.copyFile(
    join(repo, 'scripts/test-support/assistant-controlled.mjs'),
    join(dir, 'assistant-controlled.mjs'),
  )
  await fs.writeFile(
    module,
    `
 import {createAssistantWorkspace as compose} from './assistant-workspace-real'
 import {controlledAssistant} from './assistant-controlled.mjs'
 export const createAssistantWorkspace = options => controlledAssistant(compose,options)
 `,
    { flag: 'wx' },
  )
  const result = await run('npm', ['run', 'build'], {
    cwd: app,
    timeout: 240000,
    maxBuffer: 4 * 1024 * 1024,
    env: { ...env, npm_config_offline: 'true' },
  })
  const id = result.stdout.match(/"buildId":"(dam-[a-f0-9]{16})"/)?.[1]
  assert.ok(id)
  return { inputs, id }
}

await test(
  'controlled local model only in a disposable test build, using both workspace entry points',
  { timeout: 360000 },
  async t => {
    const root = await fs.realpath(await fs.mkdtemp(join(tmpdir(), 'dam-isolated-assistant-')))
    const candidate = join(root, 'app'),
      home = join(root, 'home'),
      profile = join(root, 'profile')
    const evidence = join(root, 'evidence'),
      library = join(root, 'library')
    let app, browser, localOrigin
    let previews = 0
    const env = {
      HOME: home,
      USERPROFILE: home,
      XDG_CACHE_HOME: join(home, '.cache'),
      XDG_CONFIG_HOME: join(home, '.config'),
      PATH: process.env.PATH,
      LANG: 'en_US.UTF-8',
      TMPDIR: tmpdir(),
      TEMP: tmpdir(),
      TMP: tmpdir(),
    }
    const errors = []
    const diagnostics = []
    let listenerWarnings = 0
    const trace = text =>
      diagnostics.push(
        step +
          ' ' +
          text
            .replace(/https?:\S+|\/[^ ]{6,}/g, '<local>')
            .replace(/\s+/g, ' ')
            .slice(0, 115),
      )
    let step = 'prepare'
    const begin = label => {
      step = label
      console.log('Controlled assistant:', label)
    }
    const watch = page => {
      page.setDefaultTimeout(12000)
      page.on('pageerror', e => {
        trace(e.message)
        errors.push('renderer error')
      })
      page.on('console', msg => {
        if (msg.type() === 'error' || msg.type() === 'warning') trace(msg.text())
      })
      page.on('response', res => {
        if (res.status() < 400) return
        const path = new URL(res.url()).pathname
        trace(
          'Response ' +
            res.status() +
            ' ' +
            (path === '/api/command' ? res.request().postDataJSON()?.command : res.request().resourceType()),
        )
      })
      page.on('request', req => {
        const url = new URL(req.url())
        if (url.protocol === 'dam-preview:' && url.host === 'preview') {
          previews++
          return
        }
        if (!['data:', 'file:', 'blob:', 'devtools:'].includes(url.protocol) && url.origin !== localOrigin)
          errors.push('unexpected request ' + url.protocol)
      })
      return page
    }
    const events = async () => {
      const lines = await fs.readFile(join(profile, 'assistant-test-events.jsonl'), 'utf8').catch(e => {
        if (e.code !== 'ENOENT') throw e
        return ''
      })
      return lines
        .trim()
        .split('\n')
        .filter(Boolean)
        .map(line => JSON.parse(line))
    }
    try {
      for (const path of [candidate, home, profile, evidence, library]) await fs.mkdir(path)
      const sources = [join(root, 'coral.png'), join(root, 'ocean.png')]
      for (const [i, path] of sources.entries())
        await sharp({ create: { width: 160, height: 190, channels: 3, background: i ? '#193579' : '#ac2619' } })
          .png()
          .toFile(path)
      const original = await Promise.all(sources.map(digest))
      const build = await buildOnlyForTest(candidate, env)
      begin('Test build ' + build.id + ' (controlled runtime) from ' + build.inputs)
      const config = {
        rootDirectory: root,
        profileDirectory: profile,
        libraryDirectory: library,
        evidenceDirectory: evidence,
        sourceSelections: [sources],
        controlledResources: true,
      }
      app = await _electron.launch({
        args: [candidate, '--dam-active-library-synthetic-e2e', '--user-data-dir=' + profile],
        cwd: candidate,
        env: { ...env, NODE_ENV: 'test', DAM_ACTIVE_LIBRARY_SYNTHETIC_E2E: JSON.stringify(config) },
      })
      app.process().stderr.on('data', chunk => {
        if (String(chunk).includes('MaxListenersExceededWarning')) listenerWarnings++
        trace(String(chunk))
      })
      const processExit = once(app.process(), 'exit')
      assert.ok(
        (
          await app.evaluate(({ app }) =>
            ['userData', 'sessionData', 'logs', 'crashDumps'].map(p => app.getPath(p)),
          )
        ).every(p => p.startsWith(root + '/')),
      )
      const desktop = watch(await app.firstWindow())
      await shown(btn(desktop, '创建素材库'))
      begin('Connect a fresh browser')
      await role(desktop, 'link', '打开设置').click()
      await btn(desktop, '连接其他软件').click()
      await btn(desktop, '准备浏览器入口').click()
      const entry = await role(desktop, 'textbox', '本机浏览器启动地址').inputValue()
      assert.ok(/^http:\/\/127\.0\.0\.1:\d+\/launch$/.test(entry))
      localOrigin = new URL(entry).origin
      browser = await chromium.launch({ headless: true, env })
      const web = watch(await browser.newPage({ viewport: { width: 1440, height: 900 }, locale: 'zh-CN' }))
      await web.goto(entry, { waitUntil: 'domcontentloaded' })
      await shown(btn(web, '创建素材库'))
      await role(desktop, 'link', '返回素材工作区').click()
      begin('Import two fixtures once')
      await btn(desktop, '创建素材库').click()
      await btn(desktop, '确认创建并打开').click()
      const manager = role(desktop, 'dialog', '资料库管理')
      const empty = btn(role(desktop, 'region', '素材库为空'), '添加素材')
      await empty.click()
      await btn(manager, '添加素材').click()
      await btn(desktop, '确认复制并收录').click()
      await shown(btn(desktop, '查看 coral'))
      if (await manager.isVisible()) await btn(manager, '关闭资料库管理').click()
      begin('Check both orders')
      const check = async (page, names) => {
        for (const title of names) await role(page, 'checkbox', '选择 ' + title).press('Space')
      }
      await check(desktop, ['coral', 'ocean'])
      await btn(web, '重新查询').click()
      await check(web, ['ocean', 'coral'])
      assert.deepEqual(await events(), [])
      begin('Attach the two sets')
      const opening = app.waitForEvent('window', { timeout: 15000 })
      await btn(desktop, '附到本机助手').click()
      await btn(role(desktop, 'dialog', '本机助手'), '在独立窗口打开').click()
      const floating = watch(await opening)
      const panel = page => role(page, 'dialog', '本机助手')
      const openAssistant = async page => {
        if (!(await panel(page).isVisible())) await btn(page, '打开本机助手').click()
        await shown(panel(page))
      }
      const question = page => role(panel(page), 'textbox', '提问')
      const send = async (page, text) => {
        await question(page).fill(text)
        await btn(page, '发送问题').click()
      }
      await openAssistant(web)
      for (const page of [floating, web]) {
        await shown(panel(page).getByText(/合成测试/))
        assert.equal(await panel(page).getByRole('listitem').count(), 2)
      }
      begin('Run first stream and queue the other owner, then stop')
      const loadGate = join(profile, 'assistant-load-gate')
      await fs.writeFile(loadGate, 'hold')
      await send(floating, '停在这里，核对两张图片')
      await shown(panel(floating).getByText(/正在加载/))
      await fs.rm(loadGate, { force: true })
      await shown(panel(floating).getByText(/图一为暖色/))
      await send(web, '对比冷暖')
      await shown(panel(web).getByText(/已排队/))
      assert.deepEqual(await events(), [{ event: 'started', order: ['暖色', '冷色'] }])
      await btn(floating, '停止分析').click()
      await shown(panel(floating).getByText(/已停止/))
      assert.equal(await question(floating).inputValue(), '停在这里，核对两张图片')
      await shown(panel(web).getByText(/图一为冷色，图二为暖色/))
      assert.match(await panel(web).innerText(), /图一为冷色，图二为暖色/)
      assert.doesNotMatch(await panel(floating).innerText(), /撤销后到达/)
      assert.deepEqual(
        (await events()).map(row => row.event),
        ['started', 'late-refused', 'closed', 'started', 'closed'],
      )
      begin('Locate against the frozen order after moving the attached picture')
      await btn(web, '前移图 2').click()
      await shown(panel(web).getByRole('listitem').first().getByText('coral'))
      await btn(web, '定位图 1 · ocean').click()
      await shown(panel(web))
      await shown(btn(web, '关闭素材详情'))
      await btn(web, '关闭素材详情').click()
      await btn(web, '取消选择').click()
      begin('Save reviewed creative prompt in browser, read back in desktop, and resolve concurrent conflict')
      await openAssistant(web)
      await btn(web, '送到检查器核对').click()
      const webReview = role(web, 'region', '助手建议的提示词')
      const webInput = role(webReview, 'textbox', '助手建议的提示词草稿')
      await shown(webInput)
      assert.equal(await webInput.inputValue(), '暖色的错层几何封面')
      assert.match(await webReview.innerText(), /来自本机助手/)
      assert.doesNotMatch(await webReview.innerText(), /Qwen4-35B-A3B/)
      assert.match(await webReview.innerText(), /受控演练/)
      const webConsent = webReview.getByRole('checkbox', { name: /备份.*升级/ })
      assert.equal(await webConsent.isChecked(), false)
      assert.equal(await btn(web, '确认保存助手建议的提示词').isDisabled(), true)
      await webInput.fill('浏览器端确认的暖色封面')
      await webConsent.check()
      await btn(web, '确认保存助手建议的提示词').click()
      await hidden(webInput)
      assert.match(await webReview.innerText(), /浏览器端确认的暖色封面/)
      assert.match(await webReview.innerText(), /已保存/)
      await btn(desktop, '查看 coral').click()
      const desktopReview = role(desktop, 'region', '助手建议的提示词')
      await desktopReview.locator('summary').click()
      await shown(desktopReview.getByText('浏览器端确认的暖色封面', { exact: true }))
      assert.match(await desktopReview.innerText(), /已保存/)
      const desktopIdea = role(desktop, 'region', '修改建议')
      await desktopIdea.locator('summary').click()
      await shown(desktopIdea.getByText(/还没有建议/))
      await btn(desktop, '修订助手建议的提示词').click()
      const desktopInput = role(desktopReview, 'textbox', '助手建议的提示词草稿')
      await desktopInput.fill('桌面端冲突后保留的封面')
      begin('Reopen notebook without acquiring the inspector draft')
      for (let pass = 0; pass < 3; pass++) {
        await btn(desktop, '图片笔记').click()
        const focus = role(desktop, 'dialog', '图片笔记')
        await shown(focus)
        assert.equal(await focus.getByRole('region',{name:'助手建议的提示词'}).count(),0)
        await btn(focus, '关闭图片笔记').click()
        await hidden(focus)
        assert.equal(await desktopInput.inputValue(), '桌面端冲突后保留的封面')
      }
      begin('Reconcile two edits after closing notebook')
      await btn(web, '修订助手建议的提示词').click()
      await webInput.fill('浏览器端先保存的版本')
      await btn(web, '确认保存助手建议的提示词').click()
      await hidden(webInput)
      await shown(webReview.getByText('浏览器端先保存的版本', { exact: true }))
      await btn(desktop, '确认保存助手建议的提示词').click()
      await shown(desktopReview.getByText('浏览器端先保存的版本', { exact: true }))
      assert.equal(await desktopInput.inputValue(), '桌面端冲突后保留的封面')
      assert.equal(await btn(desktop, '确认保存助手建议的提示词').isDisabled(), true)
      await btn(desktop, '保留输入，继续编辑').click()
      await btn(desktop, '确认保存助手建议的提示词').click()
      await hidden(desktopInput)
      await shown(desktopReview.getByText('桌面端冲突后保留的封面', { exact: true }))
      await btn(web, '重新读取助手建议的提示词').click()
      await shown(webReview.getByText('桌面端冲突后保留的封面', { exact: true }))
      await btn(desktop, '关闭素材详情').click()
      await btn(web, '关闭素材详情').click()
      begin('Recoverable trash invalidates active and completed answers')
      await send(floating, '停在这里，撤回所选图片')
      await shown(panel(floating).getByText(/图一为暖色/))
      await btn(web, '查看 coral').click()
      await btn(web, '移到回收站').click()
      await btn(web, '确认移到回收站').click()
      await hidden(btn(web, '确认移到回收站'))
      await shown(panel(floating).getByRole('alert'))
      assert.equal(await btn(floating, '发送问题').isDisabled(), true)
      // Earlier answers stay as history; the withdrawn picture must not add anything after its question.
      assert.doesNotMatch((await panel(floating).innerText()).split('撤回所选图片').at(-1), /图一为暖色|撤销后到达/)
      await openAssistant(web)
      await shown(panel(web).getByRole('alert'))
      assert.equal(await btn(web, '送到检查器核对').count(), 0)
      await btn(web, '收起助手').click()
      begin('Closing the library cancels another request before reopening')
      await btn(floating, '移除图 1').click()
      await hidden(panel(floating).getByRole('listitem').nth(1))
      await send(floating, '停在这里，等待关闭')
      await shown(panel(floating).getByText(/图一为冷色/))
      begin('Close with running request')
      await role(desktop, 'link', '资料库管理').click()
      await btn(desktop, '关闭素材库').click()
      await shown(btn(desktop, '重新打开上次素材库'))
      assert.ok(floating.isClosed())
      begin('Reopen')
      await btn(desktop, '重新打开上次素材库').click()
      await shown(btn(web, '查看 ocean'))
      await openAssistant(web)
      await shown(question(web))
      assert.equal(await question(web).inputValue(), '')
      assert.equal(await panel(web).getByRole('listitem').count(), 0)
      assert.doesNotMatch(await panel(web).innerText(), /撤销后到达|图一为/)
      await btn(web, '收起助手').click()
      assert.deepEqual(
        (await events()).map(row => row.event),
        [
          'started',
          'late-refused',
          'closed',
          'started',
          'closed',
          'started',
          'late-refused',
          'closed',
          'started',
          'late-refused',
          'closed',
        ],
      )
      assert.deepEqual(await Promise.all(sources.map(digest)), original)
      t.diagnostic('Desktop local preview requests: ' + previews)
      t.diagnostic(
        'Transition diagnostics: ' +
          [...new Set(diagnostics.filter(line => /handler|Store|status of/.test(line)))].join(' | '),
      )
      assert.deepEqual(errors, [])
      assert.deepEqual(
        diagnostics.filter(line => /handler for|Store.*Failed to load|Response [45]/.test(line)),
        [],
      )
      begin('Exit normally with no pending work')
      await role(web, 'link', '打开设置').click()
      await btn(web, '关于与帮助').click()
      await btn(web, '退出整个 DAM').click()
      await btn(web, '保留草稿并退出 DAM').click()
      assert.equal((await processExit)[0], 0)
      app = null
      assert.equal(listenerWarnings, 0)
    } catch (err) {
      t.diagnostic('First divergence: ' + step)
      for (const d of [...new Set(diagnostics)].slice(-15)) t.diagnostic(d)
      for (const page of [...(app?.windows() ?? []), ...(browser?.contexts().flatMap(c => c.pages()) ?? [])]) {
        if (page.isClosed()) continue
        const messages = await page
          .locator('body')
          .innerText({ timeout: 900 })
          .catch(() => '')
        t.diagnostic(
          messages
            .replace(/https?:\S+|\/[^ ]{6,}/g, '<local>')
            .replace(/\s+/g, ' ')
            .slice(-510),
        )
      }
      throw err
    } finally {
      await browser?.close()
      if (app) {
        const child = app.process()
        if (child.exitCode === null && child.signalCode === null) {
          const exited = once(child, 'exit')
          child.kill('SIGTERM')
          const force = setTimeout(() => {
            if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL')
          }, 4000)
          try {
            await exited
          } finally {
            clearTimeout(force)
          }
        }
      }
      await fs.rm(root, { recursive: true, force: true })
    }
  },
)
