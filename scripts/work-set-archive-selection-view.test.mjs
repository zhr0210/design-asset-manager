// Actual WorkSetWindow + WorkArchivePanel React regression in isolated Chromium;
// controlled bridge only, no OS receiver or external network access.
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { pathToFileURL } from 'node:url'
import { build } from 'esbuild'
import { chromium } from 'playwright'
import sharp from 'sharp'

const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'dam-work-set-archive-selection-')))
assert.equal(path.dirname(root), await fs.realpath(os.tmpdir()))
const syntheticPreviewPng = await sharp({
  create: { width: 8, height: 8, channels: 3, background: '#446688' }
})
  .png()
  .toBuffer()

await build({
  absWorkingDir: process.cwd(),
  bundle: true,
  platform: 'browser',
  format: 'iife',
  outfile: path.join(root, 'fixture.js'),
  logLevel: 'silent',
  stdin: {
    resolveDir: process.cwd(),
    loader: 'jsx',
    contents: `
      import React from 'react';
      import { createRoot } from 'react-dom/client';
      import WorkSetWindow from './src/renderer/routes/WorkSetWindow';

      const makeAssets = ids =>
        ids.map(name => ({
          id: 'asset:' + name,
          title: name,
          revision: 'rev-1',
          thumbnailRef: 'thumb-' + name,
          aiCaption: 'Synthetic fixture ' + name,
          tags: [],
          fileType: 'png'
        }));

      const initialSnapshot = () => ({
        token: 'native:archive-selection-fixture',
        scope: { libraryIdentity: 'library:fixture', generation: 'generation:one' },
        set: {
          id: 'work-set:fixture',
          name: 'Selection guard fixture',
          revision: 1,
          assetIds: ['asset:alpha', 'asset:beta', 'asset:gamma'],
          unavailableIds: [],
          columns: 3
        },
        assets: makeAssets(['alpha', 'beta', 'gamma']),
        pinned: true,
        geometry: { x: 0, y: 0, width: 640, height: 800, pinned: true, open: true },
        theme: 'light'
      });

      let snapshot = initialSnapshot();
      let listener = null;
      let serial = 0;
      let mountVersion = 0;
      const calls = { handoffs: [], actions: [], opens: [], drags: [] };

      window.workWindowAPI = {
        inspect: async () => ({ success: true, value: structuredClone(snapshot) }),
        onState: fn => {
          listener = fn;
          return () => {
            if (listener === fn) listener = null;
          };
        },
        act: async input => {
          calls.actions.push(structuredClone(input));
          return { success: true, value: structuredClone(snapshot) };
        },
        notebookRead: async () => ({ success: false, error: 'NOT_USED' }),
        notebookSave: async () => ({ success: false, error: 'NOT_USED' }),
        mediaRead: async () => ({ success: false, error: 'NOT_USED' }),
        mediaWrite: async () => ({ success: false, error: 'NOT_USED' }),
        mediaCancel: async () => ({ success: true, value: { message: 'Fixture cancel' } }),
        fileHandoff: async input => {
          calls.handoffs.push(structuredClone(input));
          const req = input.request;
          const id = 'handoff:' + ++serial;
          const zip = req.kind === 'zip';
          return {
            success: true,
            value: {
              id,
              fileName: zip ? 'archive-' + serial + '.zip' : 'copy-' + serial + '.png',
              bytes: 256,
              sha256: 'a'.repeat(64),
              kind: req.kind,
              status: 'prepared',
              message: 'Controlled prepared ' + id,
              ...(zip
                ? {
                    archive: {
                      count: req.assetIds.length,
                      items: req.assetIds.map(assetId => ({
                        fileName: assetId.slice(6) + '.png',
                        bytes: 64,
                        sha256: 'a'.repeat(64)
                      }))
                    }
                  }
                : {})
            }
          };
        },
        openFile: async input => {
          calls.opens.push(structuredClone(input));
          return { success: false, error: 'NOT_USED' };
        },
        dragFile: async input => {
          calls.drags.push(structuredClone(input));
          return { success: false, error: 'NOT_USED' };
        },
        dragFiles: async input => {
          calls.drags.push(structuredClone(input));
          return { success: false, error: 'NOT_USED' };
        }
      };

      window.nativeDraftsAPI = {
        put: async () => {},
        remove: async () => {},
        ready: async () => {},
        acknowledge: async () => {},
        onFlush: () => () => {},
        onState: () => () => {}
      };

      const app = createRoot(document.getElementById('root'));
      window.fixture = {
        reset: async () => {
          app.render(null);
          await new Promise(resolve => setTimeout(resolve, 0));
          snapshot = initialSnapshot();
          calls.handoffs.length = 0;
          calls.actions.length = 0;
          calls.opens.length = 0;
          calls.drags.length = 0;
          app.render(<WorkSetWindow key={++mountVersion} />);
        },
        invalidateAlpha: mode => {
          if (mode === 'unavailable') {
            snapshot = {
              ...snapshot,
              set: {
                ...snapshot.set,
                revision: snapshot.set.revision + 1,
                unavailableIds: ['asset:alpha']
              },
              assets: makeAssets(['beta', 'gamma'])
            };
          } else if (mode === 'removed') {
            snapshot = {
              ...snapshot,
              set: {
                ...snapshot.set,
                revision: snapshot.set.revision + 1,
                assetIds: ['asset:beta', 'asset:gamma'],
                unavailableIds: []
              },
              assets: makeAssets(['beta', 'gamma'])
            };
          } else {
            if (mode!=='replaced')throw Error('UNKNOWN_MODE:' + mode);
            snapshot={...snapshot,assets:snapshot.assets.map(a=>a.id==='asset:alpha'?{...a,revision:'rev-2',title:'alpha v2'}:a)};
          }
          listener?.(structuredClone(snapshot));
        },
        inspect: () => structuredClone(calls),
        unmount: () => app.unmount()
      };
    `
  }
})

