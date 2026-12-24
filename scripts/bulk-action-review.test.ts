import assert from 'node:assert/strict'
import type { Locator, Page } from 'playwright'
import { withBulkLibraryRoute } from './test-support/bulk-action-library-route'

interface RecordedWrite {
  op: 'tag-batch-add' | 'tag-add' | 'tag-batch-remove' | 'tag-remove' | 'org-write'
  libraryIdentity: string
  generation: string
  assetIds?: string[]
  tagIds?: string[]
  command?: { kind: string; folderId?: string; assetIds?: string[]; name?: string }
  expectedRevision?: number
}

const getWrites = (page: Page) =>
  page.evaluate(() => (window as any).__bulkQA.qa.writes as RecordedWrite[])

const getBulkIds = (page: Page) =>
  page.evaluate(() => (window as any).__bulkQA.store.getState().bulkSelectedAssetIds as string[])

const getTrashCalls = (page: Page) =>
  page.evaluate(() => (window as any).__bulkQA.qa.trashCalls as unknown[])

function extractTagWriteAssetIds(writes: RecordedWrite[], mode: 'add' | 'remove', tagId: string): string[] {
  const ops = mode === 'add' ? ['tag-batch-add', 'tag-add'] : ['tag-batch-remove', 'tag-remove']
  const ids: string[] = []
  for (const w of writes) {
    if (!ops.includes(w.op)) continue
    if (!w.tagIds?.includes(tagId)) continue
    for (const id of w.assetIds ?? []) ids.push(id)
  }
  return ids
}

function extractOrgWriteAssetIds(writes: RecordedWrite[], kind: 'add-assets' | 'remove-assets', folderId: string): string[] {
  const ids: string[] = []
  for (const w of writes) {
    if (w.op !== 'org-write') continue
    if (w.command?.kind !== kind || w.command?.folderId !== folderId) continue
    for (const id of w.command.assetIds ?? []) ids.push(id)
  }
  return ids
}

async function waitForCards(page: Page, ids: string[]) {
  for (const id of ids) {
    await page.locator(`#asset-card-select-${id}`).waitFor({ state: 'visible' })
  }
}

async function selectAssetsInOrder(page: Page, ids: string[]) {
  for (const id of ids) {
    await page.locator(`#asset-card-select-${id}`).check()
  }
}

async function filterSearch(page: Page, query: string, waitDetachedId?: string) {
  const search = page.getByRole('textbox', { name: '搜索素材' })
  await search.fill(query)
  await search.press('Enter')
  if (waitDetachedId) {
    await page.locator(`#asset-card-select-${waitDetachedId}`).waitFor({ state: 'detached' })
  }
}

async function assertOrderedTargetList(
  dialog: Locator,
  expected: Array<{ title: string | RegExp; hidden: boolean; incomplete?: boolean }>
) {
  const items = dialog.locator('ol li')
  const count = await items.count()
  assert.equal(
    count,
    expected.length,
    `Bulk confirmation dialog must list all ${expected.length} ordered targets (<ol><li>) before confirmation, got ${count}`
  )
  for (let i = 0; i < expected.length; i++) {
    const item = items.nth(i)
    const text = (await item.innerText()).trim()
    if (typeof expected[i].title === 'string') {
      assert.ok(
        text.includes(expected[i].title as string),
        `Target #${i + 1} expected title "${expected[i].title}", got: "${text}"`
      )
    } else {
      assert.match(
        text,
        expected[i].title as RegExp,
        `Target #${i + 1} expected pattern ${expected[i].title}, got: "${text}"`
      )
    }
    if (expected[i].hidden) {
      assert.match(text, /未显示|隐藏/, `Hidden target #${i + 1} must be visibly marked as hidden, got: "${text}"`)
    } else {
      assert.doesNotMatch(text, /未显示|隐藏/, `Visible target #${i + 1} must not be marked hidden, got: "${text}"`)
    }
    if (expected[i].incomplete) {
      assert.match(
        text,
        /正在核对|资料不完整|暂不可用|无法确认|信息不完整/,
        `Incomplete target #${i + 1} must visibly indicate incomplete metadata, got: "${text}"`
      )
    }
    const removeBtn = item.getByRole('button', { name: /移除/ })
    assert.equal(
      await removeBtn.count(),
      1,
      `Target #${i + 1} inside bulk confirmation dialog must provide a per-item 移除 button`
    )
  }
}

const failures: Array<{ name: string; error: unknown }> = []

