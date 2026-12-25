#!/usr/bin/env node
import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { once } from 'node:events'
import fs from 'node:fs/promises'
import { release } from 'node:os'
import { basename, join, dirname, relative } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { extractFile } from '@electron/asar'
import electron from 'electron'
import { _electron, chromium } from 'playwright'
import sharp from 'sharp'
import { verifyOrganization } from '../../../scripts/verify-organization-path.mjs'
import { verifyVectorPath } from '../../../scripts/verify-vector-path.mjs'
import {stageApplication} from '../../../scripts/test-support/stage-application.mjs'
import {verifyAssistant} from '../../../scripts/verify-assistant-path.mjs'
import { verifyMotion } from '../../../scripts/verify-motion-path.mjs'
import { verifyTidal } from '../../../scripts/verify-tidal-path.mjs'

const run = promisify(execFile)
const repo = fileURLToPath(new URL('../../../', import.meta.url))
const mode = process.argv[2]
const flags = process.argv.slice(3)
const idle = flags.at(-1) === '--idle-20m'
if (idle) flags.pop()
const packaged = flags[0] === '--installed'
const [, application, expectedDigest] = flags
const tidal = mode === 'tidal' || mode === 'tidal-web'
if ((idle && !tidal) || (packaged ? flags.length !== 3 || !/^\/.*\.app$/.test(application) ||
    !/^[a-f0-9]{64}$/.test(expectedDigest) : flags.length > 0) || !['doctor', 'navigation', 'reconnect', 'intake', 'search', 'notes', 'caption', 'all', 'tidal', 'tidal-web', 'assistant', 'motion', 'vector', 'organization', 'transcription', 'background', 'welcome'].includes(mode)) {
  console.error('Usage: verify.mjs doctor|navigation|reconnect|intake|search|notes|caption|all|tidal|tidal-web|assistant|motion|vector|organization|transcription|background|welcome [--installed /absolute/DAM.app ASAR_SHA256] [--idle-20m]')
  process.exit(2)
}
if (process.platform !== 'darwin' || process.env.PWDEBUG || process.env.DEBUG) {
  console.error('Use a macOS GUI session with DEBUG and PWDEBUG unset.')
  process.exit(2)
}

const base = join(repo, '.scratch', 'verify-dam')
await fs.mkdir(base, { recursive: true })
if (await fs.realpath(base) !== base) throw Error('Evidence directory must be local, without symlinks')
const evidence = await fs.mkdtemp(join(base, mode + '-'))
console.log('Evidence', relative(repo, evidence))
const root = await fs.realpath(await fs.mkdtemp('/tmp/dam-verify-'))
const candidate = join(root, 'app')
const archive = packaged ? join(application,'Contents/Resources/app.asar') : null
const binary = packaged ? join(application,'Contents/MacOS/Design Asset Manager') : electron
const profile = join(root, 'profile')
const home = join(root, 'home')
const temp = join(root, 'tmp')
const library = join(home, 'library')
const sources = join(home, 'sources')
const env = {
  PATH: process.env.PATH, LANG: 'en_US.UTF-8', HOME: home, USERPROFILE: home, CFFIXED_USER_HOME: join(root, 'preferences'),
  XDG_CONFIG_HOME: join(home, '.config'), XDG_CACHE_HOME: join(home, '.cache'),
  TMPDIR: temp, TEMP: temp, TMP: temp,
}
const report = {
  mode, started: new Date().toISOString(), system: [process.platform, release(), process.arch],
  node: process.version, checks: [], evidence: [], cleanup: {}, pageErrors: 0, foreignRequests: 0,
}
let app, host, exited, browser, desktop, web, receipt, stopped, step = 'prepare'
const role = (scope, kind, name) => scope.getByRole(kind, { name, exact: true })
const button = (scope, name) => role(scope, 'button', name)
const region = (page, name) => role(page, 'region', name)
const link = (page, name) => role(page, 'link', name)
const textbox = (page, name) => role(page, 'textbox', name)
const visible = locator => locator.waitFor({ state: 'visible' })
const hidden = locator => locator.waitFor({ state: 'hidden' })
const exact = (scope, text) => scope.getByText(text, { exact: true })
const surface = page => page === desktop ? 'desktop' : page === web ? 'browser' : mode === 'reconnect' ? 'prior-browser' : 'assistant'
const hash = bytes => createHash('sha256').update(bytes).digest('hex')
const digest = async path => hash(await fs.readFile(path))
const transcriptionFile=join(repo,'scripts','verify-transcription-path.mjs')
const backgroundFile=join(repo,'scripts','verify-background-path.mjs')
const organizationFile=join(repo,'scripts','verify-organization-path.mjs')
const vectorFiles=['verify-vector-path.mjs','test-support/vector-editor.mjs','test-support/vector-fixtures.mjs'].map(name=>join(repo,'scripts',name))
const vectorInputs=async()=>Promise.all(vectorFiles.map(digest))
const stagingFile=join(repo,'scripts/test-support/stage-application.mjs')
const assistantFile=join(repo,'scripts/verify-assistant-path.mjs')
const contrastFile = join(repo, 'scripts/test-support/text-contrast.mjs')
const motionFile = join(repo, 'scripts/verify-motion-path.mjs')
const tidalFile = join(repo, 'scripts/verify-tidal-path.mjs')
const json = async path => JSON.parse(await fs.readFile(path, 'utf8'))
const alive = () => host && host.exitCode === null && host.signalCode === null
const swatches = {
  'tidal-june.png': [35, 138, 168],
  'tidal-july.jpg': [50, 114, 186],
  'ember.webp': [211, 86, 52],
  'meadow.png': [101, 171, 104],
}
const names = Object.keys(swatches)
const titles = names.map(name => name.split('.')[0])
const caption = '珊瑚潮汐 Blueharbor'
const discarded = 'Discardedharbor'
const selected = feature => mode === feature || mode === 'all'

function requireThat(ok, reason) {
  if (!ok) throw Error(reason)
}
function record(action, details = {}) {
  report.checks.push({ at: new Date().toISOString(), action, ...details })
}
function begin(action) {
  if (stopped) throw Error(stopped)
  step = action
  console.log(action)
  record(action)
}
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => { stopped = signal })

async function proof(page, label) {
  const snapshot = await page.locator('body').ariaSnapshot()
  requireThat(snapshot.length && !/本机浏览器启动地址|目录路径|https?:\/\/|\/Users\/|\/private\/|\/tmp\//i.test(snapshot.replaceAll('https://github.com/zhr0210/design-asset-manager/', '')),
    'Private or empty view, evidence withheld')
  const name = String(report.evidence.length + 1).padStart(2, '0') + '-' + surface(page) + '-' + label
  const png = await page.screenshot({ timeout: 5000 })
  await fs.writeFile(join(evidence, name + '.png'), png)
  await fs.writeFile(join(evidence, name + '.aria.txt'), snapshot)
  report.evidence.push({ step, name, png: hash(png), aria: hash(snapshot) })
  return png
}

