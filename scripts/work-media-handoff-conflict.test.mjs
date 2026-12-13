// Issue #37 / #61 TDD: User-behavior regressions for formal WorkMediaPanel and WorkFileHandoffPanel.
// Runs real React components in headless Chromium against a synthetic Host adapter that enforces
// the real src/shared/contracts/work-media.contract.ts validators and work-media-storage/handoff rules.
//
// Semantic UI notes (not rigid copy contracts):
// - Priority 1 (removed selected frame): when a selected reference frame is removed remotely, handoff
//   must pause (blocking delivery with a clear notice; select[aria-label="交付内容"] must not silently
//   become an enabled "original" delivery) until the user explicitly selects another valid reference
//   frame or explicitly selects another handoff kind (such as "original") in select[aria-label="交付内容"].
// - Priority 2 (concurrent note/frame-set updates): remote frame notes must be inspectable during
//   conflict; adopting the remote version must never silently overwrite remote frame notes, must keep
//   local drafts/conflicts reviewable (in text or read-only fields), and must reconcile added/removed
//   frames so saving can recover.
// - Priority 3 (lost capture confirmation): after a capture write loses confirmation, the panel must
//   not blindly dispatch a new capture write with a new requestId before reconciling saved state,
//   must not leak unhandled rejections when follow-up reads fail, and must recover committed frames
//   without wedging the frame list or duplicating decodes.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { withWorkMediaHarness } from './work-media-handoff-conflict.harness.mjs'

const ADOPT_REMOTE_BUTTON = /采用.*(当前|远端|最新)|载入.*(当前|远端|最新)/
const VERIFY_RESULT_BUTTON = /核对.*(保存|捕获|结果|状态|参考)|检查.*(保存|捕获|结果)|重新读取|刷新.*(状态|参考)|恢复.*(请求|捕获)/

async function dialogInspectableText(dialog) {
  return dialog.evaluate(el => {
    const parts = [el.innerText]
    for (const field of el.querySelectorAll('textarea, input')) {
      if ('value' in field && typeof field.value === 'string') parts.push(field.value)
    }
    return parts.join('\n')
  })
}

async function waitForPanelSettled(dialog) {
  await dialog.page().waitForFunction(() => {
    const fieldset = document.querySelector('.work-media-dialog fieldset')
    return Boolean(fieldset && !fieldset.hasAttribute('disabled'))
  })
}

async function assertHandoffPausedAndNeverAutoOriginal(section, inspect, contextLabel) {
  const prepareBtn = section.getByRole('button', { name: '准备交付副本', exact: true })
  const openBtn = section.getByRole('button', { name: '用默认应用打开副本', exact: true })
  const kindSelect = section.getByRole('combobox', { name: '交付内容', exact: true })

  const beforeOriginalCount = (await inspect()).calls.handoffs.filter(h => h.kind === 'original').length
  const prepareDisabled = await prepareBtn.isDisabled()
  const openDisabled = await openBtn.isDisabled()
  const selectedKind = await kindSelect.inputValue()

  if (!prepareDisabled) {
    // If the button remained enabled, clicking it must STILL never silently deliver the video original.
    await prepareBtn.click()
    await section.page().waitForTimeout(150)
  }
  if (!openDisabled) {
    await openBtn.click()
    await section.page().waitForTimeout(150)
  }

  const afterOriginalCount = (await inspect()).calls.handoffs.filter(h => h.kind === 'original').length
  assert.equal(
    afterOriginalCount,
    beforeOriginalCount,
    `${contextLabel}: removing the selected reference frame must NEVER auto-switch handoff to video original (select value was "${selectedKind}", prepareDisabled=${prepareDisabled}, openDisabled=${openDisabled})`
  )

  // User must see clear paused/unavailable feedback (either buttons disabled with notice or alert refusing delivery).
  const notices = await section.locator('[role="alert"], [role="status"]').allInnerTexts()
  const panelText = (await section.innerText()) + '\n' + notices.join('\n')
  assert.ok(
    (prepareDisabled && openDisabled) || /参考帧|移除|变化|重新选择|暂停|不可用/.test(panelText),
    `${contextLabel}: handoff must explicitly pause or explain that the selected reference frame is unavailable`
  )
}