async function scenario(name: string, fn: () => Promise<void>) {
  try {
    await fn()
    console.log(`PASS: ${name}`)
  } catch (error) {
    failures.push({ name, error })
    console.error(`FAIL: ${name}\n  ${error instanceof Error ? error.message : String(error)}`)
  }
}

console.log('--- Starting real formal Library route bulk-action review TDD tests (#57) ---')

// Scenario 1: Bulk Add Tags — full ordered target review (including hidden), cancel, remove item, confirm remaining in order.
await scenario(
  '1. Bulk Add Tags shows full ordered targets (including hidden), supports cancel & per-item remove before writing',
  async () => {
    await withBulkLibraryRoute(async (page) => {
      await waitForCards(page, ['poster-june', 'poster-july', 'poster-aug'])
      await selectAssetsInOrder(page, ['poster-july', 'poster-june', 'poster-aug'])
      await filterSearch(page, '六月', 'poster-july')
      await page.getByText('当前未显示 2 份', { exact: true }).waitFor()

      await page.getByRole('button', { name: '批量添加标签', exact: true }).click()
      assert.equal((await getWrites(page)).length, 0, 'Opening bulk add tags must not write yet')

      const dialog = page.getByRole('dialog')
      await dialog.waitFor({ state: 'visible' })
      await assertOrderedTargetList(dialog, [
        { title: 'Tidal 七月版', hidden: true },
        { title: 'Tidal 六月版', hidden: false },
        { title: 'Tidal 八月版', hidden: true }
      ])

      // Cancel must close dialog, send 0 writes, and preserve all 3 selected assets (including hidden).
      await dialog.getByRole('button', { name: '取消', exact: true }).click()
      await dialog.waitFor({ state: 'detached' })
      assert.equal((await getWrites(page)).length, 0, 'Cancelling bulk add tags must not write')
      assert.deepEqual(await getBulkIds(page), ['poster-july', 'poster-june', 'poster-aug'])
      await page.getByText('已选择 3 份', { exact: true }).waitFor()

      // Re-open, remove hidden item #3 (Tidal 八月版), pick tag 海报, confirm.
      await page.getByRole('button', { name: '批量添加标签', exact: true }).click()
      await dialog.waitFor({ state: 'visible' })
      await dialog.locator('ol li').nth(2).getByRole('button', { name: /移除/ }).click()
      await assertOrderedTargetList(dialog, [
        { title: 'Tidal 七月版', hidden: true },
        { title: 'Tidal 六月版', hidden: false }
      ])

      await dialog.getByRole('button', { name: /^海报(?:\s+\d+)?$/ }).click()
      await dialog.getByRole('button', { name: /确认/ }).click()
      await dialog.waitFor({ state: 'detached' })

      const writtenIds = extractTagWriteAssetIds(await getWrites(page), 'add', 'tag-poster')
      assert.deepEqual(
        writtenIds,
        ['poster-july', 'poster-june'],
        'Confirmed bulk add tags must write only remaining targets in exact selection order'
      )
    })
  }
)