async function build() {
  begin(packaged ? 'check installed candidate before launch' : 'build isolated candidate')
  for (const dir of [candidate, home, temp, env.CFFIXED_USER_HOME]) await fs.mkdir(dir)
  const git = async args => (await run('git', args, { cwd: repo })).stdout
  report.verifier = await digest(fileURLToPath(import.meta.url))
  report.background = await digest(backgroundFile)
  report.organization = await digest(organizationFile)
  report.transcription = await digest(transcriptionFile)
  report.vector = await vectorInputs()
  report.assistant=await digest(assistantFile)
  report.contrast = await digest(contrastFile)
  report.motion = await digest(motionFile)
  report.tidal = await digest(tidalFile)
  report.revision = (await git(['rev-parse', 'HEAD'])).trim()
  report.staging=await digest(stagingFile)
  report.playwright = (await json(join(repo, 'node_modules/playwright/package.json'))).version
  if (packaged) {
    for (const file of [application, binary, archive]) requireThat(await fs.realpath(file) === file, 'Expected canonical application paths')
    report.bundle = await bundle()
    requireThat(report.bundle[0] === expectedDigest, 'Installed archive digest mismatch')
    const ids = [...extractFile(archive, 'out/main/index.js').toString().matchAll(/"buildId"\s*:\s*"(dam-[a-f0-9]{16})"/g)]
    requireThat(ids.length === 1, 'Expected one installed build identity')
    report.build = ids[0][1]
    report.version = JSON.parse(extractFile(archive,'package.json')).version
    report.installed = { asar: report.bundle[0], executable: report.bundle[1] }
    return
  }
  report.inputs=await stageApplication(repo,candidate)
  const buildHome = join(root, 'build-home')
  await fs.mkdir(buildHome)
  const result = await run('npm', ['run', 'build'], {
    cwd: candidate, env: { PATH: env.PATH, HOME: buildHome, LANG: env.LANG, TMPDIR: temp, npm_config_offline: 'true' },
    timeout: 240000, maxBuffer: 4 * 1024 * 1024,
  }).catch(error => {
    const lines = (error.stderr || '').replaceAll(root, '<tmp>').replaceAll(repo, '<repo>/')
      .replace(/\/Users\/[^\s]+|https?:\S+/g, '<private>').split('\n')
    console.error(lines.filter(line => /error|ENOENT|failed|not found|cannot|resolve/i.test(line)).slice(0, 5).join('\n').slice(0, 800))
    throw error
  })
  report.build = result.stdout.match(/"buildId":"(dam-[a-f\d]{16})"/)?.[1]
  requireThat(report.build, 'No build identity in build output')
  report.version = (await json(join(candidate, 'package.json'))).version
  report.bundle = await bundle()
  report.electron = (await json(join(repo, 'node_modules/electron/package.json'))).version
}
async function bundle() {
  if (packaged) return Promise.all([digest(archive),digest(binary)])
  const files = ['main/index.js', 'preload/index.cjs', 'renderer/index.html']
  return Promise.all(files.map(file => digest(join(candidate, 'out', file))))
}

async function inspectHost() {
  requireThat(alive(), 'Launched Host exited')
  const info = await json(join(profile, 'host-startup.json'))
  requireThat(info.schema === 1 && info.pid === host.pid && info.buildId === report.build &&
    info.version === report.version && info.platform === process.platform && info.arch === process.arch,
    'Host receipt does not match the launch')
  requireThat(/^http:\/\/127\.0\.0\.1:\d+$/.test(info.origin), 'Unexpected Host origin')
  const { stdout } = await run('/usr/sbin/lsof', [
    '-nP', '-a', '-p', String(host.pid), '-iTCP:' + new URL(info.origin).port, '-sTCP:LISTEN', '-Fp',
  ])
  requireThat(stdout.split('\n').includes('p' + host.pid), 'Host does not own the listener')
  const isolated = await app.evaluate(({ app }, { profile, home, path, binary, packaged }) => {
    const os = process.getBuiltinModule('node:os')
    const paths = ['userData', 'sessionData', 'logs', 'crashDumps'].map(k => app.getPath(k))
    return os.homedir() === home && app.getAppPath() === path && app.isPackaged === packaged && process.execPath === binary &&
      paths.every(p => p === profile || p.startsWith(profile + '/'))
  }, { profile, home, path: archive ?? candidate, binary, packaged })
  requireThat(isolated, 'Refusing a shared home, build or profile')
  requireThat((await bundle()).join() === report.bundle.join(), 'Application bundle changed')
  return info
}

function observe(page) {
  const origin = receipt.origin
  page.setDefaultTimeout(12000)
  page.on('pageerror', () => report.pageErrors++)
  page.on('request', request => {
    const url = new URL(request.url())
    if (['http:', 'https:'].includes(url.protocol) && url.origin !== origin) report.foreignRequests++
  })
}

async function about(page) {
  await link(page, '打开设置').click()
  await button(page, '关于与帮助').click()
  const panel = region(page, 'DAM')
  const version = panel.locator('[data-build]')
  await visible(version)
  requireThat(await version.getAttribute('data-build') === report.build, 'Unexpected build')
  requireThat(await version.getAttribute('data-profile') === 'normal', 'Expected ordinary profile')
  requireThat(/^\d+\.\d+\.\d+/.test(await version.innerText()), 'Expected application version')
  await proof(page, 'build')
  if (mode === 'doctor') {
    const initial = page.viewportSize()
    if (page === web) await page.setViewportSize({ width: 640, height: 800 })
    await button(page, '通用').click()
    await button(page, page === web ? '深色外观' : '浅色外观').click()
    await proof(page, 'general')
    await button(page, '资料库').click()
    await visible(button(page, '选择文件夹'))
    await visible(button(page, '查看草稿'))
    await visible(link(page, '找回旧素材'))
    await proof(page, 'library-settings')
    await button(page, 'AI').click()
    await visible(button(page, '连接'))
    for (const model of ['MiniCPM-V', 'EmbeddingGemma 2', 'Qwen4-35B-A3B']) await visible(exact(page, model))
    await proof(page, 'ai-settings')
    await button(page, '通用').click()
    await button(page, '跟随系统外观').click()
    if (page === web) await page.setViewportSize(initial)
  }
}

