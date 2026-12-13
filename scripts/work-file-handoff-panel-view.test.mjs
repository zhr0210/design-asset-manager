// Actual WorkFileHandoffPanel React regression in isolated Chromium;
// controlled actions only, no OS receiver or external network access.
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { pathToFileURL } from 'node:url'
import { build } from 'esbuild'
import { chromium } from 'playwright'

const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'dam-work-file-handoff-panel-')))
assert.equal(path.dirname(root), await fs.realpath(os.tmpdir()))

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
      import { WorkFileHandoffPanel } from './src/renderer/components/library/canvas/WorkFileHandoffPanel';

      const scope = {
        libraryIdentity: 'library:fixture',
        generation: 'generation:one',
        setId: 'work-set:fixture',
        assetId: 'asset:video'
      };

      const makeRetained = () => [
        {
          id: 'handoff:hist-a',
          fileName: 'clip 参考帧 1.0000000s.png',
          bytes: 256,
          sha256: 'a'.repeat(64),
          kind: 'reference-frame',
          status: 'prepared',
          message: '历史帧 A 副本已保留'
        },
        {
          id: 'handoff:hist-b',
          fileName: 'clip 参考帧 2.0000000s.png',
          bytes: 512,
          sha256: 'b'.repeat(64),
          kind: 'reference-frame',
          status: 'prepared',
          message: '历史帧 B 副本已保留'
        }
      ];

      let retained = makeRetained();
      let serial = 0;
      let mountVersion = 0;
      const calls = { handoffs: [], opens: [], clears: [] };

      const makeActions = ({ withOpen }) => ({
        list: async () => ({ success: true, value: structuredClone(retained) }),
        read: async () => ({ success: false, error: 'NOT_USED' }),
        write: async () => ({ success: false, error: 'NOT_USED' }),
        cancel: async () => ({ success: true, value: { message: 'Fixture cancel' } }),
        handoff: async request => {
          calls.handoffs.push(structuredClone(request));
          const id = 'handoff:new-' + ++serial;
          return {
            success: true,
            value: {
              id,
              fileName: 'regenerated-' + (request.frameId || request.kind) + '.png',
              bytes: 1024,
              sha256: 'c'.repeat(64),
              kind: request.kind,
              status: request.action === 'open' ? 'open-requested' : 'prepared',
              message: 'Controlled generated ' + (request.frameId || request.kind)
            }
          };
        },
        ...(withOpen
          ? {
              open: async id => {
                calls.opens.push(id);
                const found = retained.find(item => item.id === id);
                return {
                  success: true,
                  value: {
                    ...(found || retained[0]),
                    status: 'open-requested',
                    message: 'Controlled open existing ' + id
                  }
                };
              }
            }
          : {}),
        clear: async id => {
          calls.clears.push(id);
          retained = retained.filter(item => item.id !== id);
          return { success: true, value: { message: 'Controlled cleared ' + id } };
        }
      });

      const app = createRoot(document.getElementById('root'));
      window.fixture = {
        reset: async ({ withOpen = false, unavailable = false, frameId = 'frame:B' } = {}) => {
          app.render(null);
          await new Promise(resolve => setTimeout(resolve, 0));
          retained = makeRetained();
          if(unavailable)retained[0].unavailable='原件已变化，暂停交付。';
          calls.handoffs.length = 0;
          calls.opens.length = 0;
          calls.clears.length = 0;
          const actions = makeActions({ withOpen });
          app.render(
            <WorkFileHandoffPanel
              key={++mountVersion}
              scope={scope}
              frameId={frameId}
              video
              actions={actions}
            />
          );
        },
        inspect: () => structuredClone({ calls, retained }),
        unmount: () => app.unmount()
      };
    `
  }
})

await fs.writeFile(
  path.join(root, 'index.html'),
  `<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'none'"><div id="root"></div><script src="fixture.js"></script>`
)

const browser = await chromium.launch({ headless: true })
const errors = []
const externalRequests = []