// Scenario 2: Bulk Remove Tags — { success: false } after partial Host commit preserves selection, alerts, and retry only removes missing items.
await scenario(
  '2. Bulk Remove Tags: { success: false } preserves selection & alerts; retry only removes still-remaining items',
  async () => {
    await withBulkLibraryRoute(
      async (page) => {
        await waitForCards(page, ['poster-june', 'poster-july', 'poster-aug'])
        await selectAssetsInOrder(page, ['poster-july', 'poster-june', 'poster-aug'])
        await filterSearch(page, '六月', 'poster-july')

        // Inject Host failure on attempt 1 after partially removing tag-poster from poster-july.
        await page.evaluate(() => {
          const qa = (window as any).__bulkQA.qa
          let failedOnce = false
          qa.onTagBatchRemove = async (assetIds: string[], tagIds: string[]) => {
            if (!failedOnce) {
              failedOnce = true
              qa.applyTagsLocally('remove', ['poster-july'], tagIds)
              return { success: false, error: '部分标签移除失败' }
            }
            qa.applyTagsLocally('remove', assetIds, tagIds)
            return { success: true }
          }
          qa.onTagRemove = async (assetId: string, tagId: string) => {
            if (!failedOnce && assetId !== 'poster-july') {
              failedOnce = true
              return { success: false, error: '部分标签移除失败' }
            }
            qa.applyTagsLocally('remove', [assetId], [tagId])
            return { success: true }
          }
        })

        await page.getByRole('button', { name: '批量移除标签', exact: true }).click()
        const dialog = page.getByRole('dialog')
        await dialog.waitFor({ state: 'visible' })
        await assertOrderedTargetList(dialog, [
          { title: 'Tidal 七月版', hidden: true },
          { title: 'Tidal 六月版', hidden: false },
          { title: 'Tidal 八月版', hidden: true }
        ])

        await dialog.getByRole('button', { name: /^海报(?:\s+\d+)?$/ }).click()
        await dialog.getByRole('button', { name: /确认/ }).click()

        // Failure must NOT silently close modal or wipe selection!
        await dialog.getByRole('alert').waitFor({ state: 'visible' })
        assert.equal(await dialog.isVisible(), true, 'Dialog must stay open with error alert when { success: false }')
        assert.deepEqual(
          await getBulkIds(page),
          ['poster-july', 'poster-june', 'poster-aug'],
          'Failed bulk remove tags must NOT clear bulkSelectedAssetIds'
        )

        // Retry: must ONLY send the still-unremoved assets (poster-june, poster-aug), never poster-july again.
        const writesBeforeRetry = (await getWrites(page)).length
        const retryBtn = dialog.getByRole('button', { name: /重试|确认/ }).last()
        await retryBtn.click()
        await dialog.waitFor({ state: 'detached' })

        const retryWrites = (await getWrites(page)).slice(writesBeforeRetry)
        const retriedIds = extractTagWriteAssetIds(retryWrites, 'remove', 'tag-poster')
        assert.deepEqual(
          retriedIds,
          ['poster-june', 'poster-aug'],
          'Retry after partial bulk tag removal must only process still-missing items (excluding already-removed poster-july)'
        )
      },
      {
        assets: [
          { id: 'poster-june', title: 'Tidal 六月版', file_name: 'tidal-june.png', ai_caption: '六月演出海报', tags: ['海报'] },
          { id: 'poster-july', title: 'Tidal 七月版', file_name: 'tidal-july.png', ai_caption: '七月演出海报', tags: ['海报'] },
          { id: 'poster-aug', title: 'Tidal 八月版', file_name: 'tidal-aug.png', ai_caption: '八月演出海报', tags: ['海报'] }
        ]
      }
    )
  }
)

// Scenario 3: Bulk Add Tags — Unknown receipt (WorkspaceConnectionError) after partial commit preserves selection, alerts, and retry only fills missing items.
await scenario(
  '3. Bulk Add Tags: unknown receipt (WorkspaceConnectionError) preserves selection & alerts; retry only fills missing items',
  async () => {
    await withBulkLibraryRoute(async (page) => {
      await waitForCards(page, ['poster-june', 'poster-july', 'poster-aug'])
      await selectAssetsInOrder(page, ['poster-aug', 'poster-june', 'poster-july'])
      await filterSearch(page, '八月', 'poster-june')

      // Attempt 1 commits poster-aug on Host, then loses receipt (WorkspaceConnectionError).
      await page.evaluate(() => {
        const qa = (window as any).__bulkQA.qa
        let droppedOnce = false
        qa.onTagBatchAdd = async (assetIds: string[], tagIds: string[]) => {
          if (!droppedOnce) {
            droppedOnce = true
            qa.applyTagsLocally('add', ['poster-aug'], tagIds)
            throw new qa.WorkspaceConnectionError('未收到完整回执。请检查保存结果，勿重复提交。')
          }
          qa.applyTagsLocally('add', assetIds, tagIds)
          return { success: true }
        }
        qa.onTagAdd = async (assetId: string, tagId: string) => {
          if (!droppedOnce && assetId !== 'poster-aug') {
            droppedOnce = true
            throw new qa.WorkspaceConnectionError('未收到完整回执。请检查保存结果，勿重复提交。')
          }
          qa.applyTagsLocally('add', [assetId], [tagId])
          return { success: true }
        }
      })

      await page.getByRole('button', { name: '批量添加标签', exact: true }).click()
      const dialog = page.getByRole('dialog')
      await dialog.waitFor({ state: 'visible' })
      await assertOrderedTargetList(dialog, [
        { title: 'Tidal 八月版', hidden: false },
        { title: 'Tidal 六月版', hidden: true },
        { title: 'Tidal 七月版', hidden: true }
      ])

      await dialog.getByRole('button', { name: /^主视觉(?:\s+\d+)?$/ }).click()
      await dialog.getByRole('button', { name: /确认/ }).click()

      const alert = dialog.getByRole('alert')
      await alert.waitFor({ state: 'visible' })
      assert.match(
        await alert.innerText(),
        /回执|尚未确认|核对/,
        'Unknown receipt error must clearly tell user the receipt was not confirmed'
      )
      assert.deepEqual(
        await getBulkIds(page),
        ['poster-aug', 'poster-june', 'poster-july'],
        'Unknown receipt must NOT clear bulkSelectedAssetIds'
      )

      // Retry must reconcile against Host and only add tag-key to the missing items [poster-june, poster-july].
      const writesBeforeRetry = (await getWrites(page)).length
      const retryBtn = dialog.getByRole('button', { name: /重试|确认/ }).last()
      await retryBtn.click()
      await dialog.waitFor({ state: 'detached' })

      const retryWrites = (await getWrites(page)).slice(writesBeforeRetry)
      const retriedIds = extractTagWriteAssetIds(retryWrites, 'add', 'tag-key')
      assert.deepEqual(
        retriedIds,
        ['poster-june', 'poster-july'],
        'Retry after unknown receipt must only fill missing items (excluding already-tagged poster-aug)'
      )
    })
  }
)