async function launch(restart=false) {
  begin(restart?'launch a new Electron process with the same test profile':'launch Electron with a new profile')
  process.env.TMPDIR = temp
  requireThat((await bundle()).join() === report.bundle.join(), 'Application changed before launch')
  const started = performance.now()
  app = await _electron.launch({
    executablePath: binary, args: [...(packaged ? [] : ['.']), '--dam-profile=' + profile], cwd: candidate, env, timeout: 30000,
  })
  const connected = performance.now()
  host = app.process()
  exited = once(host, 'exit')
  await app.evaluate(({ dialog }) => {
    globalThis.damDialogs = []
    dialog.showOpenDialog = (...args) => new Promise(answer => {
      const { properties, message } = args.at(-1)
      globalThis.damDialogs.push({ attached: args.length === 2, properties, message, answer })
    })
  })
  desktop = await app.firstWindow({ timeout: 15000 })
  const windowReady = performance.now()
  // A library that was open at the last quit opens again by itself.
  const entrance = button(desktop, '打开已有素材库').or(desktop.getByRole('button', { name: /^查看 / })).first()
  await entrance.waitFor({ timeout: 15000 })
  const shown = performance.now()
  await entrance.click({trial:true})
  const actionable = performance.now()
  record('desktop launch to actionable open button',{restart, elapsedMs: Math.round(actionable-started),
    connectMs:Math.round(connected-started), windowMs:Math.round(windowReady-connected),
    visibleMs:Math.round(shown-windowReady), trialMs:Math.round(actionable-shown)})
  report.electron = await app.evaluate(() => process.versions.electron)
  receipt = await inspectHost()
  observe(desktop)
  if (!restart) {
    begin('desktop · the first start opens the guide, and it can be skipped')
    await visible(role(desktop, 'heading', '图片放在哪里？'))
    if (mode === 'welcome') await proof(desktop, 'guide-library')
    await button(desktop, '跳过引导').click()
  }
  requireThat(await button(desktop, '跳过引导').count() === 0, 'The guide came back')
  await about(desktop)
  begin('connect a fresh local browser through Settings')
  const installed = await fs.access(chromium.executablePath()).then(() => true, () => false)
  const executablePath = installed ? chromium.executablePath() : '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
  await fs.access(executablePath)
  if (!browser?.isConnected()) browser = await chromium.launch({ executablePath, headless: true, env, timeout: 30000 })
  report.browser = (installed ? 'Chromium ' : 'Chrome ') + browser.version()
  web = await browser.newPage({ viewport: { width: 1440, height: 930 }, locale: 'zh-CN' })
  observe(web)
  // Chromium may omit favicon requests from the page network events.
  const log = await web.context().newCDPSession(web)
  report.browserResources ??= { favicon404: 0, other404: 0 }
  log.on('Log.entryAdded', ({ entry }) => {
    if (entry.source !== 'network' || !/\b404\b/.test(entry.text)) return
    if (/\/favicon\.ico(?:$|[?#])/.test(entry.url ?? '')) report.browserResources.favicon404++
    else report.browserResources.other404++
  })
  await log.send('Log.enable')
  await button(desktop, '连接其他软件').click()
  await button(desktop, '准备浏览器入口').click()
  const entry = await textbox(desktop, '本机浏览器启动地址').inputValue()
  requireThat(entry === receipt.origin + '/launch', 'Unexpected browser entry')
  await web.goto(entry, { waitUntil: 'domcontentloaded' })
  await link(desktop, '返回素材工作区').click()
  await visible(button(web, '打开已有素材库').or(web.getByRole('button', { name: /^查看 / })).first())
  await about(web)
  await link(web, '返回素材工作区').click()
}

async function checkStartup(page) {
  const counts = { store: 0, assets: 0, relations: 0, favicon404: 0, other404: 0, responseErrors: 0, otherErrors: 0, electronDev: 0, otherWarnings: 0 }
  for (const item of await page.consoleMessages()) {
    if (!['warning', 'error'].includes(item.type())) continue
    if (/\[Store\].*(?:load|error|fail)/i.test(item.text())) {
      counts.store++
      if (item.text().includes('load assets from DB')) counts.assets++
      if (item.text().includes('load Asset Tag relations')) counts.relations++
    }
    else if (/\b404\b/.test(item.text())) {
      if (/\/favicon\.ico(?:$|[?#])/.test(item.location().url)) counts.favicon404++
      else counts.other404++
    } else if (item.type() === 'error') counts.otherErrors++
    else if (item.text().includes('Electron Security Warning')) counts.electronDev++
    else counts.otherWarnings++
  }
  for (const request of await page.requests()) {
    const response = request.existingResponse()
    if (response && response.status() >= 400) counts.responseErrors++
  }
  record('empty workspace and Settings', { client: surface(page), counts })
  return counts
}

async function doctor() {
  begin('doctor · check both empty workspaces')
  requireThat((await inspectHost()).origin === receipt.origin && browser.isConnected() &&
    new URL(web.url()).origin === receipt.origin, 'Browser and Host do not match')
  for (const page of [desktop, web]) {
    const empty = region(page, '资料库管理')
    await visible(button(empty, '打开已有素材库'))
    await visible(button(empty, '创建素材库'))
    requireThat(await button(empty, '创建素材库').isEnabled() && await button(empty, '打开已有素材库').isEnabled() &&
      await textbox(page, '搜索素材').isDisabled() && !(await page.getByRole('article').count()),
      'Expected an empty, responsive workspace')
    await proof(page, 'ready')
    await checkStartup(page)
  }
  requireThat(!report.pageErrors && !report.foreignRequests, 'Page error or unexpected renderer origin')
  for (const { counts } of report.checks.filter(check => check.action === 'empty workspace and Settings')) {
    requireThat(!(counts.store || counts.favicon404 || counts.other404 || counts.responseErrors),
      'Empty workspace reported a load or resource error')
  }
  requireThat(!Object.values(report.browserResources).some(Boolean), 'Browser resource was not found')
  report.doctor = { build: report.build, ordinary: true, isolated: true, ownedListener: true, connected: true }
  console.log('READY', report.build, 'desktop + browser')
}

async function seed() {
  begin('prepare four generated source images and an empty destination')
  await fs.mkdir(library)
  await fs.mkdir(sources)
  report.sources = {}
  for (const [i, name] of names.entries()) {
    const path = join(sources, name)
    const [r, g, b] = swatches[name]
    await sharp({ create: { width: 480 + 20 * i, height: 320, channels: 3, background: { r, g, b } } }).toFile(path)
    report.sources[name] = await digest(path)
  }
}

async function copies(files) {
  const folder = join(library, 'Originals')
  const entries = await fs.readdir(folder, { recursive: true, withFileTypes: true })
  const originals = entries.filter(item => item.isFile())
  const hashes = await Promise.all(originals.map(item => digest(join(item.parentPath, item.name))))
  for (const name of names) {
    requireThat(await digest(join(sources, name)) === report.sources[name], 'Source file changed')
  }
  const expected = files.map(name => report.sources[name])
  requireThat(hashes.sort().join() === expected.sort().join(), 'Unexpected, missing or changed library copy')
  record('Originals hashes match and all sources unchanged', { files, hashes })
}

async function picture(scope, name) {
  const image = role(scope, 'img', name)
  await visible(image)
  const dimensions = await image.evaluate(async img => {
    await img.decode()
    return [img.naturalWidth, img.naturalHeight]
  })
  requireThat(dimensions.every(value => value > 0), 'Broken image')
  return image
}

async function cards(page, expected) {
  const count = expected.length
  await page.waitForFunction(n => document.querySelectorAll('article[data-asset-id]').length === n, count)
  for (const title of expected) await picture(button(page, '查看 ' + title), title)
  requireThat(await page.getByRole('article').count() === count, 'Unexpected card count')
  record('visible cards and decoded thumbnails', { surface: surface(page), expected })
}

/** The desktop asks the system for files and folders, which nothing here can operate: check the request and answer it. */
async function pick(kind, ...paths) {
  const deadline = Date.now() + 10000
  while (!await app.evaluate(() => globalThis.damDialogs.length)) {
    requireThat(Date.now() < deadline, 'No system dialog was requested')
    await desktop.waitForTimeout(50)
  }
  const asked = await app.evaluate((_, filePaths) => {
    const { answer, ...request } = globalThis.damDialogs.shift()
    answer({ canceled: !filePaths.length, filePaths })
    return request
  }, paths)
  requireThat(asked.attached && asked.message && asked.properties.includes(kind), 'Unexpected system dialog request')
  requireThat(await desktop.locator('.file-picker').count() === 0, 'The page picker must not appear on the desktop')
  record('system dialog request, answered by this script', asked)
}

async function choose(page, file) {
  if (page === desktop) {
    await pick('openFile', ...(file ? [file] : names).map(name => join(sources, name)))
    return
  }
  await button(page, '打开文件夹 sources').click()
  const listing = role(page, 'group', '目录内容')
  await visible(exact(page, '仅选择当前列表中的文件，不包含子文件夹。'))
  await hidden(button(page, '打开文件夹 sources'))
  for (const name of names) {
    requireThat(await button(listing, name).isVisible(), 'Missing seed ' + name)
  }
  requireThat(await listing.getByRole('button').count() === names.length, 'Seed directory mismatch')
  if (file) await button(listing, file).click()
  else await button(page, '选择当前列表全部文件').click()
  await button(page, '选择文件').click()
}

async function intake() {
  await seed()
  begin('desktop · create library via empty folder')
  requireThat((await fs.readdir(library)).length === 0, 'Destination is not empty')
  await button(desktop, '创建素材库').click()
  await pick('openDirectory', sources)
  await visible(exact(desktop,'这个文件夹不为空，请选择空文件夹。'))
  await proof(desktop,'not-empty')
  await button(desktop, '创建素材库').click()
  await pick('openDirectory', library)
  for (const page of [desktop, web]) {
    await visible(region(page, '素材库为空'))
    await cards(page, [])
    await proof(page, 'empty')
  }
  begin('desktop · cancel the system picker without writing')
  await button(region(desktop, '素材库为空'), '添加素材').click()
  await pick('openFile')
  await cards(desktop, [])
  await copies([])
  await proof(desktop, 'cancelled')
  const routes = ['empty', 'drop', 'toolbar', 'picker']
  for (const [i, route] of routes.entries()) {
    const page = i < 2 ? desktop : web
    const other = page === desktop ? web : desktop
    begin(surface(page) + ' · ' + route + ' → copy ' + names[i])
    if (route === 'drop') {
      const session = await desktop.context().newCDPSession(desktop)
      const bad = join(home, 'skip.txt')
      await fs.writeFile(bad, 'not a picture')
      const data = {items:[], files:[join(sources,names[i]),bad], dragOperationsMask:1}
      const send = type => session.send('Input.dispatchDragEvent', {type,x:300,y:200,data})
      await send('dragEnter')
      await send('dragOver')
      await visible(exact(page,'松开即可添加到素材库'))
      await proof(page,'drag-over')
      await send('drop')
      await session.detach()
      await exact(page,'已添加 1 张，跳过 1 个').click()
      await visible(exact(page,'skip.txt · 格式不支持'))
    } else {
      await button(route === 'empty' ? region(page, '素材库为空') : page, '添加素材').click()
      await choose(page, names[i])
      await visible(exact(page,'已添加 1 张'))
    }
    await hidden(role(page,'dialog','资料库管理'))
    const expected = titles.slice(0, i + 1)
    await cards(page, expected)
    await copies(names.slice(0, i + 1))
    await proof(page, route + '-copied')
    await cards(other, expected)
    await proof(other, route + '-synced')
    if (route === 'drop') await button(page,'关闭提示').click()
  }
  await link(desktop, '资料库管理').click()
  await visible(button(desktop, '打开其他素材库'))
  await proof(desktop, 'manager')
  if (mode === 'intake') {
    await button(desktop, '打开其他素材库').click()
    await pick('openDirectory')
    for (const page of [desktop,web]) await cards(page,titles)
    await proof(desktop,'switch-cancelled')
  } else await button(desktop, '关闭资料库管理').click()
}

async function verifyWelcome() {
  await seed()
  begin('desktop · reopen the guide from help and create a library in it')
  await link(desktop, '打开设置').click()
  await button(desktop, '关于与帮助').click()
  await button(desktop, '重新打开').click()
  await button(desktop, '创建素材库').click()
  await pick('openDirectory', sources)
  await visible(exact(desktop, '这个文件夹不为空，请选择空文件夹。'))
  await button(desktop, '创建素材库').click()
  await pick('openDirectory', library)
  await visible(role(desktop, 'heading', 'AI 在哪里运行？'))
  await visible(region(web, '素材库为空'))
  requireThat(await button(web, '跳过引导').count() === 0, 'The browser repeated the guide')
  begin('desktop · choose where AI runs, and continue without it')
  requireThat(await button(desktop, '继续').isDisabled(), 'Continued without a choice')
  await role(desktop, 'radio', '这台电脑').click()
  await proof(desktop, 'guide-this-computer')
  if (process.arch === 'arm64') {
    // Downloads are cut off here, so one click ends with a reason and a way to try again instead of fetching 3 GB.
    await app.evaluate(({ session }) => session.fromPartition('dam-public-model-download', { cache: false }).setProxy({ proxyRules: 'http://127.0.0.1:9' }))
    await button(desktop, '一键安装').click()
    await visible(button(desktop, '暂停'))
    await visible(desktop.getByText('连不上 GitHub', { exact: false }))
    await visible(button(desktop, '重试'))
    await proof(desktop, 'guide-install-stopped')
    await button(desktop, '移除…').click()
    await button(desktop, '移除模型').click()
    await visible(button(desktop, '一键安装'))
  }
  await role(desktop, 'radio', '我的另一台电脑').click()
  for (const model of ['MiniCPM-V', 'EmbeddingGemma 2', 'Qwen4-35B-A3B']) await visible(exact(desktop, model))
  await role(desktop, 'radio', '云端服务').click()
  await visible(button(desktop, '添加云服务'))
  await proof(desktop, 'guide-cloud')
  begin('desktop · an interrupted guide continues at the same step')
  await desktop.reload()
  await visible(role(desktop, 'heading', 'AI 在哪里运行？'))
  await role(desktop, 'radio', '以后再说').click()
  await button(desktop, '继续').click()
  await visible(role(desktop, 'heading', '添加第一批图片'))
  await button(desktop, '返回').click()
  await visible(role(desktop, 'heading', 'AI 在哪里运行？'))
  await role(desktop, 'radio', '以后再说').click()
  await button(desktop, '继续').click()
  await proof(desktop, 'guide-start')
  begin('desktop · pick the first pictures and land in the library')
  await button(desktop, '选择图片').click()
  await choose(desktop)
  for (const page of [desktop, web]) await cards(page, titles)
  await proof(desktop, 'guide-done')
  await restartWorkspace()
  for (const page of [desktop, web]) await cards(page, titles)
}

async function expectNoMatch(page, query, label) {
  const input = textbox(page, '搜索素材')
  await input.fill(query)
  await visible(role(page, 'heading', '没有找到匹配素材'))
  await cards(page, [])
  const status = region(page, '检索状态')
  requireThat(await input.inputValue() === query &&
    await button(page, '筛选').isVisible() &&
    !await exact(status, '文字索引仍在准备').isVisible() && !await status.getByRole('alert').count(),
  'Unconfirmed text search result')
  await proof(page, label)
  await button(page, '清除搜索与筛选').click()
  await cards(page, titles)
  requireThat(await input.inputValue() === '', 'Filters were not cleared')
}

async function search() {
  for (const page of [desktop, web]) {
    const input = textbox(page, '搜索素材')
    begin(surface(page) + ' · search tidal, verify matching filenames')
    requireThat(await input.inputValue() === '', 'Expected an empty initial query')
    await input.fill('tidal')
    await cards(page, titles.slice(0, 2))
    for (const [i, name] of names.slice(0, 2).entries()) {
      const card = page.getByRole('article').filter({ has: button(page, '查看 ' + titles[i]) })
      await visible(card.getByText('文件名：' + name))
    }
    await proof(page, 'hits')
    begin(surface(page) + ' · without a runner, preserve the two text matches and checked image')
    const source=role(page,'checkbox','选择 '+titles[0])
    await source.press('Space')
    requireThat(await source.isChecked(),'Query example was not selected')
    await button(page,'筛选').click()
    const controls=role(page,'region','以图查找与搜索方式')
    await visible(controls.getByText(/以图查找不可用/))
    for(const name of ['查找当前素材的相似图','选择一张图找相似'])
      requireThat(await button(controls,name).isDisabled(),'Unavailable image retrieval offered '+name)
    if (page === web) {
      const size = page.viewportSize()
      await page.setViewportSize({width:1024,height:720})
      await button(page,'切换明暗外观').click()
      await button(page,'筛选').click()
      await page.getByRole('dialog',{name:'筛选',exact:true}).evaluate(el=>Promise.all(el.getAnimations().map(a=>a.finished)))
      await proof(page,'narrow-dark-filter')
      await button(page,'切换明暗外观').click()
      if (size) await page.setViewportSize(size)
      await button(page,'筛选').click()
    }
    await proof(page,'example-unavailable')
    begin(surface(page) + ' · keep lexical evidence and selection when hybrid retrieval is unavailable')
    const mode=role(controls,'combobox','素材查找方式')
    const status=region(page,'检索状态')
    await mode.selectOption('hybrid')
    await button(page,'收起筛选').click()
    const fallback=status.getByText(/仅按文字和筛选查找/)
    await visible(fallback)
    await cards(page,titles.slice(0,2))
    requireThat(await input.inputValue()==='tidal'&&await source.isChecked(),'Hybrid fallback changed query or selection')
    requireThat(!await status.getByRole('alert').count(),'Text fallback did not settle')
    for(const [i,name] of names.slice(0,2).entries()){
      const card=page.getByRole('article').filter({has:button(page,'查看 '+titles[i])})
      await visible(card.getByText('文件名：'+name))
      requireThat(!await card.getByText(/cosine|以图相似/).count(),'Fallback invented a vector match')
    }
    await proof(page,'hybrid-without-model')
    await button(page,'筛选').click()
    await mode.selectOption('lexical')
    await button(page,'收起筛选').click()
    await fallback.waitFor({state:'hidden'})
    requireThat(await input.inputValue()==='tidal'&&await source.isChecked(),'No-model search lost the original condition or selection')
    await cards(page,titles.slice(0,2))
    await source.press('Space')
    requireThat(!await source.isChecked(),'Query example was not cleared')
    await button(page,'筛选').click()
    await mode.selectOption('auto')
    await button(page,'收起筛选').click()
    begin(surface(page) + ' · clear query, search zzmissingzz, clear filters')
    await button(page, '清除搜索').click()
    await cards(page, titles)
    requireThat(await input.inputValue() === '', 'Query was not cleared')
    await expectNoMatch(page, 'zzmissingzz', 'miss')
    await proof(page, 'restored')
    for (const key of ['Meta', 'Control']) {
      begin(surface(page) + ' · ' + key + '+F from a card, replace query, clear via menu')
      await input.fill('ember')
      await cards(page, ['ember'])
      await button(page, '查看 ember').press(key + '+f')
      requireThat(await input.evaluate(el => el.matches(':focus') &&
        el.selectionStart === 0 && el.selectionEnd === el.value.length), 'Search shortcut did not select the query')
      await page.keyboard.type('tidal')
      await cards(page, titles.slice(0, 2))
      requireThat(await input.inputValue() === 'tidal', 'Wrong replacement query')
      await proof(page, key.toLowerCase() + '-hits')
      await button(page, '筛选').click()
      await button(page, '清除所有筛选').click()
      await cards(page, titles)
      requireThat(await input.inputValue() === '', 'Menu did not clear the query')
    }
  }
}

async function notebookProof(page, dialog, label, file) {
  const title = file.split('.')[0]
  const image = await picture(dialog, title)
  const bounds = () => image.evaluate(img => {
    const box = img.getBoundingClientRect()
    return [box.left, box.top, box.width, box.height, innerWidth, innerHeight]
  })
  const decoded = await bounds()
  await image.scrollIntoViewIfNeeded()
  const settled = await bounds()
  const frame = sharp(await proof(page, label))
  requireThat(settled.join() === (await bounds()).join(), 'Image moved during focus capture')
  const [left, top, w, h, viewportWidth, viewportHeight] = settled
  const x = (left + w / 2) / viewportWidth
  const y = (top + h / 2) / viewportHeight
  const { width, height } = await frame.metadata()
  const center = { left: Math.floor(x * width), top: Math.floor(y * height), width: 1, height: 1 }
  const observed = [...await frame.extract(center).removeAlpha().raw().toBuffer()]
  const expected = swatches[file]
  record('focused image center RGB', { surface: surface(page), title, decoded, settled, expected, observed })
  requireThat(expected.every((value, i) => Math.abs(observed[i] - value) <= 8), 'Wrong image in focus')
}

async function notes() {
  for (const page of [desktop, web]) {
    await link(page,'打开设置').click()
    await button(page,'通用').click()
    await button(page,page===desktop?'浅色外观':'深色外观').click()
    await link(page,'返回素材工作区').click()
    const dialog = role(page, 'dialog', '图片笔记')
    for (const [route, name, file] of [['click','tidal-june','tidal-june.png'], ['double-click','tidal-july','tidal-july.jpg'], ['space','tidal-june','tidal-june.png']]) {
      begin(surface(page) + ' · open inspector via ' + route)
      const card = button(page, '查看 ' + name)
      if (route === 'click') await card.click()
      else if (route === 'double-click') await card.dblclick()
      else await card.press('Space')
      if(route!=='click'){
        const viewer=role(page,'dialog','快速查看')
        await visible(viewer)
        await visible(viewer.getByRole('img',{name,exact:true}))
        await proof(page,route+'-large')
        const next=button(viewer,'下一张')
        const key=await next.count()?'ArrowRight':'ArrowLeft'
        await page.keyboard.press(key)
        await hidden(viewer.getByRole('img',{name,exact:true}))
        await visible(viewer.locator('img'))
        await viewer.locator('img').evaluate(img=>img.decode())
        await page.keyboard.press('Escape')
        await hidden(viewer)
        if(!await region(page,'素材详细分析').isVisible())await card.click()
      }
      await visible(region(page, '素材详细分析'))
      requireThat(await page.getByRole('button', {name:/工作模式|工作集|专注/}).count() === 0, 'Retired action')
      await proof(page,route+'-inspector')
      if(route==='click'&&page===web){
        const size=web.viewportSize()
        await web.setViewportSize({width:710,height:680})
        await proof(web,'narrow-inspector')
        await web.setViewportSize(size)
      }
      await button(page, '图片笔记').click()
      await visible(dialog)
      await notebookProof(page, dialog, route + '-notebook', file)
      requireThat(await dialog.getByRole('button',{name:/上一张|下一张/}).count() === 0,'Notebook switched assets')
      if(route==='space'&&page===web){
        await button(dialog,'添加笔记').click()
        const name= textbox(dialog,'笔记名称')
        await name.fill('六月笔记')
        await name.press('Meta+Enter')
        await visible(exact(dialog,'已保存'))
        await name.fill('六月改名')
        await name.press('Tab')
        await visible(exact(dialog,'已保存'))
        await button(dialog,'撤销改名').click()
        await visible(exact(dialog,'已保存'))
        requireThat(await name.inputValue()==='六月笔记','Notebook title undo failed')
        await proof(page,'note-rename-undo')
      }
      if (route === 'double-click') await button(dialog, '关闭图片笔记').click()
      else await page.keyboard.press('Escape')
      await hidden(dialog)
      await button(page, '关闭素材详情').click()
      await cards(page, titles)
      await proof(page, route + '-returned')
    }
  }
}

async function edit() {
  begin('browser · confirm July has no description before editing June')
  await checkBlank(web, 'tidal-july', 'july-before')
  begin('browser · cancel a draft on June')
  const editor = region(web, '画面描述')
  const empty = exact(editor, '还没有描述。')
  async function startEditing(label) {
    await button(web, '查看 tidal-june').click()
    await empty.hover()
    const pencil = button(editor, '编辑描述')
    await visible(pencil)
    const exposed = await pencil.evaluate(async button => {
      await Promise.all(button.getAnimations().map(animation => animation.finished))
      return Number(getComputedStyle(button).opacity) > 0
    })
    requireThat(exposed, 'Edit control was not revealed by hover')
    await proof(web, label)
    await pencil.click()
  }
  await startEditing('edit-revealed')
  await textbox(editor, '素材描述').fill(discarded)
  await proof(web, 'discard-edit')
  await button(editor, '取消').click()
  await visible(empty)
  await proof(web, 'discarded')
  await button(web, '关闭素材详情').click()
  await expectNoMatch(desktop, discarded, 'discard-miss')
  await reopen()
  for (const page of [desktop, web]) {
    begin(surface(page) + ' · verify cancellation after reopening before any save')
    await checkBlank(page, 'tidal-june', 'discard-readback')
    await expectNoMatch(page, discarded, 'discard-reopened-miss')
  }
  begin('browser · save the manual description on June')
  await startEditing('edit-again')
  await textbox(editor, '素材描述').fill(caption)
  await proof(web, 'caption-draft')
  await textbox(editor,'素材描述').press('Meta+Enter')
  await visible(exact(editor,'已保存'))
  await button(editor,'撤销').click()
  await visible(empty)
  await button(editor,'编辑描述').click()
  await textbox(editor,'素材描述').fill(caption)
  await textbox(editor,'素材描述').press('Tab')
  await visible(exact(editor,'已保存'))
  await visible(exact(editor, caption))
  await hidden(textbox(editor, '素材描述'))
  await proof(web, 'caption-saved')
  await button(web, '关闭素材详情').click()
  begin('desktop · retrieve the manual description from the second client')
  await findCaption(desktop)
}

async function findCaption(page) {
  await textbox(page, '搜索素材').fill('Blueharbor')
  await cards(page, ['tidal-june'])
  await visible(page.getByRole('article').getByText('人工描述：' + caption))
  await proof(page, 'caption-match')
  await button(page, '查看 tidal-june').click()
  await visible(exact(region(page, '画面描述'), caption))
  await visible(region(page, '画面描述').getByText(/用户已编辑/))
  await proof(page, 'caption-readback')
  await button(page, '关闭素材详情').click()
  await button(page, '清除搜索').click()
  await cards(page, titles)
}

async function checkBlank(page, title, label) {
  await button(page, '查看 ' + title).click()
  await visible(exact(region(page, '画面描述'), '还没有描述。'))
  await proof(page, label)
  await button(page, '关闭素材详情').click()
}

async function readCaption(page) {
  begin(surface(page) + ' · verify persistence after reopening and check July was untouched')
  await findCaption(page)
  await checkBlank(page, 'tidal-july', 'july-unchanged')
}

async function reopen() {
  begin('desktop · close and reopen the last library')
  await link(desktop, '资料库管理').click()
  await button(desktop, '关闭素材库').click()
  for (const page of [desktop, web]) {
    await visible(button(page, '重新打开上次素材库'))
    requireThat(!await page.getByRole('article').count(), 'Old cards survived close')
    await proof(page, 'closed')
  }
  await button(desktop, '重新打开上次素材库').click()
  for (const page of [desktop, web]) {
    await visible(button(page,'查看 tidal-june'))
    if(await region(page,'检索状态').getByText(/当前显示.*上次查询/).isVisible()){
      record('explicit refresh after library reopened',{surface:surface(page)})
      await button(page,'重新查询').click()
    }
    await cards(page, titles)
    await proof(page, 'reopened')
  }
}

async function verifyRail(page, ready) {
  begin(surface(page) + ' · check mode hints and follow them ' + (ready ? 'with a library' : 'before opening'))
  await link(page, '打开设置').click()
  await button(page, '通用').click()
  for(const label of ['浅色外观','深色外观','跟随系统外观'])await visible(button(page,label))
  await visible(role(page,'heading','快捷键'))
  await visible(exact(page, 'Tab 移动，回车打开'))
  await visible(page.getByText(/点击图片，或在圆圈上按空格$/))
  await visible(exact(page, '⇧ 点击首尾两张'))
  await visible(exact(page, '勾选当前显示的全部素材'))
  await proof(page, ready ? 'shortcuts' : 'empty-shortcuts')
  await link(page, '返回素材工作区').click()
  const rail = role(page, 'navigation', '工作区导航')
  await button(rail, '全部').focus()
  for (const name of ['文件夹', '回收站']) {
    await page.keyboard.press('Tab')
    const target = button(rail, name)
    requireThat(await target.evaluate(el => document.activeElement === el), 'Incorrect navigation tab order')
    const timing = await target.evaluateHandle(el => {
      const sample = {}
      el.addEventListener('keydown', event => {
        if (event.key !== 'Enter') return
        const start = performance.now()
        const observer = new MutationObserver(() => {
          if (el.getAttribute('aria-pressed') !== 'true') return
          observer.disconnect()
          sample.pressedMs = performance.now() - start
          requestAnimationFrame(() => requestAnimationFrame(() => { sample.framesMs = performance.now() - start }))
        })
        observer.observe(el, { attributes: true, attributeFilter: ['aria-pressed'] })
      }, { once: true })
      return sample
    })
    const start = performance.now()
    await page.keyboard.press('Enter')
    await visible(rail.getByRole('button', { name, exact: true, pressed: true }))
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
    const elapsedMs = Math.round(performance.now() - start)
    const sample = await timing.jsonValue()
    await timing.dispose()
    requireThat(Number.isFinite(sample.framesMs), 'Mode switch did not complete two frames')
    record('mode switch from Enter through two frames', { client: surface(page), ready, name, elapsedMs, ...sample })
  }
  await proof(page, ready ? 'trash' : 'empty-trash')
  await button(rail, '全部').press('Enter')
  if (ready) await visible(button(page, '查看 tidal-june'))
}

async function verifyCounts() {
  begin('recycle and restore the only match, then undo a multi-selection move')
  for (const page of [desktop, web]) {
    await textbox(page, '搜索素材').fill('meadow')
    await cards(page, ['meadow'])
  }
  await button(desktop, '查看 meadow').click()
  await button(desktop, '移到回收站').click()
  await visible(button(desktop,'撤销'))
  await visible(exact(web,'没有找到匹配素材'))
  await cards(web, [])
  await proof(desktop, 'undo-trash')
  await button(desktop,'撤销').click()
  for (const page of [desktop,web]) await cards(page,['meadow'])
  await button(desktop, '查看 meadow').click()
  await button(desktop, '移到回收站').click()
  await visible(exact(web,'没有找到匹配素材'))
  await button(desktop, '回收站').click()
  await button(desktop, '恢复素材').click()
  await hidden(button(desktop, '恢复素材'))
  await cards(web, ['meadow'])
  await proof(web, 'restored-hit')
  await button(desktop,'全部').click()
  await button(web,'清除搜索').click()
  for (const page of [desktop,web]) await cards(page,titles)
  for (const title of titles.slice(0,2)) await role(desktop,'checkbox','选择 '+title).press('Space')
  await button(role(desktop,'group','已选素材操作'),'移到回收站').click()
  await cards(web,titles.slice(2))
  await proof(desktop,'bulk-trash')
  await button(desktop,'撤销').click()
  for (const page of [desktop,web]) await cards(page,titles)
}

async function verifyReconnect() {
  begin('browser · interrupt a smart filter save before submission')
  const tab = web
  const offline = tab.getByText(/本机 DAM 连接已中断/)
  const dialog = page => role(page, 'dialog', '智能筛选')
  const name = '六月核对'
  const saved = page => button(dialog(page), '打开筛选 ' + name)
  await textbox(tab, '搜索素材').fill('tidal-june')
  await cards(tab, ['tidal-june'])
  await button(tab, '筛选').click(); await button(tab, '已保存的搜索').click()
  await button(dialog(tab), '保存当前搜索').click()
  const input = textbox(dialog(tab), '筛选名称')
  await input.fill(name)
  const approval = dialog(tab).getByRole('checkbox', { name: /升级素材库/ })
  if (await approval.count()) await approval.check()
  const submit = button(dialog(tab), '保存智能筛选')
  await submit.click({trial:true})
  try {
    await tab.context().setOffline(true)
    await submit.click()
    await visible(dialog(tab).getByText(/草稿暂存失败，尚未发送保存请求/))
    await proof(tab, 'offline-draft')
  } finally {
    await tab.context().setOffline(false)
  }
  begin('browser · verify same-tab input after reconnect before saving once')
  await hidden(offline)
  await hidden(tab.getByText(/正在重新读取本机状态/))
  requireThat(await input.inputValue() === name, 'Unconfirmed filter lost on reconnect')
  await button(desktop, '筛选').click(); await button(desktop, '已保存的搜索').click()
  await visible(button(dialog(desktop), '保存当前搜索'))
  requireThat(await saved(desktop).count() === 0, 'Unconfirmed filter was published')
  await button(dialog(desktop), '关闭智能筛选').click()
  await submit.click()
  await visible(saved(tab))
  await proof(tab, 'reconnected')
  await button(dialog(tab), '关闭智能筛选').click()
  await button(desktop, '筛选').click(); await button(desktop, '已保存的搜索').click()
  await visible(saved(desktop))
  await button(dialog(desktop), '关闭智能筛选').click()
  const first = host.pid
  await quit()
  await visible(offline)
  await proof(tab, 'host-stopped')
  report.cleanup.normalExit = false
  await launch(true)
  requireThat(first !== host.pid && tab !== web && !tab.isClosed(), 'Missing previous browser tab')
  begin('browser · open the same library in a fresh client with the previous tab still open')
  for (const page of [desktop, web]) {
    await cards(page, titles)
    await button(page, '筛选').click(); await button(page, '已保存的搜索').click()
    await saved(page).click()
    await cards(page, ['tidal-june'])
    await proof(page, 'confirmed-after-restart')
  }
  requireThat(await offline.isVisible(), 'A tab from the previous Host appeared to reconnect')
  await proof(tab, 'previous-host-disconnected')
  await tab.close()
  record('old tab stayed disconnected while fresh client read saved filter')
}

async function quit() {
  begin('quit via Settings with the browser connected')
  await link(web, '打开设置').click()
  await button(web, '关于与帮助').click()
  await button(web, '退出整个 DAM').click()
  const confirm = button(web, '保留草稿并退出 DAM')
  await visible(confirm)
  await proof(web, 'quit-review')
  await confirm.click()
  await waitForExit(15000)
  requireThat(host.exitCode === 0, 'Host did not exit normally')
  report.cleanup.normalExit = true
}

async function restartWorkspace() {
  await inspectHost()
  const first=host.pid
  await quit()
  await browser.close()
  requireThat(!alive() && !browser.isConnected(),'Old clients still active')
  report.cleanup.normalExit=false
  await launch(true)
  requireThat(first!==host.pid && new URL(web.url()).origin===receipt.origin,'Workspace did not restart')
  record('normal quit and new host with same isolated profile',{reconnected:true})
  return {desktop,web}
}

async function waitForExit(ms) {
  if (!alive()) return
  const timer = new AbortController()
  try { await Promise.race([exited, delay(ms, null, { signal: timer.signal })]) }
  finally { timer.abort() }
}

function failure(error) {
  const message = String(error.message).split('\n')[0]
  const reason = error.name === 'TimeoutError' ? 'Playwright timeout' :
    error.code ? String(error.code) : /^[a-zA-Z][a-zA-Z0-9 .,()+-]{1,130}$/.test(message) ? message : 'Check failed'
  const frame = String(error.stack).match(/verify(?:-(?:tidal|assistant|motion|vector|organization|transcription|background)-path)?\.mjs:\d+:\d+/)?.[0]
  return { step, reason, frame }
}

async function cleanup() {
  const c = report.cleanup
  if (alive()) {
    c.fallback = true
    void app.evaluate(({ app }) => app.exit(1)).catch(() => {})
    await waitForExit(5000)
    if (alive()) { host.kill('SIGKILL'); await waitForExit(5000) }
  }
  c.hostStopped = !alive()
  if (browser) await browser.close()
  c.browserStopped = !browser?.isConnected()
  requireThat(c.hostStopped && c.browserStopped, 'Owned processes still running')
  await fs.rm(root, { recursive: true, force: true, maxRetries: 4 })
  c.tempRemoved = await fs.stat(root).then(() => false, error => error.code === 'ENOENT')
  requireThat(c.tempRemoved, 'Temporary instance survived cleanup')
  for (const { name, png, aria } of report.evidence) {
    requireThat(await digest(join(evidence, name + '.png')) === png &&
      await digest(join(evidence, name + '.aria.txt')) === aria, 'Proof missing or changed after cleanup')
  }
  c.evidenceVerified = report.evidence.length
}

try {
  await build()
  await launch()
  await doctor()
  if (mode === 'navigation') {
    for (const page of [desktop, web]) await verifyRail(page, false)
    await intake()
    for (const page of [desktop, web]) await verifyRail(page, true)
    await verifyCounts()
    await copies(names)
  } else if (mode === 'reconnect') {
    await intake()
    await verifyReconnect()
    await copies(names)
  } else if (mode === 'organization'||mode === 'transcription'||mode === 'background') {
    await verifyOrganization({ pick, background:mode==='background', transcription:mode==='transcription', desktop, web, home, library, restartWorkspace, begin, proof, record, visible, hidden, button, region,
      link, textbox, role, exact, digest, requireThat })
  } else if (mode === 'welcome') {
    await verifyWelcome()
    await copies(names)
  } else if (mode === 'vector') {
    await verifyVectorPath({ pick, desktop, web, home, library, restartWorkspace, begin, proof, record, visible, hidden, button, region,
      link, textbox, role, exact, digest, requireThat })
  } else if (mode === 'motion') {
    await verifyMotion({ pick, desktop, web, home, library, run, env,
      begin, proof, record, visible, hidden, button, region, link, textbox, role, exact, digest, requireThat })
  } else if (mode === 'tidal' || mode === 'tidal-web') {
    await verifyTidal({ pick, desktop, web, home, library, idle, startOnWeb: mode === 'tidal-web',
      begin, proof, record, visible, hidden, button, region, link, textbox, role, exact, digest, requireThat })
  } else if (mode !== 'doctor') {
    await intake()
    if (selected('search')) await search()
    if (selected('notes')) await notes()
    if (selected('caption')) await edit()
    if(mode==='assistant')await verifyAssistant({desktop,web,app,observe,begin,proof,record,visible,hidden,button,textbox,role,requireThat,reopen})
    else await reopen()
    if (selected('caption')) {
      await readCaption(desktop)
      await readCaption(web)
    }
    await copies(names)
  }
  await inspectHost()
  requireThat(report.verifier === await digest(fileURLToPath(import.meta.url)), 'Helper changed during verification')
  requireThat(report.transcription === await digest(transcriptionFile), 'Transcription helper changed during verification')
  requireThat(report.background === await digest(backgroundFile), 'Background helper changed during verification')
  requireThat(report.organization === await digest(organizationFile), 'Organization helper changed during verification')
  requireThat(report.vector.join() === (await vectorInputs()).join(), 'Vector helper changed during verification')
  requireThat(report.staging===await digest(stagingFile),'Build helper changed during verification')
  requireThat(report.assistant===await digest(assistantFile),'Assistant helper changed during verification')
  requireThat(report.contrast === await digest(contrastFile), 'Contrast check changed during verification')
  requireThat(report.motion === await digest(motionFile), 'Movie helper changed during verification')
  requireThat(report.tidal === await digest(tidalFile), 'Journey changed during verification')
  requireThat(!report.pageErrors && !report.foreignRequests, 'Page error or unexpected renderer origin')
  await quit()
} catch (error) {
  report.failure = failure(error)
  if (report.doctor) {
    for (const page of [desktop, web]) {
      if (page && !page.isClosed()) await proof(page, 'failure').catch(() => {})
    }
  }
} finally {
  try { await cleanup() } catch (error) {
    report.cleanup.failure = failure(error)
    if (!report.cleanup.tempRemoved) console.error('Retained owned scratch', basename(root))
  }
  if (stopped) report.interrupted = stopped
  report.passed = !report.failure && !report.cleanup.failure && !stopped && report.cleanup.normalExit === true &&
    !report.pageErrors && !report.foreignRequests
  report.finished = new Date().toISOString()
  await fs.writeFile(join(evidence, 'result.json'), JSON.stringify(report, null, 2) + '\n')
  if (!report.passed) process.exitCode = 1
  console.log(report.passed ? 'PASS' : 'FAIL', report.failure || report.interrupted || '', report.cleanup)
}
