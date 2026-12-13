// Standalone test harness for WorkMediaPanel and WorkFileHandoffPanel user-behavior regressions.
// Uses only synthetic media, isolated temp directories, and the real work-media contracts.
// This is component/wiring verification, not formal desktop/browser Computer Use acceptance.
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import fsSync from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'

// 100% synthetic 16x16 solid #336699 10-second VP8 WebM (generated from lavfi color source).
const SYNTHETIC_WEBM_BASE64 =
  'GkXfo59ChoEBQveBAULygQRC84EIQoKEd2VibUKHgQJChYECGFOAZwEAAAAAAAOdEU2bdLpNu4tTq4QVSalmU6yBoU27i1OrhBZUrmtTrIHYTbuMU6uEElTDZ1OsggE0TbuMU6uEHFO7a1OsggOH7AEAAAAAAABZAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAVSalmsirXsYMPQkBNgI1MYXZmNjMuMTYuMTAwV0GNTGF2ZjYzLjE2LjEwMESJiEDDiAAAAAAAFlSua9euAQAAAAAAAE7XgQFzxYji4NtO86VhLJyBACK1nIN1bmSIgQCGhVZfVlA4g4EBI+ODhDuaygDgkLCBELqBEJqBAlWwhFW5gQFV7oEA7AEAAAAAAAACAAASVMNn/HNzoGPAgGfImkWjh0VOQ09ERVJEh41MYXZmNjMuMTYuMTAwc3PWY8CLY8WI4uDbTvOlYSxnyKFFo4dFTkNPREVSRIeUTGF2YzYzLjI0LjEwMCBsaWJ2cHhnyKFFo4hEVVJBVElPTkSHkzAwOjAwOjEwLjAwMDAwMDAwMAAfQ7Z1QRbngQCjuoEAAIDwAgCdASoQABAAAEcIhYWImYSIAgICdaoD+AP4Ag1N7gD++sQ//3OAVIbP8df/27NMY/f3JgCjqYED6ACxAQABEBAAGAAwP/QMAO8A/vrEP/9zgFSGz/HX/9uzTGP39yYAo6mBB9AAsQEAARAQABgAMD/0DADvAP76xD//c4BUhs/x1//bs0xj9/cmAKOpgQu4ALEBAAEQEAAYADA/9AwA7wD++sQ//3OAVIbP8df/27NMY/f3JgCjqYEPoACxAQABEBAAGAAwP/QMAO8A/vrEP/9zgFSGz/HX/9uzTGP39yYAo6mBE4gAsQEAARAQABgAMD/0DADvAP76xD//c4BUhs/x1//bs0xj9/cmAB9DtnVAsOeCF3CjqYEAAACxAQABEBAAGAAwP/QMAO8A/vrEP/9zgFSGz/HX/9uzTGP39yYAo6mBA+gAsQEAARAQFGAAwP/QMAO8AP76xD//c4BUhs/x1//bs0xj9/cmAKOpgQfQALEBAAEQEAAYADA/9AwA7wD++sQ//3OAVIbP8df/27NMY/f3JgCjqYELuACxAQABEBAAGAAwP/QMAO8A/vrEP/9zgFSGz/HX/9uzTGP39yYAHFO7a5G7j7OBALeK94EB8YIBtfCBAw=='

function resolveNodeModulesRoot() {
  const candidates = [
    path.resolve('node_modules'),
    ...(process.env.DAM_TEST_NODE_MODULES ? [path.resolve(process.env.DAM_TEST_NODE_MODULES)] : []),
    ...(process.env.NODE_PATH
      ? process.env.NODE_PATH.split(path.delimiter).filter(Boolean).map(dir => path.resolve(dir))
      : [])
  ]
  for (const dir of candidates) {
    if (fsSync.existsSync(path.join(dir, 'esbuild')) && fsSync.existsSync(path.join(dir, 'playwright'))) {
      return dir
    }
  }
  throw new Error(
    'Unable to locate node_modules containing esbuild and playwright. Run from a checkout with node_modules or set NODE_PATH / DAM_TEST_NODE_MODULES.'
  )
}