// Scenario 4: Bulk Add to Folder (加入文件夹) — ordered full target review, remove/cancel, unknown receipt preserves selection, retry only adds missing items.
await scenario(
  '4. Bulk Add to Folder shows ordered targets (including hidden), supports remove/cancel, preserves selection on unknown receipt, retries only missing items',
  async () => {
    await withBulkLibraryRoute(async (page) => {
      await waitForCards(page, ['poster-june', 'poster-july', 'poster-aug'])
      await selectAssetsInOrder(page, ['poster-july', 'poster-june', 'poster-aug'])
      await filterSearch(page, '六月', 'poster-july')

      await page.getByRole('button', { name: '加入文件夹', exact: true }).click()
      assert.equal((await getWrites(page)).length, 0, 'Opening 加入文件夹 must not write yet')

      const dialog = page.getByRole('dialog', { name: '加入文件夹' })
      await dialog.waitFor({ state: 'visible' })
      await assertOrderedTargetList(dialog, [
        { title: 'Tidal 七月版', hidden: true },
        { title: 'Tidal 六月版', hidden: false },
        { title: 'Tidal 八月版', hidden: true }
      ])

      // Cancel preserves selection and writes nothing.
      await dialog.getByRole('button', { name: '取消', exact: true }).click()
      await dialog.waitFor({ state: 'detached' })
      assert.equal((await getWrites(page)).length, 0)
      assert.deepEqual(await getBulkIds(page), ['poster-july', 'poster-june', 'poster-aug'])

      // Re-open, remove Tidal 八月版, target folder 交付归档.
      await page.getByRole('button', { name: '加入文件夹', exact: true }).click()
      await dialog.waitFor({ state: 'visible' })
      await dialog.locator('ol li').nth(2).getByRole('button', { name: /移除/ }).click()
      await assertOrderedTargetList(dialog, [
        { title: 'Tidal 七月版', hidden: true },
        { title: 'Tidal 六月版', hidden: false }
      ])
      await dialog.getByRole('combobox', { name: '目标文件夹' }).selectOption('folder-archive')

      // Attempt 1 commits poster-july into folder-archive on Host, then drops receipt.
      await page.evaluate(() => {
        const qa = (window as any).__bulkQA.qa
        let droppedOnce = false
        qa.onOrgWrite = async (request: any) => {
          if (!droppedOnce) {
            droppedOnce = true
            qa.applyOrgCommandLocally({ kind: 'add-assets', folderId: 'folder-archive', assetIds: ['poster-july'] })
            throw new qa.WorkspaceConnectionError('未收到完整回执。请检查保存结果，勿重复提交。')
          }
          const value = qa.applyOrgCommandLocally(request.command)
          return { success: true, value }
        }
      })

      await dialog.getByRole('button', { name: /确认.*加入|加入文件夹/ }).click()
      await dialog.getByRole('alert').waitFor({ state: 'visible' })
      assert.equal(await dialog.isVisible(), true)
      assert.equal(
        (await getBulkIds(page)).includes('poster-july') && (await getBulkIds(page)).includes('poster-june'),
        true,
        'Unknown receipt during 加入文件夹 must NOT clear selection'
      )

      // Refresh/reconcile if prompted, then retry — must only add missing item poster-june!
      const writesBeforeRetry = (await getWrites(page)).length
      const refreshBtn = dialog.getByRole('button', { name: /刷新文件夹后重试/ })
      if ((await refreshBtn.count()) > 0 && (await refreshBtn.isVisible())) {
        await refreshBtn.click()
        await refreshBtn.waitFor({ state: 'detached' }).catch(() => undefined)
        await page.waitForTimeout(80)
      }
      const adoptBtn = dialog.getByRole('button', { name: /采用当前整理结果/ })
      if ((await adoptBtn.count()) > 0 && (await adoptBtn.isVisible())) {
        await adoptBtn.click()
      }
      await dialog.getByRole('button', { name: /重试|确认.*加入|加入文件夹/ }).last().click()
      await dialog.waitFor({ state: 'detached' })

      const retryWrites = (await getWrites(page)).slice(writesBeforeRetry)
      const retriedIds = extractOrgWriteAssetIds(retryWrites, 'add-assets', 'folder-archive')
      assert.deepEqual(
        retriedIds,
        ['poster-june'],
        'Retry of 加入文件夹 must only send missing item poster-june (excluding already-added poster-july and removed poster-aug)'
      )
    })
  }
)