await withWorkMediaHarness(async ({ withPage }) => {
  // =========================================================================
  // Priority 1: Selected reference frame removed by another client
  // =========================================================================

  await test('P1.1 WorkMediaPanel: remote removal of selected frame pauses handoff instead of auto-switching to video original; explicit reselection restores handoff', async () =>
    withPage(async ({ page, inspect, mountPanel }) => {
      const dialog = await mountPanel({
        frames: [
          { id: 'reference-frame:1', ticks: 10_000_000, note: '第一帧' },
          { id: 'reference-frame:2', ticks: 20_000_000, note: '第二帧' }
        ],
        selectedFrameId: 'reference-frame:1'
      })
      const handoff = dialog.getByRole('region', { name: '交付文件', exact: true })
      const kindSelect = handoff.getByRole('combobox', { name: '交付内容', exact: true })
      const prepareBtn = handoff.getByRole('button', { name: '准备交付副本', exact: true })
      assert.equal(await kindSelect.inputValue(), 'reference-frame')

      // Another client removes the currently selected frame:1.
      await page.evaluate(() => window.fixture.remoteRemoveFrame('reference-frame:1'))
      // User triggers a save attempt so WorkMediaPanel reads the updated remote snapshot (rev 2, frame:1 gone).
      await dialog.getByRole('button', { name: '保存视频参考设置', exact: true }).click()
      await waitForPanelSettled(dialog)

      // Continuing handoff without explicit reselection must NOT auto-deliver video original MP4.
      await assertHandoffPausedAndNeverAutoOriginal(handoff, inspect, 'P1.1 after remote removal')

      // Recovery path A: explicitly reselect the surviving reference frame (frame:2).
      const adoptBtn = dialog.getByRole('button', { name: ADOPT_REMOTE_BUTTON })
      if ((await adoptBtn.count()) > 0) {
        await adoptBtn.first().click()
      }
      const survivingSelectBtn = dialog.locator('.work-frame-list button[aria-label^="选择参考帧"]').first()
      await survivingSelectBtn.waitFor()
      await survivingSelectBtn.click()
      assert.equal(await kindSelect.inputValue(), 'reference-frame')
      assert.equal(await prepareBtn.isDisabled(), false)
      await prepareBtn.click()
      await handoff.getByRole('status').filter({ hasText: 'Synthetic reference-frame prepare' }).waitFor()

      const afterFrameReselect = await inspect()
      assert.equal(afterFrameReselect.calls.handoffs.filter(h => h.kind === 'original').length, 0)
      assert.deepEqual(
        afterFrameReselect.calls.handoffs.at(-1),
        {
          libraryIdentity: 'library:synthetic-media',
          generation: 'generation:synthetic-1',
          setId: 'work-set:synthetic-1',
          assetId: 'asset:synthetic-video',
          kind: 'reference-frame',
          frameId: 'reference-frame:2',
          action: 'prepare'
        },
        'Explicitly selecting the surviving reference frame must hand off that frame'
      )

      // Recovery path B: now remote removes frame:2 too (0 frames left), pausing handoff again,
      // then the user EXPLICITLY chooses original MP4 from the selector.
      await page.evaluate(() => window.fixture.remoteRemoveFrame('reference-frame:2'))
      await dialog.getByRole('button', { name: '保存视频参考设置', exact: true }).click()
      await waitForPanelSettled(dialog)
      await assertHandoffPausedAndNeverAutoOriginal(handoff, inspect, 'P1.1 after last frame removed')

      await kindSelect.selectOption('original')
      assert.equal(await prepareBtn.isDisabled(), false)
      await prepareBtn.click()
      await handoff.getByRole('status').filter({ hasText: 'Synthetic original prepare' }).waitFor()
      assert.equal((await inspect()).calls.handoffs.at(-1).kind, 'original')
    }))

  await test('P1.2 WorkMediaPanel: reopening a draft whose selected frame was removed remotely does not auto-switch handoff to video original', async () =>
    withPage(async ({ page, inspect, mountPanel, reopenPanel }) => {
      let dialog = await mountPanel({
        frames: [
          { id: 'reference-frame:1', ticks: 10_000_000, note: '第一帧' },
          { id: 'reference-frame:2', ticks: 20_000_000, note: '第二帧' }
        ],
        selectedFrameId: 'reference-frame:1'
      })
      // Create a local draft while frame:1 is selected, then close the panel.
      await dialog.getByRole('textbox', { name: '参考帧 2 备注', exact: true }).fill('离开前的草稿')
      await dialog.getByRole('button', { name: '返回工作集', exact: true }).click()
      await page.getByTestId('closed-host').waitFor()

      // Another client removes frame:1 while panel is closed.
      await page.evaluate(() => window.fixture.remoteRemoveFrame('reference-frame:1'))

      // Reopen panel: local draft still points to removed frame:1 while fresh snapshot has only frame:2.
      dialog = await reopenPanel()
      const handoff = dialog.getByRole('region', { name: '交付文件', exact: true })
      await assertHandoffPausedAndNeverAutoOriginal(handoff, inspect, 'P1.2 draft reopen after remote removal')
    }))

  await test('P1.3 WorkFileHandoffPanel: losing selected frameId on the same video scope pauses handoff instead of auto-switching to video original', async () =>
    withPage(async ({ page, inspect, mountHandoff }) => {
      const handoff = await mountHandoff({
        frameId: 'reference-frame:1',
        config: {
          frames: [
            { id: 'reference-frame:1', ticks: 10_000_000, note: '第一帧' },
            { id: 'reference-frame:2', ticks: 20_000_000, note: '第二帧' }
          ],
          selectedFrameId: 'reference-frame:1'
        }
      })
      const kindSelect = handoff.getByRole('combobox', { name: '交付内容', exact: true })
      const prepareBtn = handoff.getByRole('button', { name: '准备交付副本', exact: true })
      assert.equal(await kindSelect.inputValue(), 'reference-frame')

      // Selected frame disappears on the same video scope.
      await page.evaluate(() => {
        window.fixture.remoteRemoveFrame('reference-frame:1')
        window.fixture.setHandoffFrameId(undefined)
      })

      await assertHandoffPausedAndNeverAutoOriginal(handoff, inspect, 'P1.3 standalone WorkFileHandoffPanel')

      // Explicit user choice of original MP4 must unlock original delivery.
      await kindSelect.selectOption('original')
      assert.equal(await prepareBtn.isDisabled(), false)
      await prepareBtn.click()
      await handoff.getByRole('status').filter({ hasText: 'Synthetic original prepare' }).waitFor()
      assert.equal((await inspect()).calls.handoffs.at(-1).kind, 'original')

      // Explicit selection of another valid reference frame resumes reference-frame delivery.
      await page.evaluate(() => window.fixture.setHandoffFrameId('reference-frame:2'))
      await page.waitForFunction(()=>document.querySelector('select[aria-label="交付内容"]')?.value==='reference-frame')
      assert.equal(await kindSelect.inputValue(), 'reference-frame')
      assert.equal(await prepareBtn.isDisabled(), false)
      await prepareBtn.click()
      await handoff.getByRole('status').filter({ hasText: 'Synthetic reference-frame prepare' }).waitFor()
      assert.equal((await inspect()).calls.handoffs.at(-1).frameId, 'reference-frame:2')
    }))

  await test('P1.4 WorkMediaPanel + WorkFileHandoffPanel (baseline): direct handoff before panel refresh rejects removed frame without falling back to video original', async () =>
    withPage(async ({ page, inspect, mountPanel }) => {
      const dialog = await mountPanel({
        frames: [
          { id: 'reference-frame:1', ticks: 10_000_000, note: '第一帧' },
          { id: 'reference-frame:2', ticks: 20_000_000, note: '第二帧' }
        ],
        selectedFrameId: 'reference-frame:1'
      })
      const handoff = dialog.getByRole('region', { name: '交付文件', exact: true })
      await page.evaluate(() => window.fixture.remoteRemoveFrame('reference-frame:1'))
      await handoff.getByRole('button', { name: '准备交付副本', exact: true }).click()
      await handoff.getByRole('alert').filter({ hasText: '所选参考帧已变化，请重新选择。' }).waitFor()
      const state = await inspect()
      assert.equal(state.calls.handoffs.length, 1)
      assert.equal(state.calls.handoffs[0].kind, 'reference-frame')
      assert.equal(state.calls.handoffs.filter(h => h.kind === 'original').length, 0)
    }))

  // =========================================================================
  // Priority 2: Concurrent frame note updates & frame-set collection changes
  // =========================================================================

  await test('P2.1 WorkMediaPanel: editing a different frame note and adopting remote update must expose remote note, never overwrite remote note, and keep local draft', async () =>
    withPage(async ({ page, inspect, mountPanel, expandAllDetails }) => {
      const dialog = await mountPanel({
        frames: [
          { id: 'reference-frame:1', ticks: 10_000_000, note: '初始帧1备注' },
          { id: 'reference-frame:2', ticks: 20_000_000, note: '初始帧2备注' }
        ]
      })
      const note1 = dialog.getByRole('textbox', { name: '参考帧 1 备注', exact: true })
      const note2 = dialog.getByRole('textbox', { name: '参考帧 2 备注', exact: true })
      const saveBtn = dialog.getByRole('button', { name: '保存视频参考设置', exact: true })

      // Local edits frame:1; remote edits frame:2.
      await note1.fill('本机帧1改动备注')
      await page.evaluate(() => window.fixture.remoteUpdateNote('reference-frame:2', '远端帧2更新备注'))
      await saveBtn.click()
      await waitForPanelSettled(dialog)

      // Conflict alert appears, local input is intact, and remote note is inspectable.
      await dialog.locator('[role="alert"]').first().waitFor()
      assert.equal(await note1.inputValue(), '本机帧1改动备注')
      await expandAllDetails(dialog)
      assert.ok(
        (await dialogInspectableText(dialog)).includes('远端帧2更新备注'),
        'Conflict review must expose the remote updated frame note ("远端帧2更新备注") so the user can inspect it'
      )

      // User adopts the remote version.
      const adoptBtn = dialog.getByRole('button', { name: ADOPT_REMOTE_BUTTON }).first()
      await adoptBtn.waitFor()
      await adoptBtn.click()
      await expandAllDetails(dialog)

      // Frame 2 must reflect the remote note (never keep stale "初始帧2备注"), while local edit on frame 1 is retained.
      assert.equal(
        await note2.inputValue(),
        '远端帧2更新备注',
        'Adopting the remote version must bring in remote frame 2 note instead of leaving stale "初始帧2备注" to overwrite it'
      )
      const note1AfterAdopt = await note1.inputValue()
      const dialogTextAfterAdopt = await dialogInspectableText(dialog)
      assert.ok(
        note1AfterAdopt === '本机帧1改动备注' || dialogTextAfterAdopt.includes('本机帧1改动备注'),
        'Local draft note on frame 1 ("本机帧1改动备注") must remain preserved in the editor or reviewable draft area'
      )

      // Saving after adopting remote must NEVER overwrite frame 2 back to stale "初始帧2备注".
      if (!(await saveBtn.isDisabled())) {
        await saveBtn.click()
        await waitForPanelSettled(dialog)
      }
      const saved = (await inspect()).snapshot
      assert.equal(
        saved.frames.find(f => f.id === 'reference-frame:2')?.note,
        '远端帧2更新备注',
        'Saving after adopting remote must never overwrite remote frame 2 note'
      )
      if (note1AfterAdopt === '本机帧1改动备注') {
        assert.equal(
          saved.frames.find(f => f.id === 'reference-frame:1')?.note,
          '本机帧1改动备注',
          'Non-conflicting local edit on frame 1 should save alongside remote frame 2 note'
        )
      }
    }))

  await test('P2.2 WorkMediaPanel: editing the same frame note as remote update must expose both notes, never silently overwrite remote on adopt, and keep reviewable conflict draft', async () =>
    withPage(async ({ page, inspect, mountPanel, expandAllDetails }) => {
      const dialog = await mountPanel({
        frames: [
          { id: 'reference-frame:1', ticks: 10_000_000, note: '初始帧1备注' },
          { id: 'reference-frame:2', ticks: 20_000_000, note: '初始帧2备注' }
        ]
      })
      const note1 = dialog.getByRole('textbox', { name: '参考帧 1 备注', exact: true })
      const saveBtn = dialog.getByRole('button', { name: '保存视频参考设置', exact: true })

      // Both local and remote edit frame:1.
      await note1.fill('本机帧1冲突草稿')
      await page.evaluate(() => window.fixture.remoteUpdateNote('reference-frame:1', '远端帧1权威备注'))
      await saveBtn.click()
      await waitForPanelSettled(dialog)

      await dialog.locator('[role="alert"]').first().waitFor()
      assert.equal(await note1.inputValue(), '本机帧1冲突草稿')
      await expandAllDetails(dialog)
      assert.ok(
        (await dialogInspectableText(dialog)).includes('远端帧1权威备注'),
        'Conflict review must expose the remote note on the conflicting frame ("远端帧1权威备注")'
      )

      // Adopt remote version.
      const adoptBtn = dialog.getByRole('button', { name: ADOPT_REMOTE_BUTTON }).first()
      await adoptBtn.waitFor()
      await adoptBtn.click()
      await expandAllDetails(dialog)

      // Both remote note and local conflict draft must remain inspectable.
      const textAfterAdopt = await dialogInspectableText(dialog)
      assert.ok(
        textAfterAdopt.includes('远端帧1权威备注'),
        'After adopting remote, the remote note ("远端帧1权威备注") must remain visible/loaded'
      )
      assert.ok(
        textAfterAdopt.includes('本机帧1冲突草稿'),
        'After adopting remote, the local conflicting draft ("本机帧1冲突草稿") must remain preserved for review'
      )

      // Clicking save immediately after adopting remote must NOT silently overwrite remote frame 1 note.
      if (!(await saveBtn.isDisabled())) {
        await saveBtn.click()
        await waitForPanelSettled(dialog)
      }
      const afterSave = await inspect()
      assert.equal(
        afterSave.snapshot.frames.find(f => f.id === 'reference-frame:1')?.note,
        '远端帧1权威备注',
        'Adopting the remote version on a same-frame conflict must never let an immediate save silently overwrite the remote note with the stale local draft'
      )
    }))

  await test('P2.3 WorkMediaPanel: remote adds a new frame while local edits note -> adopting remote reconciles the frame collection and allows saving without getting stuck', async () =>
    withPage(async ({ page, inspect, mountPanel, expandAllDetails }) => {
      const dialog = await mountPanel({
        frames: [
          { id: 'reference-frame:1', ticks: 10_000_000, note: '初始帧1' },
          { id: 'reference-frame:2', ticks: 20_000_000, note: '初始帧2' }
        ]
      })
      const note1 = dialog.getByRole('textbox', { name: '参考帧 1 备注', exact: true })
      const saveBtn = dialog.getByRole('button', { name: '保存视频参考设置', exact: true })

      await note1.fill('本机帧1待恢复备注')
      await page.evaluate(() => window.fixture.remoteAddFrame('reference-frame:3', 30_000_000, '远端新增帧3备注'))
      await saveBtn.click()
      await waitForPanelSettled(dialog)

      const adoptBtn = dialog.getByRole('button', { name: ADOPT_REMOTE_BUTTON }).first()
      await adoptBtn.waitFor()
      await adoptBtn.click()
      await expandAllDetails(dialog)

      // Active frame list must reconcile to all 3 frames from remote.
      const frameNotes = dialog.locator('.work-frame-list textarea')
      assert.equal(
        await frameNotes.count(),
        3,
        'Adopting remote after another client added a frame must reconcile the frame list to 3 frames'
      )
      assert.equal(
        await dialog.getByRole('textbox', { name: '参考帧 3 备注', exact: true }).inputValue(),
        '远端新增帧3备注',
        'Newly added remote frame note must be preserved'
      )
      assert.ok(
        (await note1.inputValue()) === '本机帧1待恢复备注' || (await dialogInspectableText(dialog)).includes('本机帧1待恢复备注'),
        'Local draft note on frame 1 must survive frame-set reconciliation'
      )

      // User must be able to save cleanly on the reconciled collection (no permanent "帧列表已变化" dead-end).
      await note1.fill('本机帧1恢复后保存')
      await saveBtn.click()
      await waitForPanelSettled(dialog)
      const afterSave = await inspect()
      assert.equal(
        afterSave.snapshot.revision,
        3,
        'Saving after reconciling a remote frame addition must succeed instead of failing with "帧列表已变化"'
      )
      assert.equal(afterSave.snapshot.frames.length, 3)
      assert.equal(afterSave.snapshot.frames.find(f => f.id === 'reference-frame:1')?.note, '本机帧1恢复后保存')
      assert.equal(afterSave.snapshot.frames.find(f => f.id === 'reference-frame:3')?.note, '远端新增帧3备注')
    }))

  await test('P2.4 WorkMediaPanel: remote removes the frame being edited -> adopting remote recovers active list, keeps orphaned draft inspectable, and allows saving', async () =>
    withPage(async ({ page, inspect, mountPanel, expandAllDetails }) => {
      const dialog = await mountPanel({
        frames: [
          { id: 'reference-frame:1', ticks: 10_000_000, note: '初始帧1' },
          { id: 'reference-frame:2', ticks: 20_000_000, note: '初始帧2' }
        ]
      })
      const note1 = dialog.getByRole('textbox', { name: '参考帧 1 备注', exact: true })
      const saveBtn = dialog.getByRole('button', { name: '保存视频参考设置', exact: true })

      await note1.fill('已删帧1的本地珍贵草稿')
      await page.evaluate(() => window.fixture.remoteRemoveFrame('reference-frame:1'))
      await saveBtn.click()
      await waitForPanelSettled(dialog)

      const adoptBtn = dialog.getByRole('button', { name: ADOPT_REMOTE_BUTTON }).first()
      await adoptBtn.waitFor()
      await adoptBtn.click()
      await expandAllDetails(dialog)

      // Active frame list must now contain only the 1 surviving remote frame (frame:2).
      const frameNotes = dialog.locator('.work-frame-list textarea')
      assert.equal(
        await frameNotes.count(),
        1,
        'Adopting remote after frame removal must reconcile the active list to the 1 surviving frame'
      )
      // Orphaned local draft for the removed frame must still be inspectable (never silently lost).
      assert.ok(
        (await dialogInspectableText(dialog)).includes('已删帧1的本地珍贵草稿'),
        'Local draft written on a remotely removed frame must stay visible for review after adopting remote'
      )

      // User can continue editing and saving the surviving frame cleanly.
      await frameNotes.nth(0).fill('帧2恢复后继续编辑')
      await saveBtn.click()
      await waitForPanelSettled(dialog)
      const afterSave = await inspect()
      assert.equal(
        afterSave.snapshot.revision,
        3,
        'Saving after reconciling a remote frame removal must succeed instead of staying trapped in "帧列表已变化"'
      )
      assert.deepEqual(
        afterSave.snapshot.frames.map(f => ({ id: f.id, note: f.note })),
        [{ id: 'reference-frame:2', note: '帧2恢复后继续编辑' }]
      )
    }))

  // =========================================================================
  // Priority 3: Lost capture confirmation must not blindly duplicate writes
  // =========================================================================

  await test('P3.1 WorkMediaPanel: capture commits on host then confirmation is lost while read also throws -> no unhandled rejection, no blind duplicate write with new requestId, and verify recovers frame', async () =>
    withPage(async ({ page, inspect, mountPanel }) => {
      const dialog = await mountPanel({
        frames: [{ id: 'reference-frame:1', ticks: 10_000_000, note: '已有帧1' }],
        positionTicks: 0
      })
      const captureBtn = dialog.getByRole('button', { name: '保存当前位置为参考帧', exact: true })

      // Host commits the capture, then drops the confirmation AND the next read throws (connection blip).
      await page.evaluate(() =>
        window.fixture.setFault({ captureLoseAfterCommit: true, failNextReads: 1, readFailureMode: 'throw' })
      )
      await captureBtn.click()
      await waitForPanelSettled(dialog)

      const afterDrop = await inspect()
      const firstCaptures = afterDrop.calls.writes.filter(w => w.command.kind === 'capture')
      assert.equal(firstCaptures.length, 1, 'Initial capture click should issue exactly 1 capture write')
      const originalRequestId = firstCaptures[0].command.requestId
      assert.equal(afterDrop.calls.decodeCount, 1)
      assert.equal(afterDrop.snapshot.frames.length, 2)

      // Attempting to continue capturing while confirmation is unverified must NOT blindly mint a new requestId.
      if (!(await captureBtn.isDisabled())) {
        await captureBtn.click()
        await waitForPanelSettled(dialog)
      }
      const afterSecondAttempt = await inspect()
      const allCaptures = afterSecondAttempt.calls.writes.filter(w => w.command.kind === 'capture')
      assert.ok(
        allCaptures.every(w => w.command.requestId === originalRequestId),
        `Lost capture confirmation must NEVER blindly dispatch a new capture requestId (got ${JSON.stringify(allCaptures.map(w => w.command.requestId))})`
      )
      assert.equal(afterSecondAttempt.calls.decodeCount, 1, 'Host must not decode a duplicate reference frame')
      assert.equal(afterSecondAttempt.snapshot.frames.length, 2, 'Host must not create a duplicate 3rd frame')

      // When connection recovers, an explicit verification/reconcile action must load the committed frame without extra writes.
      const verifyBtn = dialog.getByRole('button', { name: VERIFY_RESULT_BUTTON }).first()
      if ((await verifyBtn.count()) > 0) {
        await verifyBtn.click()
        await waitForPanelSettled(dialog)
      }
      assert.equal(
        await dialog.locator('.work-frame-list textarea').count(),
        2,
        'Reconciling after lost capture confirmation must surface the committed 2nd frame in the list'
      )
      assert.equal((await inspect()).calls.decodeCount, 1)
    }))

  await test('P3.2 WorkMediaPanel: capture confirmation lost before commit while read returns offline error -> blocks blind new-requestId capture until verified', async () =>
    withPage(async ({ page, inspect, mountPanel }) => {
      const dialog = await mountPanel({
        frames: [{ id: 'reference-frame:1', ticks: 10_000_000, note: '已有帧1' }],
        positionTicks: 0
      })
      const captureBtn = dialog.getByRole('button', { name: '保存当前位置为参考帧', exact: true })

      // Confirmation lost BEFORE commit; immediate follow-up read returns error result (still offline).
      await page.evaluate(() =>
        window.fixture.setFault({ captureLoseBeforeCommit: true, failNextReads: 1, readFailureMode: 'error-result' })
      )
      await captureBtn.click()
      await waitForPanelSettled(dialog)

      const afterDrop = await inspect()
      const firstCaptures = afterDrop.calls.writes.filter(w => w.command.kind === 'capture')
      assert.equal(firstCaptures.length, 1)
      const originalRequestId = firstCaptures[0].command.requestId
      assert.equal(afterDrop.calls.decodeCount, 0)

      // Connection is now restored, so a blind write with a new requestId WOULD mutate host state!
      // Panel does not yet know whether req1 committed, so it must NOT blindly issue a new requestId.
      if (!(await captureBtn.isDisabled())) {
        await captureBtn.click()
        await waitForPanelSettled(dialog)
      }
      const afterSecondAttempt = await inspect()
      const allCaptures = afterSecondAttempt.calls.writes.filter(w => w.command.kind === 'capture')
      assert.ok(
        allCaptures.every(w => w.command.requestId === originalRequestId),
        `Before verifying an unconfirmed capture, clicking capture must NOT blind-write with a new requestId (got ${JSON.stringify(allCaptures.map(w => w.command.requestId))})`
      )

      // Verify/reconcile control must allow confirming state without creating duplicate frames.
      const verifyBtn = dialog.getByRole('button', { name: VERIFY_RESULT_BUTTON }).first()
      if (await captureBtn.isDisabled()) {
        await verifyBtn.waitFor()
        await verifyBtn.click()
        await waitForPanelSettled(dialog)
        assert.equal(
          await captureBtn.isDisabled(),
          false,
          'After verifying that the unconfirmed capture did not commit, user can explicitly capture again'
        )
      }
    }))

  await test('P3.3 WorkMediaPanel: capture commits on host, confirmation lost, immediate read succeeds -> recovers committed frame into list without duplicate capture or wedged frame list', async () =>
    withPage(async ({ page, inspect, mountPanel }) => {
      const dialog = await mountPanel({
        frames: [{ id: 'reference-frame:1', ticks: 10_000_000, note: '已有帧1' }],
        positionTicks: 0
      })
      const captureBtn = dialog.getByRole('button', { name: '保存当前位置为参考帧', exact: true })
      const saveBtn = dialog.getByRole('button', { name: '保存视频参考设置', exact: true })

      await page.evaluate(() =>
        window.fixture.setFault({ captureLoseAfterCommit: true, failNextReads: 0 })
      )
      await captureBtn.click()
      await waitForPanelSettled(dialog)

      const afterDrop = await inspect()
      assert.equal(afterDrop.calls.writes.filter(w => w.command.kind === 'capture').length, 1)
      assert.equal(afterDrop.calls.decodeCount, 1)
      assert.equal(afterDrop.snapshot.frames.length, 2)

      // If panel asks user to reconcile/adopt, perform that step.
      const reconcileBtn = dialog
        .getByRole('button', { name: new RegExp(`${VERIFY_RESULT_BUTTON.source}|${ADOPT_REMOTE_BUTTON.source}`) })
        .first()
      if ((await reconcileBtn.count()) > 0 && !(await reconcileBtn.isDisabled())) {
        await reconcileBtn.click()
        await waitForPanelSettled(dialog)
      }

      // The newly committed 2nd frame MUST appear in the editable list, and saving a note on it MUST succeed.
      const frameNotes = dialog.locator('.work-frame-list textarea')
      assert.equal(
        await frameNotes.count(),
        2,
        'Committed capture recovered via read must appear in the editable frame list instead of staying missing'
      )
      await frameNotes.nth(1).fill('断回执后补录的新帧备注')
      await saveBtn.click()
      await waitForPanelSettled(dialog)

      const finalState = await inspect()
      assert.equal(finalState.calls.decodeCount, 1, 'No duplicate capture decode may occur during recovery')
      assert.equal(finalState.snapshot.revision, 3, 'Saving a note on the recovered frame must succeed')
      assert.equal(finalState.snapshot.frames[1].note, '断回执后补录的新帧备注')
    }))

  await test('a same-frame conflict survives closing, then accepts the local text only by explicit choice',async()=>
    withPage(async({page,inspect,mountPanel,reopenPanel})=>{
      let dialog=await mountPanel({frames:[{id:'reference-frame:1',ticks:10_000_000,note:'初稿'}]})
      await dialog.locator('.work-frame-list textarea').first().fill('我写的版本')
      await page.evaluate(()=>window.fixture.remoteUpdateNote('reference-frame:1','另一端的版本'))
      await dialog.getByRole('button',{name:'保存视频参考设置'}).click()
      await dialog.getByRole('button',{name:ADOPT_REMOTE_BUTTON}).first().click()
      await dialog.getByRole('button',{name:'返回工作集'}).click()
      await page.getByTestId('closed-host').waitFor()
      dialog=await reopenPanel()
      assert.ok((await dialogInspectableText(dialog)).includes('我写的版本'))
      assert.ok(await dialog.getByRole('button',{name:'保存视频参考设置'}).isDisabled())
      await dialog.getByRole('button',{name:/采用本机.*备注/}).click()
      await dialog.getByRole('button',{name:'保存视频参考设置'}).click()
      await waitForPanelSettled(dialog)
      assert.equal((await inspect()).snapshot.frames[0].note,'我写的版本')
    }))

  await test('a disconnected capture is journaled before dispatch and recovers across close without a second decode',async()=>
    withPage(async({page,inspect,mountPanel,reopenPanel})=>{
      let dialog=await mountPanel({frames:[{id:'reference-frame:1',ticks:10_000_000,note:'初稿'}]})
      await page.evaluate(()=>window.fixture.setFault({captureLoseAfterCommit:true,failNextReads:1}))
      await dialog.getByRole('button',{name:'保存当前位置为参考帧'}).click()
      await waitForPanelSettled(dialog)
      const before=await inspect()
      assert.ok(JSON.stringify(before.drafts).includes(before.calls.writes.at(-1).command.requestId))
      assert.ok(!JSON.stringify(before.drafts).includes(before.snapshot.sessionToken))
      await dialog.getByRole('button',{name:'返回工作集'}).click()
      await page.getByTestId('closed-host').waitFor()
      dialog=await reopenPanel()
      const verify=dialog.getByRole('button',{name:/核对捕获结果/})
      if(await verify.count())await verify.click()
      await waitForPanelSettled(dialog)
      assert.equal(await dialog.locator('.work-frame-list textarea').count(),2)
      assert.equal((await inspect()).calls.writes.filter(w=>w.command.kind==='capture').length,1)
    }))

  await test('remote capture at identical time never confirms our lost request',async()=>
    withPage(async({page,inspect,mountPanel})=>{
      const dialog=await mountPanel({frames:[{id:'reference-frame:1',ticks:10_000_000,note:'初稿'}]})
      await page.evaluate(()=>window.fixture.setFault({captureLoseBeforeCommit:true,failNextReads:1}))
      await dialog.getByRole('button',{name:'保存当前位置为参考帧'}).click()
      await waitForPanelSettled(dialog)
      await page.evaluate(()=>window.fixture.remoteAddFrame('reference-frame:remote',0,'其他人的截帧'))
      await dialog.getByRole('button',{name:/核对捕获结果/}).click()
      await waitForPanelSettled(dialog)
      assert.match(await dialog.innerText(),/未找到本次|未确认本次/)
      assert.equal((await inspect()).calls.decodeCount,0)
    }))

  await test('composition save and play keys stay in the editor, a confirmed save after a lost reply is read once',async()=>
    withPage(async({page,inspect,mountPanel})=>{
      const dialog=await mountPanel({frames:[{id:'reference-frame:1',ticks:10_000_000,note:'初稿'}]})
      const text=dialog.locator('.work-frame-list textarea').first()
      await text.fill('拼音选词')
      await text.evaluate(el=>{
        el.dispatchEvent(new CompositionEvent('compositionstart',{bubbles:true}))
        for(const key of ['s',' ','Escape'])el.dispatchEvent(new KeyboardEvent('keydown',{bubbles:true,cancelable:true,key,ctrlKey:key==='s',isComposing:true}))
        el.dispatchEvent(new CompositionEvent('compositionend',{bubbles:true}))
      })
      await waitForPanelSettled(dialog)
      assert.equal((await inspect()).calls.writes.length,0)
      await text.press('Space')
      assert.ok(await dialog.locator('video').evaluate(v=>v.paused))
      await page.evaluate(()=>window.fixture.setFault({saveLoseAfterCommit:true}))
      await text.press('Control+s')
      await waitForPanelSettled(dialog)
      assert.equal((await inspect()).calls.writes.length,1)
      assert.equal((await inspect()).snapshot.frames[0].note,'拼音选词 ')
      assert.equal(await dialog.getByRole('button',{name:ADOPT_REMOTE_BUTTON}).count(),0)
      assert.match(await dialog.innerText(),/核对.*已保存|已核对.*保存/)
    }))

  await test('decoder rejection remains actionable after a successful readback',()=>withPage(async({page,mountPanel,inspect})=>{
    const dialog=await mountPanel()
    await page.evaluate(()=>window.fixture.setFault({captureRejected:true}))
    await dialog.getByRole('button',{name:'保存当前位置为参考帧'}).click()
    await waitForPanelSettled(dialog)
    assert.match(await dialog.innerText(),/解码器无法读取当前位置/)
    assert.equal((await inspect()).calls.decodeCount,0)
  }))

  await test('jump by keyboard captures the chosen instant without switching back to the initial position',()=>withPage(async({page,mountPanel,inspect})=>{
    const dialog=await mountPanel({positionTicks:0})
    const field=dialog.getByRole('spinbutton',{name:'视频跳转时间（秒）'})
    await field.fill('1')
    await page.waitForFunction(()=>!document.querySelector('video').seeking)
    assert.equal(Number(await field.inputValue()),1)
    assert.ok(Math.abs(await dialog.locator('video').evaluate(v=>v.currentTime)-1)<0.001)
    await dialog.getByRole('button',{name:'保存当前位置为参考帧'}).click()
    await waitForPanelSettled(dialog)
    assert.equal((await inspect()).calls.writes.find(w=>w.command.kind==='capture').command.requestedTicks,10_000_000)
  }))

  await test('a player error suspends capture but keeps saved notes editable',()=>withPage(async({mountPanel,inspect})=>{
    const dialog=await mountPanel({frames:[{id:'reference-frame:1',ticks:10000000,note:'保留'}]})
    await dialog.locator('video').dispatchEvent('error')
    await dialog.getByText(/原视频暂时无法播放/).first().waitFor()
    assert.ok(await dialog.getByRole('button',{name:'保存当前位置为参考帧'}).isDisabled())
    await dialog.locator('.work-frame-list textarea').fill('保留修改')
    await dialog.getByRole('button',{name:'保存视频参考设置'}).click()
    await waitForPanelSettled(dialog)
    assert.equal((await inspect()).snapshot.frames[0].note,'保留修改')
    assert.ok(await dialog.getByRole('button',{name:'重试播放'}).isVisible())
  }))

  await test('invalid source can be reverted without persisting its query or discarding notes at 320px',()=>withPage(async({page,mountPanel,inspect})=>{
    await page.setViewportSize({width:320,height:680})
    const dialog=await mountPanel({frames:[{id:'reference-frame:1',ticks:10000000,note:'初稿'}]})
    const url=dialog.getByRole('textbox',{name:'视频公开来源网址'})
    const savedUrl=await url.inputValue()
    await dialog.locator('.work-frame-list textarea').fill('本机备注')
    await url.fill('https://fixture.invalid/s?filtered-sample=1')
    assert.ok(await dialog.getByRole('button',{name:'保存视频参考设置'}).isDisabled())
    assert.ok(!JSON.stringify((await inspect()).drafts).includes('filtered-sample'))
    await dialog.getByRole('button',{name:'还原已保存网址'}).click()
    assert.equal(await url.inputValue(),savedUrl)
    assert.equal(await dialog.locator('.work-frame-list textarea').inputValue(),'本机备注')
    assert.ok(await dialog.getByRole('button',{name:'保存视频参考设置'}).isEnabled())
    assert.ok(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth+1))
  }))
})