function createFixtureSource(videoFileName) {
  return `
import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { WorkMediaPanel } from './src/renderer/components/library/canvas/WorkMediaPanel';
import { WorkFileHandoffPanel } from './src/renderer/components/library/canvas/WorkFileHandoffPanel';
import { installWorkspaceClient } from './src/renderer/workspace-client';
import { flushWorkspaceDrafts, currentWorkspaceDraft, clearWorkspaceDraftView } from './src/renderer/workspace-drafts';
import { WorkspaceConnectionError } from './src/shared/client/workspace-connection-error';
import {
  validateWorkMediaScope,
  validateWorkMediaWrite,
  validateWorkHandoff
} from './src/shared/contracts/work-media.contract';

const clone = value => structuredClone(value);
const makeFrameSvg = label =>
  'data:image/svg+xml,' +
  encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" width="96" height="64"><rect width="96" height="64" fill="#335c81"/><text x="8" y="36" fill="#ffffff" font-size="12" font-family="sans-serif">' +
      label +
      '</text></svg>'
  );

const DEFAULT_SCOPE = {
  libraryIdentity: 'library:synthetic-media',
  generation: 'generation:synthetic-1',
  setId: 'work-set:synthetic-1',
  assetId: 'asset:synthetic-video'
};

const makeFrame = ({ id, ticks, position, note = '', requestId }) => ({
  id,
  assetId: DEFAULT_SCOPE.assetId,
  sourceGeneration: 'sha256:' + 'a'.repeat(64),
  requestedTicks: ticks,
  actualTicks: ticks,
  timeBase: 10000000,
  position,
  note,
  pngSha256: 'b'.repeat(64),
  createdAt: '2026-12-14T00:00:00.000Z',
  method: 'synthetic-decoder',
  transform: 'decoded-video-frame/sharp/png/full-resolution/v1',
  _requestId: requestId || ('seed:' + id)
});

const state = {
  scope: clone(DEFAULT_SCOPE),
  snapshot: null,
  requestHistory: new Map(),
  retained: [],
  drafts: new Map(),
  dirtyFlag: false,
  closedCount: 0,
  receiptSeq: 0,
  frameSeq: 10,
  fault: {
    captureLoseAfterCommit: false,
    captureLoseBeforeCommit: false,
    saveLoseAfterCommit: false,
    failNextReads: 0,
    readFailureMode: 'throw'
  },
  calls: {
    reads: [],
    writes: [],
    handoffs: [],
    opens: [],
    clears: [],
    cancels: 0,
    decodeCount: 0
  }
};

function publicSnapshot() {
  const s = clone(state.snapshot);
  s.frames = s.frames.map(({ _requestId, ...frame }) => ({...frame, requestId:_requestId}));
  return s;
}

function resetHost(config = {}) {
  state.scope = { ...DEFAULT_SCOPE, ...(config.scope || {}) };
  state.requestHistory.clear();
  state.retained = [];
  state.drafts.clear();
  state.dirtyFlag = false;
  state.closedCount = 0;
  state.receiptSeq = 0;
  state.frameSeq = 10;
  state.fault = {
    captureLoseAfterCommit: false,
    captureLoseBeforeCommit: false,
    saveLoseAfterCommit: false,
    failNextReads: 0,
    readFailureMode: 'throw'
  };
  state.calls = {
    reads: [],
    writes: [],
    handoffs: [],
    opens: [],
    clears: [],
    cancels: 0,
    decodeCount: 0
  };
  const frames = (config.frames || [
    { id: 'reference-frame:1', ticks: 10_000_000, note: '初始帧1备注' },
    { id: 'reference-frame:2', ticks: 20_000_000, note: '初始帧2备注' }
  ]).map((item, position) => makeFrame({ ...item, position }));
  for (const frame of frames) {
    state.requestHistory.set(frame._requestId, {
      requestedTicks: frame.requestedTicks,
      sourceGeneration: frame.sourceGeneration,
      frameId: frame.id
    });
  }
  state.snapshot = {
    schemaVersion: 17,
    sessionToken: 'session:synthetic-1',
    setRevision: 1,
    revision: config.revision ?? 1,
    assetId: state.scope.assetId,
    sourceGeneration: 'sha256:' + 'a'.repeat(64),
    sourceUrl: config.sourceUrl ?? 'https://example.org/synthetic-clip',
    positionTicks: config.positionTicks ?? 0,
    selectedFrameId: config.selectedFrameId !== undefined ? config.selectedFrameId : (frames[0]?.id ?? null),
    durationTicks: 100_000_000,
    frames
  };
}

resetHost();

const draftKey = s => JSON.stringify([s.libraryIdentity, s.generation, s.kind, s.entityId]);
installWorkspaceClient({
  mediaUrl: ref => {
    const parts = ref.replace('dam-workmedia://media/', '').split('/');
    if (parts.length >= 5) return makeFrameSvg(decodeURIComponent(parts[4]).slice(-6));
    return './' + ${JSON.stringify(videoFileName)};
  },
  transitions: {
    ready: async () => {},
    pending: async () => null,
    onState: () => () => {},
    onFlush: () => () => {},
    onReview: () => () => {}
  },
  drafts: {
    list: async () => clone([...state.drafts.values()]),
    put: async input => {
      const record = { ...clone(input), id: 'draft:work-media', revision: 1, updatedAt: Date.now(), clientKind: 'browser', owned: true, activeElsewhere: false };
      state.drafts.set(draftKey(input), record);
      return clone(record);
    },
    remove: async input => {
      state.drafts.delete(draftKey(input));
      return { success: true };
    }
  }
});

const actions = {
  read: async raw => {
    const scope = validateWorkMediaScope(raw);
    state.calls.reads.push(clone(scope));
    if (state.fault.failNextReads > 0) {
      state.fault.failNextReads--;
      if (state.fault.readFailureMode === 'error-result') {
        return { success: false, code: 'WORK_MEDIA_OFFLINE', error: '连接暂时不可用，请稍后核对。' };
      }
      throw new WorkspaceConnectionError('连接暂时中断，无法确认视频参考状态。');
    }
    return { success: true, value: publicSnapshot() };
  },
  write: async raw => {
    const request = validateWorkMediaWrite(raw);
    state.calls.writes.push(clone(request));
    const current = state.snapshot;
    const c = request.command;

    // Exact idempotent replay semantics from src/main/work-mode/work-media-storage.ts
    if (c.kind === 'capture') {
      const prior = state.requestHistory.get(c.requestId);
      if (prior) {
        if (
          request.sessionToken !== current.sessionToken ||
          prior.requestedTicks !== c.requestedTicks ||
          prior.sourceGeneration !== current.sourceGeneration
        ) {
          return { success: false, code: 'WORK_MEDIA_FAILED', error: '选帧请求身份冲突，请核对既有结果。' };
        }
        return { success: true, value: publicSnapshot() };
      }
      if (state.fault.captureRejected) return {success:false,code:'WORK_MEDIA_FAILED',error:'解码器无法读取当前位置，请换一个时间。'};
      if (state.fault.captureLoseBeforeCommit) {
        state.fault.captureLoseBeforeCommit = false;
        throw new WorkspaceConnectionError('未收到完整回执。请检查保存结果，勿重复提交。');
      }
    }

    if (request.sessionToken !== current.sessionToken || request.expectedRevision !== current.revision) {
      return { success: false, code: 'WORK_MEDIA_FAILED', error: '视频参考已变化，当前输入保留，请核对已保存内容后重试。' };
    }

    if (c.kind === 'save') {
      if (
        c.frames.length !== current.frames.length ||
        c.frames.some(f => !current.frames.some(old => old.id === f.id)) ||
        (c.selectedFrameId !== null && !c.frames.some(f => f.id === c.selectedFrameId))
      ) {
        return { success: false, code: 'WORK_MEDIA_FAILED', error: '帧列表已变化，请保留当前备注并核对。' };
      }
      if (current.durationTicks !== null && c.positionTicks >= current.durationTicks) {
        return { success: false, code: 'WORK_MEDIA_FAILED', error: '播放位置超过视频时长。' };
      }
      const byId = new Map(current.frames.map(f => [f.id, f]));
      current.frames = c.frames.map((item, position) => ({ ...byId.get(item.id), position, note: item.note }));
      current.sourceUrl = c.sourceUrl;
      current.positionTicks = c.positionTicks;
      current.selectedFrameId = c.selectedFrameId;
      current.revision = current.revision > 0 ? current.revision + 1 : 1;
      if (state.fault.saveLoseAfterCommit) {
        state.fault.saveLoseAfterCommit = false;
        throw new WorkspaceConnectionError('未收到完整回执。请检查保存结果，勿重复提交。');
      }
      return { success: true, value: publicSnapshot() };
    }

    if (c.kind === 'remove') {
      if (!current.frames.some(f => f.id === c.frameId)) {
        return { success: false, code: 'WORK_MEDIA_FAILED', error: '参考帧已移除，请重新读取。' };
      }
      current.frames = current.frames.filter(f => f.id !== c.frameId).map((f, position) => ({ ...f, position }));
      if (current.selectedFrameId === c.frameId) current.selectedFrameId = null;
      current.revision = current.revision > 0 ? current.revision + 1 : 1;
      return { success: true, value: publicSnapshot() };
    }

    if (c.kind === 'capture') {
      state.calls.decodeCount++;
      const id = 'reference-frame:' + ++state.frameSeq;
      const frame = makeFrame({
        id,
        ticks: c.requestedTicks,
        position: current.frames.length,
        note: '',
        requestId: c.requestId
      });
      current.frames.push(frame);
      current.positionTicks = frame.actualTicks;
      current.selectedFrameId = frame.id;
      current.revision = current.revision + 1;
      state.requestHistory.set(c.requestId, {
        requestedTicks: c.requestedTicks,
        sourceGeneration: current.sourceGeneration,
        frameId: frame.id
      });
      if (state.fault.captureLoseAfterCommit) {
        state.fault.captureLoseAfterCommit = false;
        throw new WorkspaceConnectionError('未收到完整回执。请检查保存结果，勿重复提交。');
      }
      return { success: true, value: publicSnapshot() };
    }

    return { success: false, code: 'WORK_MEDIA_FAILED', error: '视频操作无效。' };
  },
  cancel: async () => {
    state.calls.cancels++;
    return { success: true, value: { message: '本窗操作的取消请求已处理。' } };
  },
  handoff: async raw => {
    const request = validateWorkHandoff(raw);
    state.calls.handoffs.push(clone(request));
    if (request.kind === 'reference-frame') {
      const exists = state.snapshot.frames.some(f => f.id === request.frameId);
      if (!exists) {
        return { success: false, code: 'WORK_MEDIA_FAILED', error: '所选参考帧已变化，请重新选择。' };
      }
    }
    const n = ++state.receiptSeq;
    const ext = request.kind === 'reference-frame' ? 'png' : request.kind === 'original' ? 'mp4' : 'png';
    const receipt = {
      id: 'handoff:' + String(n).padStart(8, '0') + '-0000-4000-8000-000000000000',
      fileName: 'synthetic-' + request.kind + '-' + n + '.' + ext,
      bytes: request.kind === 'original' ? 4096 : 512,
      sha256: 'c'.repeat(64),
      kind: request.kind,
      status: request.action === 'open' ? 'open-requested' : 'prepared',
      message: 'Synthetic ' + request.kind + ' ' + request.action + ' #' + n
    };
    state.retained.push(receipt);
    return { success: true, value: clone(receipt) };
  },
  open: async id => {
    state.calls.opens.push(id);
    const found = state.retained.find(r => r.id === id);
    if (!found) return { success: false, code: 'WORK_HANDOFF_NOT_FOUND', error: '交付副本不存在。' };
    const updated = { ...found, status: 'open-requested', message: 'Synthetic opened ' + id };
    return { success: true, value: updated };
  },
  list: async raw => {
    validateWorkMediaScope(raw);
    return { success: true, value: clone(state.retained) };
  },
  clear: async id => {
    state.calls.clears.push(id);
    state.retained = state.retained.filter(r => r.id !== id);
    return { success: true, value: { message: 'Synthetic cleared ' + id } };
  }
};

let controller = null;
function HarnessApp() {
  const [view, setView] = useState({ mode: 'none', mountKey: 0, handoffFrameId: undefined, handoffScope: clone(DEFAULT_SCOPE) });
  controller = setView;
  if (view.mode === 'panel') {
    return (
      <WorkMediaPanel
        key={view.mountKey}
        scope={state.scope}
        title="合成视频样片"
        actions={actions}
        onDirty={dirty => { state.dirtyFlag = dirty; }}
        close={() => {
          state.closedCount++;
          setView(prev => ({ ...prev, mode: 'none' }));
        }}
      />
    );
  }
  if (view.mode === 'handoff') {
    return (
      <main>
        <WorkFileHandoffPanel
          key={view.mountKey}
          scope={view.handoffScope}
          frameId={view.handoffFrameId}
          video={true}
          actions={actions}
        />
      </main>
    );
  }
  return <main data-testid="closed-host">工作集视图</main>;
}

const root = createRoot(document.getElementById('root'));
root.render(<HarnessApp />);

let mountSerial = 0;
window.fixture = {
  mountPanel: config => {
    clearWorkspaceDraftView();
    resetHost(config);
    controller({ mode: 'panel', mountKey: ++mountSerial, handoffFrameId: undefined, handoffScope: clone(state.scope) });
  },
  reopenPanel: () => {
    controller({ mode: 'panel', mountKey: ++mountSerial, handoffFrameId: undefined, handoffScope: clone(state.scope) });
  },
  unmountPanel: () => {
    controller(prev => ({ ...prev, mode: 'none' }));
  },
  mountHandoff: ({ frameId, config } = {}) => {
    clearWorkspaceDraftView();
    resetHost(config);
    controller({ mode: 'handoff', mountKey: ++mountSerial, handoffFrameId: frameId, handoffScope: clone(state.scope) });
  },
  setHandoffFrameId: frameId => {
    controller(prev => ({ ...prev, handoffFrameId: frameId }));
  },
  setHandoffScopeAsset: assetId => {
    controller(prev => ({ ...prev, handoffScope: { ...prev.handoffScope, assetId }, handoffFrameId: undefined }));
  },
  remoteRemoveFrame: frameId => {
    const s = state.snapshot;
    s.frames = s.frames.filter(f => f.id !== frameId).map((f, position) => ({ ...f, position }));
    if (s.selectedFrameId === frameId) s.selectedFrameId = null;
    s.revision++;
  },
  remoteUpdateNote: (frameId, note) => {
    const s = state.snapshot;
    const target = s.frames.find(f => f.id === frameId);
    if (!target) throw new Error('REMOTE_FRAME_NOT_FOUND:' + frameId);
    target.note = note;
    s.revision++;
  },
  remoteAddFrame: (id, ticks, note = '') => {
    const s = state.snapshot;
    const frame = makeFrame({ id, ticks, position: s.frames.length, note, requestId: 'remote:' + id });
    s.frames.push(frame);
    state.requestHistory.set(frame._requestId, {
      requestedTicks: ticks,
      sourceGeneration: s.sourceGeneration,
      frameId: id
    });
    s.revision++;
  },
  setFault: patch => {
    Object.assign(state.fault, patch);
  },
  flushDrafts: () => flushWorkspaceDrafts(),
  inspect: () =>
    clone({
      snapshot: publicSnapshot(),
      calls: state.calls,
      retained: state.retained,
      drafts: [...state.drafts.values()],
      localDraft:
        currentWorkspaceDraft({
          libraryIdentity: state.scope.libraryIdentity,
          generation: state.scope.generation,
          kind: 'work-media',
          entityId: state.scope.setId + '~' + state.scope.assetId
        }) ?? null,
      dirtyFlag: state.dirtyFlag,
      closedCount: state.closedCount
    })
};
`
}