// Scenario 5: Bulk Remove from Folder (从此文件夹移除) — MUST NOT immediately remove! Requires ordered target review, non-deletion notice, cancel/remove, failure preserves selection, retry only removes remaining.
await scenario(
  '5. Bulk Remove from Folder requires ordered target review before writing (no immediate removal), clarifies non-deletion, preserves selection on failure, retries only remaining items',
  async () => {
    await withBulkLibraryRoute(async (page) => {
      await waitForCards(page, ['poster-june', 'poster-july', 'poster-aug'])
      await page.getByRole('button', { name: '文件夹', exact: true }).click()
      await page.getByRole('button', { name: '打开文件夹 夏季企划', exact: true }).click()
      await waitForCards(page, ['poster-june', 'poster-july', 'poster-aug'])

      await selectAssetsInOrder(page, ['poster-aug', 'poster-june', 'poster-july'])
      await filterSearch(page, '六月', 'poster-aug')
      await page.getByText('当前未显示 2 份', { exact: true }).waitFor()

      await page.getByRole('button', { name: '从此文件夹移除', exact: true }).click()

      // CRITICAL: Must NOT immediately call organizationWrite or clear selection!
      assert.equal(
        (await getWrites(page)).length,
        0,
        'Clicking 从此文件夹移除 must open confirmation review first, NEVER immediately write remove-assets'
      )
      assert.deepEqual(
        await getBulkIds(page),
        ['poster-aug', 'poster-june', 'poster-july'],
        'Clicking 从此文件夹移除 must NOT immediately clear selection'
      )

      const dialog = page.getByRole('dialog')
      await dialog.waitFor({ state: 'visible' })
      await assertOrderedTargetList(dialog, [
        { title: 'Tidal 八月版', hidden: true },
        { title: 'Tidal 六月版', hidden: false },
        { title: 'Tidal 七月版', hidden: true }
      ])
      assert.match(
        await dialog.innerText(),
        /不.*删除|仅移出|只移出|只移除引用|保留素材|保留原件/,
        'Folder removal confirmation must clarify that removing from folder does NOT delete assets/originals'
      )

      // Cancel preserves selection and writes nothing.
      await dialog.getByRole('button', { name: '取消', exact: true }).click()
      await dialog.waitFor({ state: 'detached' })
      assert.equal((await getWrites(page)).length, 0)
      assert.deepEqual(await getBulkIds(page), ['poster-aug', 'poster-june', 'poster-july'])

      // Re-open, remove Tidal 七月版 from targets, then fail attempt 1 after partial Host removal of poster-aug.
      await page.getByRole('button', { name: '从此文件夹移除', exact: true }).click()
      await dialog.waitFor({ state: 'visible' })
      await dialog.locator('ol li').nth(2).getByRole('button', { name: /移除/ }).click()
      await assertOrderedTargetList(dialog, [
        { title: 'Tidal 八月版', hidden: true },
        { title: 'Tidal 六月版', hidden: false }
      ])

      await page.evaluate(() => {
        const qa = (window as any).__bulkQA.qa
        let failedOnce = false
        qa.onOrgWrite = async (request: any) => {
          if (!failedOnce) {
            failedOnce = true
            qa.applyOrgCommandLocally({ kind: 'remove-assets', folderId: 'folder-campaign', assetIds: ['poster-aug'] })
            return { success: false, error: '移出未完成，请核对后重试。' }
          }
          const value = qa.applyOrgCommandLocally(request.command)
          return { success: true, value }
        }
      })

      await dialog.getByRole('button', { name: /确认.*移|从此文件夹移除/ }).click()
      await dialog.getByRole('alert').waitFor({ state: 'visible' })
      assert.equal(await dialog.isVisible(), true)
      assert.equal(
        (await getBulkIds(page)).includes('poster-aug') && (await getBulkIds(page)).includes('poster-june'),
        true,
        'Failed folder removal must NOT clear selection'
      )

      // Retry must only remove remaining poster-june (not already-removed poster-aug, not excluded poster-july).
      const writesBeforeRetry = (await getWrites(page)).length
      const refreshBtn = dialog.getByRole('button', { name: /刷新文件夹后重试/ })
      if ((await refreshBtn.count()) > 0 && (await refreshBtn.isVisible())) {
        await refreshBtn.click()
        await refreshBtn.waitFor({ state: 'detached' }).catch(() => undefined)
        await page.waitForTimeout(80)
      }
      const adoptBtn = dialog.getByRole('button', { name: /采用当前整理结果/ })
      if ((await adoptBtn.count()) > 0 && (await adoptBtn.isVisible())) {
        await adoptBtn.click()
      }
      await dialog.getByRole('button', { name: /重试|确认.*移|从此文件夹移除/ }).last().click()
      await dialog.waitFor({ state: 'detached' })

      const retryWrites = (await getWrites(page)).slice(writesBeforeRetry)
      const retriedIds = extractOrgWriteAssetIds(retryWrites, 'remove-assets', 'folder-campaign')
      assert.deepEqual(
        retriedIds,
        ['poster-june'],
        'Retry of 从此文件夹移除 must only send remaining member poster-june'
      )
      assert.equal((await getTrashCalls(page)).length, 0, 'Folder removal must never invoke Trash/delete APIs')
    })
  }
)

