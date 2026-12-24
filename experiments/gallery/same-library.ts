import { createActiveLibraryHost } from '../../src/main/library-lifecycle'
import { createProductionActiveLibraryHostDependencies } from '../../src/main/library-lifecycle/production-active-library-dependencies'
import { mkdtemp, rm, mkdir, realpath, readFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { _electron, type Page } from 'playwright'
import sharp from 'sharp'
import assert from 'node:assert/strict'
import { measurements } from './metrics.ts'
import { openLab } from './launch.ts'
import { corpus } from './corpus.ts'

import Database from 'better-sqlite3'
import { writeFileSync } from 'node:fs'
import {
  registerGovernedAsset,
  createManagedRelationships,
} from '../../scripts/asset-trash-sqlite-test-support'
const size = process.env.GALLERY_SCALE === '10000' || process.argv.includes('--10k') ? 10000 : 48
const root = process.cwd()
const binary = join(root, 'node_modules/electron/dist/Electron.app/Contents/MacOS/Electron')
const build = (await readFile('out/main/index.js', 'utf8')).match(/dam-[a-f0-9]{16}/)?.[0]
assert.ok(build)
process.chdir(resolve(root, 'experiments/gallery'))
const { record, report } = measurements()
const dir = await realpath(await mkdtemp(join(tmpdir(), 'dam-paired-')))
const home = join(dir, 'home'),
  directory = join(home, 'library')
const names = Array.from({ length: 48 }, (_, i) => (i % 2 ? 'mist' : 'dew') + String(i).padStart(2, '0'))
const files = names.map((name) => ({ filePath: join(dir, name + '.png') }))
const createHost = () =>
  createActiveLibraryHost(
    createProductionActiveLibraryHostDependencies({
      selectLibraryDirectory: async () => ({ kind: 'selected', directory }),
      selectLocalFiles: async () => ({ kind: 'selected', files }),
    }),
  )
async function seed() {
  await mkdir(home)
  const rows = await corpus()
  for (const [i, f] of files.entries()) {
    await sharp(Buffer.from(rows[i % 2].png, 'base64'))
      .resize(200 + i)
      .toFile(f.filePath)
  }
  const host = createHost()
  try {
    const plan = await host.prepareCreate()
    assert.equal(plan.kind, 'planned')
    await host.confirmCreate(plan.plan.receipt)
    const copy = await host.prepareAddAssets()
    assert.equal(copy.kind, 'planned')
    const result = await host.dispatchAddAssets(copy.plan.receipt)
    assert.equal(result.state, 'complete')
    assert.equal((await host.listAssets()).length, 48)
    if (size === 10000) {
      const db = new Database(join(directory, '.dam', 'library.sqlite'), { fileMustExist: true })
      try {
        const update = db.prepare('UPDATE assets SET file_name=?,title=? WHERE id=?')
        const projections = new Map()
        db.transaction(() => {
          for (let i = 48; i < size; i++) {
            const id = (i % 2 ? 'mist' : 'dew') + i
            registerGovernedAsset(
              db,
              projections,
              id,
              'r-' + id,
              createManagedRelationships(id, { promotion: true }),
              true,
            )
            update.run(id + '.png', id, id)
            writeFileSync(
              join(directory, '.dam', 'required-previews', id + '.png'),
              Buffer.from(rows[i % 2].preview, 'base64'),
            )
          }
        })()
      } finally {
        db.close()
      }
    }
    await host.rebuildSearchIndex()
    return host.inspect().identity!
  } finally {
    await host.close()
  }
}
const button = (p: Page, name: string) => p.getByRole('button', { name, exact: true })
async function exercise(p: Page, kind: 'formal' | 'gallery', phase: string, started: number) {
  const formal = kind === 'formal'
  const input = p.getByRole('textbox', { name: '搜索素材' })
  async function ready(needle: string, total: number) {
    await p
      .getByText(
        formal
          ? '已显示 ' + Math.min(total, 80) + '/' + total
          : new RegExp(Math.min(total, 80) + '/' + total + ' 张'),
        {
          exact: formal,
        },
      )
      .waitFor()
    const check = p
      .getByRole('checkbox', { name: new RegExp('^' + (formal ? '选择 ' : '勾选 ') + needle) })
      .first()
    const img = p.getByRole('img', { name: new RegExp('^' + needle) }).first()
    if (!formal) await p.locator('#grid figure:first-child img[src]').waitFor()
    await img.evaluate(async (el) => {
      await (el as HTMLImageElement).decode()
    })
    await check.click({ trial: true })
    return img
  }
  await ready('(mist|dew)', size)
  record(kind + '.' + phase, 3000, started)
  for (const word of ['mist', 'dew']) {
    const start = performance.now()
    await input.fill(word)
    if (!formal) await input.press('Enter')
    const img = await ready(word, size / 2)
    record(kind + '.actionable', 500, start)
    await img.hover()
    const y = (await img.boundingBox())!.y
    const wheel = performance.now()
    await p.mouse.wheel(0, 420)
    while ((await img.boundingBox())?.y === y) {
      if (performance.now() - wheel > 2000) throw Error('scroll failed ' + kind)
      await new Promise((r) => setTimeout(r, 8))
    }
    record(kind + '.scroll', 100, wheel)
  }
}
try {
  const identity = await seed()
  for (let i = 0; i < 3; i++) {
    const profile = join(dir, 'profile' + i),
      labHome = join(dir, 'lab' + i)
    await mkdir(labHome)
    for (const phase of ['cold', 'restart']) {
      const start = performance.now()
      const app = await _electron.launch({
        executablePath: binary,
        cwd: root,
        args: ['.', '--dam-profile=' + profile],
        env: {
          HOME: home,
          USERPROFILE: home,
          PATH: process.env.PATH!,
          CFFIXED_USER_HOME: profile,
          TMPDIR: dir,
          LANG: 'en_US.UTF-8',
        },
      })
      const child = app.process()
      try {
        const page = await app.firstWindow()
        page.setDefaultTimeout(18000)
        await button(page, '打开已有素材库').click({ trial: true })
        record('formal.' + phase + '.open', 3000, start)
        await button(page, '打开已有素材库').click()
        await button(page, '打开文件夹 library').click()
        await button(page, '选择此文件夹').click()
        await exercise(page, 'formal', phase, start)
        await page.getByRole('link', { name: '打开设置', exact: true }).click()
        await button(page, '退出整个 DAM').click()
        await Promise.all([app.waitForEvent('close'), button(page, '保留草稿并退出 DAM').click()])
        assert.equal(child.exitCode, 0)
      } finally {
        if (child.exitCode === null) await app.close()
      }
      const since = performance.now()
      const host = createHost()
      try {
        await host.open()
        assert.equal(host.inspect().identity, identity)
        const generation = host.inspect().generation!
        const lab = await openLab({
          home: labHome,
          readOnlyPreview: async (id) => {
            const current = () =>
              host.inspect().identity === identity && host.inspect().generation === generation
            if (!current()) throw Error('STALE')
            const bytes = await host.readPreview(id)
            if (!current()) throw Error('STALE')
            return bytes
          },
          readOnlySearch: async (query: string) => {
            const page = await host.searchAssetPage({
              query,
              libraryIdentity: identity,
              generation,
              tagScope: 'confirmed-only',
              limit: 80,
            })
            const items = page.matches.map(({ asset }) => ({
              name: asset.fileName,
              ref: asset.id,
              version: 1,
              folder: '合成库',
              color: '',
              reason: '文字',
            }))
            return { items, scope: size, total: page.total, coverage: 0, stale: [] }
          },
        })
        try {
          const p = lab.pages[0]
          p.setDefaultTimeout(8000)
          await exercise(p, 'gallery', phase, since)
        } finally {
          await lab.close()
        }
      } finally {
        await host.close()
      }
    }
  }
  console.log(JSON.stringify({ build, items: size, sameLibrary: true, report: report() }, null, 2))
} finally {
  await rm(dir, { recursive: true, force: true })
}