try {
  const context = await browser.newContext({ viewport: { width: 1000, height: 800 } })
  const page = await context.newPage()
  page.setDefaultTimeout(6000)
  page.on('pageerror', error => errors.push(error.message))
  await context.route('**/*', route => {
    const url = route.request().url()
    if (url.startsWith('file:')) return route.continue()
    externalRequests.push(url)
    return route.abort()
  })

  await page.goto(pathToFileURL(path.join(root, 'index.html')).href)
  await page.waitForFunction(() => Boolean(window.fixture))

  const inspect = () => page.evaluate(() => window.fixture.inspect())
  const settle = () => page.evaluate(() => new Promise(resolve => setTimeout(resolve, 40)))
  const historySummary = () => page.locator('details > summary')
  const historyButton = name => page.locator('details ul button').filter({ hasText: name })
  const openButton = () => page.getByRole('button', { name: '用默认应用打开副本', exact: true })
  const clearTrigger = () => page.getByRole('button', { name: '清理这份交付副本', exact: true })
  const clearDialog = () => page.getByRole('alertdialog', { name: '清理交付副本', exact: true })
  const confirmClear = () => clearDialog().getByRole('button', { name: '接收应用已读完，清理副本', exact: true })

  await test('selecting historical A then opening without actions.open must not regenerate current frame B', async () => {
    await page.evaluate(() => window.fixture.reset({ withOpen: false, frameId: 'frame:B' }))
    await historySummary().waitFor()
    await historySummary().click()
    await historyButton('clip 参考帧 1.0000000s.png').click()
    await page.getByRole('status').filter({ hasText: 'clip 参考帧 1.0000000s.png' }).waitFor()

    const btn = openButton()
    const visible = (await btn.count()) > 0
    const disabled = visible ? await btn.isDisabled() : true
    if (visible && !disabled) {
      await btn.click()
      await settle()
    }

    const state = await inspect()
    assert.deepEqual(
      state.calls.handoffs,
      [],
      `opening selected history A must never regenerate current frame B via handoff; got ${JSON.stringify(state.calls.handoffs)}`
    )
    assert.equal(
      await page.getByRole('status').filter({ hasText: 'clip 参考帧 1.0000000s.png' }).count(),
      1,
      'selected history A receipt must remain intact rather than being replaced by regenerated frame B'
    )
    if (!disabled) {
      assert.ok(
        (await page.getByRole('alert').count()) > 0,
        'if open button stays enabled without actions.open, clicking it must surface an explicit alert instead of failing silently'
      )
    }
  })

  await test('control: selecting historical A with actions.open opens A directly without regenerating frame B', async () => {
    await page.evaluate(() => window.fixture.reset({ withOpen: true, frameId: 'frame:B' }))
    await historySummary().waitFor()
    await historySummary().click()
    await historyButton('clip 参考帧 1.0000000s.png').click()
    await openButton().click()
    await page.getByRole('status').filter({ hasText: 'Controlled open existing handoff:hist-a' }).waitFor()

    const state = await inspect()
    assert.deepEqual(state.calls.opens, ['handoff:hist-a'])
    assert.deepEqual(state.calls.handoffs, [])
  })

  await test('switching selection to B during cleanup confirmation for A must never delete B', async () => {
    await page.evaluate(() => window.fixture.reset({ withOpen: true, frameId: 'frame:B' }))
    await historySummary().waitFor()
    await historySummary().click()
    await historyButton('clip 参考帧 1.0000000s.png').click()
    await clearTrigger().click()
    await clearDialog().waitFor()

    const selectB = historyButton('clip 参考帧 2.0000000s.png')
    if (!(await selectB.isDisabled())) {
      await selectB.click()
      await settle()
    }

    if ((await clearDialog().count()) > 0) {
      await confirmClear().click()
      await settle()
    }

    const state = await inspect()
    assert.equal(
      state.calls.clears.includes('handoff:hist-b'),
      false,
      `switching selection to B during cleanup review of A must never delete B; clears=${JSON.stringify(state.calls.clears)}`
    )
    assert.ok(
      state.retained.some(item => item.id === 'handoff:hist-b'),
      'historical copy B must remain retained'
    )
  })

  await test('changing kind during cleanup confirmation for A then selecting B must never carry stale review onto B', async () => {
    await page.evaluate(() => window.fixture.reset({ withOpen: true, frameId: 'frame:B' }))
    await historySummary().waitFor()
    await historySummary().click()
    await historyButton('clip 参考帧 1.0000000s.png').click()
    await clearTrigger().click()
    await clearDialog().waitFor()

    const kindSelect = page.getByRole('combobox', { name: '交付内容', exact: true })
    if (!(await kindSelect.isDisabled())) {
      await kindSelect.selectOption('original')
      await settle()
    }

    const selectB = historyButton('clip 参考帧 2.0000000s.png')
    if (!(await selectB.isDisabled())) {
      await selectB.click()
      await settle()
    }

    if ((await clearDialog().count()) > 0) {
      await confirmClear().click()
      await settle()
    }

    const state = await inspect()
    assert.equal(
      state.calls.clears.includes('handoff:hist-b'),
      false,
      `changing kind during cleanup review of A and selecting B must never delete B; clears=${JSON.stringify(state.calls.clears)}`
    )
    assert.ok(
      state.retained.some(item => item.id === 'handoff:hist-b'),
      'historical copy B must remain retained'
    )
  })

  await test('unavailable history can be reviewed and cleared without open or download',async()=>{
    await page.evaluate(()=>window.fixture.reset({withOpen:true,unavailable:true}))
    await historySummary().click()
    await historyButton('clip 参考帧 1.0000000s.png').click()
    await page.getByText('原件已变化，暂停交付。',{exact:true}).first().waitFor()
    assert.equal(await openButton().isDisabled(),true)
    assert.equal(await page.getByRole('link',{name:'下载交付副本'}).count(),0)
    await clearTrigger().click()
    await confirmClear().click()
    await clearDialog().waitFor({state:'detached'})
    const state=await inspect()
    assert.deepEqual(state.calls,{handoffs:[],opens:[],clears:['handoff:hist-a']})
  })

  await test('isolated browser stays free of page errors and external network requests', async () => {
    assert.deepEqual(errors, [], `Unexpected pageerror(s): ${errors.join('; ')}`)
    assert.deepEqual(externalRequests, [], `Unexpected external requests: ${externalRequests.join(', ')}`)
  })
} finally {
  await browser.close()
  assert.equal(path.dirname(root), await fs.realpath(os.tmpdir()))
  assert.ok(path.basename(root).startsWith('dam-work-file-handoff-panel-'))
  await fs.rm(root, { recursive: true, force: true })
}