// Scenario 6: Incomplete target metadata PAUSES both tag and folder bulk confirmation until the incomplete item is removed or resolved.
await scenario(
  '6. Incomplete target metadata pauses bulk tag & folder confirmation; removing the incomplete item unlocks confirmation',
  async () => {
    await withBulkLibraryRoute(
      async (page) => {
        await waitForCards(page, ['poster-june', 'poster-july'])
        await page.getByRole('button', { name: '加载更多搜索结果', exact: true }).click()
        await waitForCards(page, ['poster-aug'])

        await selectAssetsInOrder(page, ['poster-july', 'poster-june', 'poster-aug'])
        await filterSearch(page, '六月', 'poster-aug')
        await page.getByText('当前未显示 2 份', { exact: true }).waitFor()

        // 6a. Bulk Add Tags must pause confirmation while poster-aug metadata is incomplete.
        await page.getByRole('button', { name: '批量添加标签', exact: true }).click()
        const tagDialog = page.getByRole('dialog')
        await tagDialog.waitFor({ state: 'visible' })
        await assertOrderedTargetList(tagDialog, [
          { title: 'Tidal 七月版', hidden: true },
          { title: 'Tidal 六月版', hidden: false },
          { title: /正在核对|资料不完整|暂不可用|无法确认|信息不完整/, hidden: true, incomplete: true }
        ])

        await tagDialog.getByRole('button', { name: /^海报(?:\s+\d+)?$/ }).click()
        const tagConfirmBtn = tagDialog.getByRole('button', { name: /确认/ })
        assert.equal(
          await tagConfirmBtn.isDisabled(),
          true,
          'Bulk tag confirm button must be disabled (paused) while any selected target has incomplete metadata'
        )
        assert.equal((await getWrites(page)).length, 0)

        // Cancel so poster-aug remains in selection for folder check as well.
        await tagDialog.getByRole('button', { name: '取消', exact: true }).click()
        await tagDialog.waitFor({ state: 'detached' })

        // 6b. Bulk Add to Folder must also pause confirmation while poster-aug metadata is incomplete,
        //     and unlock once poster-aug is removed from the target list.
        await page.getByRole('button', { name: '加入文件夹', exact: true }).click()
        const folderDialog = page.getByRole('dialog', { name: '加入文件夹' })
        await folderDialog.waitFor({ state: 'visible' })
        await assertOrderedTargetList(folderDialog, [
          { title: 'Tidal 七月版', hidden: true },
          { title: 'Tidal 六月版', hidden: false },
          { title: /正在核对|资料不完整|暂不可用|无法确认|信息不完整/, hidden: true, incomplete: true }
        ])
        await folderDialog.getByRole('combobox', { name: '目标文件夹' }).selectOption('folder-archive')
        const folderConfirmBtn = folderDialog.getByRole('button', { name: /确认.*加入|加入文件夹/ })
        assert.equal(
          await folderConfirmBtn.isDisabled(),
          true,
          'Bulk folder confirm button must be disabled (paused) while any selected target has incomplete metadata'
        )

        // Remove the incomplete 3rd item -> confirmation unlocks and writes only the 2 complete items.
        await folderDialog.locator('ol li').nth(2).getByRole('button', { name: /移除/ }).click()
        await assertOrderedTargetList(folderDialog, [
          { title: 'Tidal 七月版', hidden: true },
          { title: 'Tidal 六月版', hidden: false }
        ])
        assert.equal(
          await folderConfirmBtn.isDisabled(),
          false,
          'Removing the incomplete item must unpause bulk folder confirmation'
        )
        await folderConfirmBtn.click()
        await folderDialog.waitFor({ state: 'detached' })

        assert.deepEqual(
          extractOrgWriteAssetIds(await getWrites(page), 'add-assets', 'folder-archive'),
          ['poster-july', 'poster-june']
        )
      },
      {
        pageSize: 2,
        omitFromReadSearchAssets: ['poster-aug']
      }
    )
  }
)