export async function withWorkMediaHarness(runTests) {
  const nodeModulesRoot = resolveNodeModulesRoot()
  const req = createRequire(path.join(nodeModulesRoot, '_resolve.js'))
  const { build } = req('esbuild')
  const { chromium } = req('playwright')

  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'dam-work-media-conflict-view-')))
  assert.equal(path.dirname(root).toLowerCase(), (await fs.realpath(os.tmpdir())).toLowerCase())

  const videoFileName = 'synthetic-video.webm'
  await fs.writeFile(path.join(root, videoFileName), Buffer.from(SYNTHETIC_WEBM_BASE64, 'base64'))
  await build({
    absWorkingDir: process.cwd(),
    nodePaths: [nodeModulesRoot],
    bundle: true,
    platform: 'browser',
    format: 'iife',
    outfile: path.join(root, 'fixture.js'),
    logLevel: 'silent',
    stdin: {
      resolveDir: process.cwd(),
      loader: 'jsx',
      contents: createFixtureSource(videoFileName)
    }
  })

  await fs.writeFile(
    path.join(root, 'index.html'),
    '<!doctype html><meta charset="utf-8">' +
      '<meta http-equiv="Content-Security-Policy" content="default-src \'self\'; script-src \'self\'; style-src \'self\' \'unsafe-inline\'; img-src \'self\' data:; media-src \'self\' data: blob:; connect-src \'none\'">' +
      '<link rel="stylesheet" href="fixture.css"><div id="root"></div><script src="fixture.js"></script>'
  )

  const browser = await chromium.launch({ headless: true, args: ['--no-sandbox', '--disable-setuid-sandbox'] })
  try {
    const context = await browser.newContext({ viewport: { width: 1280, height: 1000 } })
    const externalRequests = []
    await context.route('**/*', route => {
      if (route.request().url().startsWith('file:')) return route.continue()
      externalRequests.push(route.request().url())
      return route.abort()
    })

    const withPage = async fn => {
      const page = await context.newPage()
      page.setDefaultTimeout(4500)
      const pageErrors = []
      const consoleErrors = []
      page.on('pageerror', err => pageErrors.push(err.message))
      page.on('console', msg => {
        if (msg.type() === 'error') consoleErrors.push(msg.text())
      })
      try {
        await page.goto(pathToFileURL(path.join(root, 'index.html')).href)
        await page.waitForFunction(() => Boolean(window.fixture))
        const inspect = () => page.evaluate(() => window.fixture.inspect())
        const mountPanel = async (config = {}) => {
          await page.evaluate(cfg => window.fixture.mountPanel(cfg), config)
          const dialog = page.getByRole('dialog', { name: '视频参考 合成视频样片', exact: true })
          await dialog.waitFor()
          await page.waitForFunction(() => {
            const v = document.querySelector('video')
            return Boolean(v && v.readyState >= 1 && Number.isFinite(v.duration) && v.duration > 0)
          })
          return dialog
        }
        const reopenPanel = async () => {
          await page.evaluate(() => window.fixture.reopenPanel())
          const dialog = page.getByRole('dialog', { name: '视频参考 合成视频样片', exact: true })
          await dialog.waitFor()
          await page.waitForFunction(() => {
            const v = document.querySelector('video')
            return Boolean(v && v.readyState >= 1 && Number.isFinite(v.duration) && v.duration > 0)
          })
          return dialog
        }
        const mountHandoff = async (options = {}) => {
          await page.evaluate(opts => window.fixture.mountHandoff(opts), options)
          const section = page.getByRole('region', { name: '交付文件', exact: true })
          await section.waitFor()
          return section
        }
        const expandAllDetails = async container => {
          const summaries = container.locator('details:not([open]) > summary')
          const count = await summaries.count()
          for (let i = 0; i < count; i++) {
            await summaries.nth(0).click()
          }
        }
        await fn({ page, pageErrors, consoleErrors, inspect, mountPanel, reopenPanel, mountHandoff, expandAllDetails })
        assert.deepEqual(pageErrors, [], 'Unexpected uncaught page errors: ' + pageErrors.join('; '))
      } finally {
        await page.close()
      }
    }

    await runTests({ withPage })
    assert.deepEqual(externalRequests, [], 'Synthetic component test must never issue external requests')
    await context.close()
  } finally {
    await browser.close()
    assert.equal(path.dirname(root), await fs.realpath(os.tmpdir()))
    assert.ok(path.basename(root).startsWith('dam-work-media-conflict-view-'))
    await fs.rm(root, { recursive: true, force: true })
  }
}