await fs.writeFile(
  path.join(root, 'index.html'),
  `<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src data: dam-preview:; connect-src 'none'"><link rel="stylesheet" href="fixture.css"><div id="root"></div><script src="fixture.js"></script>`
)

const browser = await chromium.launch({ headless: true })
const errors = []
const externalRequests = []

try {
  const context = await browser.newContext({ viewport: { width: 1100, height: 900 } })
  const page = await context.newPage()
  page.setDefaultTimeout(6000)
  page.on('pageerror', error => errors.push(error.message))
  await context.route('**/*', route => {
    const url = route.request().url()
    if (url.startsWith('file:')) return route.continue()
    if (url.startsWith('dam-preview://preview/')) {
      return route.fulfill({ status: 200, contentType: 'image/png', body: syntheticPreviewPng })
    }
    externalRequests.push(url)
    return route.abort()
  })

  await page.goto(pathToFileURL(path.join(root, 'index.html')).href)
  await page.waitForFunction(() => Boolean(window.fixture))

  const reset = async () => {
    await page.evaluate(() => window.fixture.reset())
    await page.getByRole('button', { name: '查看参考 alpha', exact: true }).waitFor()
    await page.getByRole('button', { name: '查看参考 beta', exact: true }).waitFor()
    await page.getByRole('button', { name: '查看参考 gamma', exact: true }).waitFor()
  }

  const zipRequests = async () => {
    const state = await page.evaluate(() => window.fixture.inspect())
    return state.handoffs.filter(item => item.request.kind === 'zip')
  }

  const archiveSection = () => page.locator('section[aria-label="ZIP 归档"]')
  const zipPrepareButton = () => archiveSection().getByRole('button', { name: '准备 ZIP 归档', exact: true })
  const invalidSelectionNoticePattern = /失效|不可用|已移除|核对|重选|重新选择|变更|变化/

  const collectReviewText = async () =>
    page.evaluate(() => {
      const parts = []
      for (const el of document.querySelectorAll(
        '[role="alert"], section[aria-label="ZIP 归档"], div[aria-label="准备与拖出"]'
      )) {
        const text = el.textContent?.trim()
        if (text) parts.push(text)
      }
      return parts.join('\n')
    })

  const assertZipBlockedUntilReviewed = async forbiddenSummary => {
    const button = zipPrepareButton()
    if ((await button.count()) > 0 && !(await button.isDisabled())) {
      await button.click()
    }
    await page.evaluate(() => new Promise(resolve => setTimeout(resolve, 40)))
    const sent = await zipRequests()
    assert.deepEqual(
      sent,
      [],
      `${forbiddenSummary}: ZIP must not silently prepare with rewritten targets; got ${JSON.stringify(sent.map(s => s.request.assetIds))}`
    )
    const reviewText = await collectReviewText()
    assert.match(
      reviewText,
      invalidSelectionNoticePattern,
      `${forbiddenSummary}: user must see an explicit invalidation review prompt before preparing ZIP`
    )
  }

  await test('control: valid selection and default unselected ZIP targets still prepare expected order', async () => {
    await reset()
    await zipPrepareButton().click()
    await archiveSection().getByRole('button', { name: '用默认应用打开 ZIP', exact: true }).waitFor()
    assert.deepEqual((await zipRequests())[0].request.assetIds, ['asset:alpha', 'asset:beta', 'asset:gamma'])
    assert.deepEqual((await zipRequests())[0].request.expectedSources,['asset:alpha','asset:beta','asset:gamma'].map(assetId=>({assetId,revision:'rev-1'})))

    await page.getByRole('checkbox', { name: '选择参考 beta', exact: true }).check()
    await zipPrepareButton().click()
    await archiveSection().getByRole('button', { name: '用默认应用打开 ZIP', exact: true }).waitFor()
    assert.deepEqual((await zipRequests())[1].request.assetIds, ['asset:beta'])
  })

  await test('only A selected then A becomes unavailable: ZIP must not silently switch to B+C and must require review', async () => {
    await reset()
    await page.getByRole('checkbox', { name: '选择参考 alpha', exact: true }).check()
    await page.evaluate(() => window.fixture.invalidateAlpha('unavailable'))
    await page.getByText('素材暂不可用').waitFor()
    await assertZipBlockedUntilReviewed('only A selected -> A unavailable')
  })

  await test('only A selected then A removed from work set: ZIP must not silently switch to B+C and must require review', async () => {
    await reset()
    await page.getByRole('checkbox', { name: '选择参考 alpha', exact: true }).check()
    await page.evaluate(() => window.fixture.invalidateAlpha('removed'))
    await page.getByRole('button', { name: '查看参考 alpha', exact: true }).waitFor({ state: 'detached' })
    await assertZipBlockedUntilReviewed('only A selected -> A removed')
  })

  await test('A+B selected then A becomes unavailable: ZIP must not silently shrink to B and must require review', async () => {
    await reset()
    await page.getByRole('checkbox', { name: '选择参考 alpha', exact: true }).check()
    await page.getByRole('checkbox', { name: '选择参考 beta', exact: true }).check()
    await page.evaluate(() => window.fixture.invalidateAlpha('unavailable'))
    await page.getByText('素材暂不可用').waitFor()
    await assertZipBlockedUntilReviewed('A+B selected -> A unavailable')
  })

  await test('A+B selected then A removed from work set: ZIP must not silently shrink to B and must require review', async () => {
    await reset()
    await page.getByRole('checkbox', { name: '选择参考 alpha', exact: true }).check()
    await page.getByRole('checkbox', { name: '选择参考 beta', exact: true }).check()
    await page.evaluate(() => window.fixture.invalidateAlpha('removed'))
    await page.getByRole('button', { name: '查看参考 alpha', exact: true }).waitFor({ state: 'detached' })
    await assertZipBlockedUntilReviewed('A+B selected -> A removed')
  })

  await test('a version change invalidates a checked item until the replacement is explicitly selected',async()=>{
    await reset()
    await page.getByRole('checkbox',{name:'选择参考 alpha',exact:true}).check()
    await page.evaluate(()=>window.fixture.invalidateAlpha('replaced'))
    const item=page.getByRole('checkbox',{name:'选择参考 alpha v2',exact:true})
    await item.waitFor()
    await assertZipBlockedUntilReviewed('selected alpha replaced')
    await item.uncheck()
    await item.check()
    await zipPrepareButton().click()
    await archiveSection().getByRole('button',{name:'用默认应用打开 ZIP',exact:true}).waitFor()
    assert.deepEqual((await zipRequests())[0].request.assetIds,['asset:alpha'])
  })
  await test('archive all does not skip a missing reference without a selection',async()=>{
    await reset()
    await page.evaluate(()=>window.fixture.invalidateAlpha('unavailable'))
    await page.getByText('素材暂不可用').waitFor()
    await assertZipBlockedUntilReviewed('all includes missing alpha')
    await page.getByRole('checkbox',{name:'选择参考 beta',exact:true}).check()
    await zipPrepareButton().click()
    await archiveSection().getByRole('button',{name:'用默认应用打开 ZIP',exact:true}).waitFor()
    assert.deepEqual((await zipRequests())[0].request.assetIds,['asset:beta'])
  })
  await test('isolated browser stays free of page errors and external network requests', async () => {
    assert.deepEqual(errors, [], `Unexpected pageerror(s): ${errors.join('; ')}`)
    assert.deepEqual(externalRequests, [], `Unexpected external requests: ${externalRequests.join(', ')}`)
  })
} finally {
  await browser.close()
  assert.equal(path.dirname(root), await fs.realpath(os.tmpdir()))
  assert.ok(path.basename(root).startsWith('dam-work-set-archive-selection-'))
  await fs.rm(root, { recursive: true, force: true })
}