// Scenario 7: Switching libraries mid-flight during a bulk tag operation must close stale modal and NEVER clear the new library's selection when the old write settles.
await scenario(
  '7. Library switch mid-flight closes stale bulk dialog and late settlement does NOT clear the new library selection',
  async () => {
    await withBulkLibraryRoute(async (page) => {
      await waitForCards(page, ['poster-june', 'poster-july'])
      await selectAssetsInOrder(page, ['poster-june', 'poster-july'])

      // Hold Library A's tag write in-flight.
      await page.evaluate(() => {
        const qa = (window as any).__bulkQA.qa
        qa.onTagBatchAdd = () =>
          new Promise((resolve, reject) => {
            qa.pending.libATagAdd = { resolve, reject }
          })
        qa.onTagAdd = () =>
          new Promise((resolve, reject) => {
            qa.pending.libATagAdd = { resolve, reject }
          })
      })

      await page.getByRole('button', { name: '批量添加标签', exact: true }).click()
      const dialog = page.getByRole('dialog')
      await dialog.waitFor({ state: 'visible' })
      await dialog.getByRole('button', { name: /^海报(?:\s+\d+)?$/ }).click()
      await dialog.getByRole('button', { name: /确认/ }).click()

      await page.waitForFunction(() => Boolean((window as any).__bulkQA.qa.pending.libATagAdd))

      // Switch to Library B while Library A's bulk tag request is still pending.
      await page.evaluate(() =>
        (window as any).__bulkQA.qa.switchLibrary({
          identity: 'qa-lib-b',
          generation: 'qa-gen-b',
          assets: [
            { id: 'libb-1', title: '新库作品一', file_name: 'libb-1.png', ai_caption: '新库一号', tags: [] },
            { id: 'libb-2', title: '新库作品二', file_name: 'libb-2.png', ai_caption: '新库二号', tags: [] }
          ],
          tags: [{ id: 'tag-b', name: '新库标签', type: 'custom', aliases: [] }],
          folders: []
        })
      )

      await waitForCards(page, ['libb-1', 'libb-2'])
      assert.equal(
        await page.getByRole('dialog').count(),
        0,
        'Stale bulk action dialog from Library A must close automatically after switching to Library B'
      )

      // Select assets in Library B.
      await selectAssetsInOrder(page, ['libb-1', 'libb-2'])
      assert.equal(await page.getByTestId('formal-library-canvas').count(),1,'Only the new library canvas may remain')
      assert.equal(await page.locator('#asset-card-select-poster-june').count(),0,'A stale canvas would expose the old library')
      await page.getByText('已选择 2 份', { exact: true }).waitFor()

      // Now settle Library A's stale in-flight tag write with { success: true }.
      await page.evaluate(async () => {
        ;(window as any).__bulkQA.qa.pending.libATagAdd.resolve({ success: true })
        await new Promise((r) => setTimeout(r, 80))
      })

      assert.deepEqual(
        await getBulkIds(page),
        ['libb-1', 'libb-2'],
        'Late settlement of Library A bulk tag write must NOT clear Library B selection'
      )
      assert.equal(await page.getByTestId('formal-library-canvas').count(),1,'Only the new library canvas may remain')
      assert.equal(await page.locator('#asset-card-select-poster-june').count(),0,'A stale canvas would expose the old library')
      await page.getByText('已选择 2 份', { exact: true }).waitFor()
      assert.equal(await page.locator('#asset-card-select-libb-1').isChecked(), true)
      assert.equal(await page.locator('#asset-card-select-libb-2').isChecked(), true)
      assert.equal(
        await page.getByRole('alert').count(),
        0,
        'Library A stale bulk settlement must not leak an error alert into Library B'
      )
    })
  }
)

// Scenario 8: Bulk Folder operation (加入文件夹) in-flight across library switch must close stale modal, never leak Library A folders/errors, and preserve Library B selection.
await scenario(
  '8. Bulk Folder write in-flight across library switch closes stale dialog and preserves Library B selection when old write settles',
  async () => {
    await withBulkLibraryRoute(async (page) => {
      await waitForCards(page, ['poster-june', 'poster-july'])
      await selectAssetsInOrder(page, ['poster-june', 'poster-july'])

      await page.evaluate(() => {
        const qa = (window as any).__bulkQA.qa
        qa.onOrgWrite = (request: any) =>
          new Promise((resolve, reject) => {
            qa.pending.libAOrgWrite = { resolve, reject, request }
          })
      })

      await page.getByRole('button', { name: '加入文件夹', exact: true }).click()
      const dialog = page.getByRole('dialog', { name: '加入文件夹' })
      await dialog.waitFor({ state: 'visible' })
      await assertOrderedTargetList(dialog, [
        { title: 'Tidal 六月版', hidden: false },
        { title: 'Tidal 七月版', hidden: false }
      ])
      await dialog.getByRole('combobox', { name: '目标文件夹' }).selectOption('folder-archive')
      await dialog.getByRole('button', { name: /确认.*加入|加入文件夹/ }).click()
      await page.waitForFunction(() => Boolean((window as any).__bulkQA.qa.pending.libAOrgWrite))

      // Switch to Library B while Library A's folder write is still in-flight.
      await page.evaluate(() =>
        (window as any).__bulkQA.qa.switchLibrary({
          identity: 'qa-lib-b',
          generation: 'qa-gen-b',
          assets: [
            { id: 'libb-1', title: '新库作品一', file_name: 'libb-1.png', ai_caption: '新库一号', tags: [] },
            { id: 'libb-2', title: '新库作品二', file_name: 'libb-2.png', ai_caption: '新库二号', tags: [] }
          ],
          tags: [{ id: 'tag-b', name: '新库标签', type: 'custom', aliases: [] }],
          folders: []
        })
      )
      await waitForCards(page, ['libb-1', 'libb-2'])
      assert.equal(
        await page.getByRole('dialog').count(),
        0,
        'Stale folder dialog from Library A must close after switching to Library B'
      )

      await selectAssetsInOrder(page, ['libb-1', 'libb-2'])
      assert.equal(await page.getByTestId('formal-library-canvas').count(),1,'Only the new library canvas may remain')
      assert.equal(await page.locator('#asset-card-select-poster-june').count(),0,'A stale canvas would expose the old library')
      await page.getByText('已选择 2 份', { exact: true }).waitFor()

      // Settle Library A's stale folder write.
      await page.evaluate(async () => {
        const pending = (window as any).__bulkQA.qa.pending.libAOrgWrite
        pending.resolve({
          success: true,
          value: {
            folders: [{ id: 'folder-archive', name: '交付归档', kind: 'assets', parentId: null, assetIds: ['poster-june', 'poster-july'], colors: [] }],
            revision: 99,
            sessionToken: 'org-session-1',
            requiresUpgrade: false
          }
        })
        await new Promise((r) => setTimeout(r, 80))
      })

      assert.deepEqual(
        await getBulkIds(page),
        ['libb-1', 'libb-2'],
        'Late settlement of Library A folder write must NOT clear Library B selection'
      )
      assert.equal(await page.getByTestId('formal-library-canvas').count(),1,'Only the new library canvas may remain')
      assert.equal(await page.locator('#asset-card-select-poster-june').count(),0,'A stale canvas would expose the old library')
      await page.getByText('已选择 2 份', { exact: true }).waitFor()
      assert.equal(await page.getByRole('alert').count(), 0)
    })
  }
)

if (failures.length > 0) {
  console.error(`\n--- bulk-action-review TDD summary: ${failures.length} FAILED ---`)
  process.exit(1)
}

console.log('\n--- All bulk-action-review TDD regression tests PASSED ---')
