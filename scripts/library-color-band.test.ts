import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Page, Route } from 'playwright'
import { withLibraryRoute } from './test-support/library-route'

const assets = [
  {
    id: 'poster-blue',
    title: '蓝色海报',
    file_name: 'blue-poster.png',
    thumbnail_path: '/media/active/poster-blue.svg',
    width: 320,
    height: 200,
    ai_caption: '主色蓝色参考',
    ai_caption_is_user_edited: 1,
    file_type: 'png'
  },
  {
    id: 'poster-red',
    title: '蓝色封面',
    file_name: 'red-cover.png',
    thumbnail_path: '/media/active/poster-red.svg',
    width: 320,
    height: 200,
    ai_caption: '文字含蓝色但实测偏红',
    ai_caption_is_user_edited: 1,
    file_type: 'png'
  }
]

const media = (route: Route) => {
  const fill = route.request().url().includes('poster-red') ? '#993333' : '#336699'
  return route.fulfill({
    contentType: 'image/svg+xml',
    body: `<svg xmlns="http://www.w3.org/2000/svg" width="320" height="200"><rect width="320" height="200" fill="${fill}"/></svg>`
  })
}

async function installColorHarness(page: Page) {
  await page.locator('#asset-card-open-poster-blue').waitFor()
  await page.evaluate(() => {
    const client = (window as any).damClient
    const qa = (window as any).__libraryQA.qa
    const baseSearch = client.searchAssetsPage.bind(client)
    const state = {
      colorCalls: [] as Array<{ assetId: string; libraryIdentity: string; generation: string }>,
      searches: [] as any[],
      orgWrites: [] as any[],
      orgRevision: 1,
      folders: [
        {
          id: 'palette-1',
          name: '品牌色板',
          kind: 'palette',
          parentId: null,
          assetIds: [],
          colors: [{ hex: '#336699', sourceAssetId: 'poster-blue' }]
        }
      ],
      palettes: {
        'poster-blue': {
          success: true,
          value: {
            source: 'controlled-preview',
            recipe: 'srgb-128-alpha-histogram4-nearest5-v1',
            sampleWidth: 128,
            sampleHeight: 80,
            colors: [
              { hex: '#336699', percentage: 66.67 },
              { hex: '#CC8822', percentage: 33.33 }
            ]
          }
        },
        'poster-red': {
          success: true,
          value: {
            source: 'controlled-preview',
            recipe: 'srgb-128-alpha-histogram4-nearest5-v1',
            sampleWidth: 128,
            sampleHeight: 80,
            colors: [{ hex: '#993333', percentage: 100 }]
          }
        }
      } as Record<string, any>
    }

    client.library.previewColors = async (scope: any) => {
      state.colorCalls.push(scope)
      return state.palettes[scope.assetId] ?? { success: false, error: 'PREVIEW_DECODE_FAILED' }
    }

    client.library.organizationRead = async () => ({
      success: true,
      value: {
        folders: structuredClone(state.folders),
        revision: state.orgRevision,
        sessionToken: 'fixture-session',
        requiresUpgrade: false
      }
    })

    client.library.organizationWrite = async (request: any) => {
      state.orgWrites.push(structuredClone(request.command))
      const cmd = request.command
      if (cmd.kind === 'add-color') {
        const folder = state.folders.find((f) => f.id === cmd.folderId)
        if (folder && !folder.colors.some((c: any) => c.hex.toUpperCase() === cmd.hex.toUpperCase())) {
          folder.colors.push({ hex: cmd.hex.toUpperCase(), sourceAssetId: cmd.sourceAssetId ?? null })
        }
      } else if (cmd.kind === 'remove-color') {
        const folder = state.folders.find((f) => f.id === cmd.folderId)
        if (folder) folder.colors = folder.colors.filter((c: any) => c.hex.toUpperCase() !== cmd.hex.toUpperCase())
      } else if (cmd.kind === 'update') {
        const folder = state.folders.find((f) => f.id === cmd.folderId)
        if (folder) {
          folder.name = cmd.name
          folder.parentId = cmd.parentId
        }
      } else if (cmd.kind === 'create') {
        state.folders.push({
          id: 'folder-' + (state.folders.length + 1),
          name: cmd.name,
          kind: cmd.folderKind,
          parentId: cmd.parentId ?? null,
          assetIds: cmd.assetIds ?? [],
          colors: cmd.color ? [{ hex: cmd.color.hex.toUpperCase(), sourceAssetId: cmd.color.sourceAssetId ?? null }] : []
        })
      }
      state.orgRevision += 1
      return {
        success: true,
        value: {
          folders: structuredClone(state.folders),
          revision: state.orgRevision,
          sessionToken: 'fixture-session',
          requiresUpgrade: false
        }
      }
    }

    client.searchAssetsPage = async (request: any) => {
      const page = await baseSearch(request)
      if (request.retainSnapshot !== false) state.searches.push(structuredClone(request))
      if (!request.color) return page
      const targetHex = request.color.hex.toUpperCase()
      const minPct = Number(request.color.minimumPercentage)
      const matches = page.matches.filter((entry: any) => {
        const measured = state.palettes[entry.asset.id]
        if (!measured?.success) return false
        const hit = measured.value.colors.find((c: any) => c.hex.toUpperCase() === targetHex)
        return Boolean(hit && hit.percentage >= minPct)
      }).map((entry: any) => {
        const hit = state.palettes[entry.asset.id].value.colors.find((c: any) => c.hex.toUpperCase() === targetHex)
        return {
          ...entry,
          explanation: {
            evidence: [{
              kind: 'color',
              match: 'measured',
              label: `预览颜色 ${targetHex} · ${hit.percentage.toFixed(2)}% · 近色 ΔE≤${request.color.tolerance}`
            }]
          }
        }
      })
      return {
        ...page,
        matches,
        total: matches.length,
        colors: { measured: qa.rows.length, unavailable: 0, total: qa.rows.length, recipe: 'srgb-128-alpha-histogram4-v1' }
      }
    }

    ;(window as any).__colorHarness = state
    // Trigger useLibraryOrganization refresh so the fixture palette folder is loaded.
    const store = (window as any).__libraryQA.store
    store.setState({ assets: [...store.getState().assets] })
  })
}

await test('measured color band hands off to color search with ΔE/ratio confirmation, preserves other filters, supports undo/clear, and ignores theme/resize drift', async () => {
  await withLibraryRoute(async (page) => {
    page.setDefaultTimeout(3800)
    await page.context().grantPermissions(['clipboard-read', 'clipboard-write'])
    await installColorHarness(page)

    const searchInput = page.getByRole('textbox', { name: '搜索素材' })
    const untaggedBtn = page.getByRole('button', { name: '未标签', exact: true })
    await page.getByRole('button', { name: '标签筛选', exact: true }).click()
    await untaggedBtn.click()
    await page.keyboard.press('Escape')
    await searchInput.fill('蓝色')
    await searchInput.press('Enter')

    // Counter-example: typing a color word ("蓝色") must NOT silently generate a hard color filter.
    await page.waitForFunction(() => {
      const searches = (window as any).__colorHarness.searches
      const last = searches.at(-1)
      return last?.query === '蓝色' && last?.untagged === true
    })
    const colorWordSearch = await page.evaluate(() => (window as any).__colorHarness.searches.at(-1))
    assert.equal(colorWordSearch.color, undefined, 'Typing a color word must not silently create a hard color filter')
    await page.locator('#asset-card-open-poster-blue').waitFor({ state: 'visible' })
    await page.locator('#asset-card-open-poster-red').waitFor({ state: 'visible' })

    // Open inspector for poster-blue and verify measured swatches + theme/viewport invariance.
    await page.locator('#asset-card-open-poster-blue').click()
    const paletteSection = page.locator('.lc-side-details section[aria-label="配色与占比"]')
    await paletteSection.waitFor()
    await paletteSection.getByText('怎么算出来的', { exact: true }).waitFor()
    const swatches = paletteSection.locator('.palette button')
    await swatches.nth(1).waitFor()

    const readSwatches = () => swatches.evaluateAll((els) =>
      els.map((el) => ({ label: el.getAttribute('aria-label') ?? '', title: el.getAttribute('title') ?? '' }))
    )
    const preview=page.locator('.inspector-preview')
    const visual=await preview.locator('img').boundingBox()
    const trigger=await paletteSection.boundingBox()
    assert.ok(visual && trigger && trigger.y>=visual.y+visual.height-0.5,'The inspector action obscures the artwork edge')
    const colorWidths=await swatches.evaluateAll(nodes=>nodes.map(node=>node.getBoundingClientRect().width))
    assert.ok(Math.abs(colorWidths[0]/colorWidths[1]-2)<0.01,'The color band should show the measured ratio')
    const beforeSwatches = await readSwatches()
    assert.equal(beforeSwatches.length, 2)
    assert.match(beforeSwatches[0].label, /#336699/i)
    assert.match(beforeSwatches[0].title, /#336699.*66\.67%/i)
    assert.match(beforeSwatches[1].label, /#CC8822/i)
    assert.match(beforeSwatches[1].title, /#CC8822.*33\.33%/i)

    await swatches.first().click()
    assert.equal(await page.evaluate(() => navigator.clipboard.readText()), '#336699')

    await page.getByRole('button', { name: '切换明暗外观', exact: true }).click()
    await page.setViewportSize({ width: 960, height: 760 })
    assert.deepEqual(await readSwatches(), beforeSwatches, 'Theme toggle and viewport resize must not alter measured swatches')
    await swatches.first().click()
    assert.equal(await page.evaluate(() => navigator.clipboard.readText()), '#336699')
    await page.setViewportSize({ width: 1280, height: 1000 })

    // Open color menu via keyboard (Shift+F10) and hand off "#336699" to color search.
    const searchCountBeforeHandoff = await page.evaluate(() => (window as any).__colorHarness.searches.length)
    await swatches.first().focus()
    await swatches.first().press('Shift+F10')
    const menu = page.getByRole('menu', { name: /颜色 #336699 菜单/i })
    await menu.waitFor()
    const findByColorItem = menu.getByRole('menuitem', { name: '按此颜色查找', exact: true })
    await findByColorItem.waitFor({ state: 'visible' })
    await findByColorItem.click()

    // Popover & color fields must open with prefilled HEX, WITHOUT applying color filter before confirmation.
    const hexInput = page.getByRole('textbox', { name: '查找颜色代码' })
    const pctInput = page.getByRole('spinbutton', { name: '颜色最低占比' })
    const toleranceSelect = page.getByRole('combobox', { name: '颜色近色范围' })
    await hexInput.waitFor({ state: 'visible' })
    assert.equal((await hexInput.inputValue()).toUpperCase(), '#336699')

    await page.waitForTimeout(300)
    const searchesBeforeConfirm = await page.evaluate((from) => (window as any).__colorHarness.searches.slice(from), searchCountBeforeHandoff)
    assert.equal(searchesBeforeConfirm.some((s: any) => Boolean(s.color)), false, 'Selecting "按此颜色查找" must wait for user confirmation of ΔE and ratio before filtering')
    await page.locator('#asset-card-open-poster-red').waitFor({ state: 'visible' })

    // User confirms ratio (40%) and tolerance (ΔE≤15), preserving existing query and untagged filter.
    await pctInput.fill('40')
    await toleranceSelect.selectOption('15')
    await page.getByRole('button', { name: '应用颜色筛选', exact: true }).click()

    await page.waitForFunction(() => {
      const last = (window as any).__colorHarness.searches.at(-1)
      return last?.color?.hex === '#336699' && last?.color?.minimumPercentage === 40 && last?.color?.tolerance === 15
    })
    const confirmedSearch = await page.evaluate(() => (window as any).__colorHarness.searches.at(-1))
    assert.equal(confirmedSearch.query, '蓝色', 'Confirming color search must preserve existing text query')
    assert.equal(confirmedSearch.untagged, true, 'Confirming color search must preserve existing quick filters')
    await page.locator('#asset-card-open-poster-blue').waitFor({ state: 'visible' })
    await page.locator('#asset-card-open-poster-red').waitFor({ state: 'detached' })

    // Non-color-only active state text must identify active color and threshold.
    const retrievalDialog = page.getByRole('dialog', { name: '检索与索引维护' })
    assert.match(await retrievalDialog.textContent() ?? '', /#336699.*40%/)

    // Second swatch handoff must update prefilled HEX, and canceling without confirm must NOT overwrite active filter.
    const countBeforeSecondHandoff = await page.evaluate(() => (window as any).__colorHarness.searches.length)
    await swatches.nth(1).click({ button: 'right' })
    await page.getByRole('menuitem', { name: '按此颜色查找', exact: true }).click()
    await hexInput.waitFor({ state: 'visible' })
    assert.equal((await hexInput.inputValue()).toUpperCase(), '#CC8822', 'A subsequent "按此颜色查找" must sync the draft HEX input')
    await page.getByRole('button', { name: '收起检索设置', exact: true }).click()
    await page.waitForTimeout(300)
    const searchesAfterCancel = await page.evaluate((from) => (window as any).__colorHarness.searches.slice(from), countBeforeSecondHandoff)
    assert.equal(searchesAfterCancel.some((s: any) => s.color?.hex === '#CC8822'), false, 'Dismissing without confirmation must not apply the draft color')
    await page.locator('#asset-card-open-poster-red').waitFor({ state: 'detached' })

    // Undo / remove color filter must restore non-color matches while preserving query + untagged.
    const countBeforeRemove = await page.evaluate(() => (window as any).__colorHarness.searches.length)
    await page.getByRole('button', { name: '查找方式与检索筛选' }).click()
    await page.getByRole('button', { name: '移除颜色筛选', exact: true }).click()
    await page.waitForFunction((from) => {
      const tail = (window as any).__colorHarness.searches.slice(from)
      return tail.some((s: any) => s.color === undefined)
    }, countBeforeRemove)
    const undoneSearch = await page.evaluate(() => (window as any).__colorHarness.searches.at(-1))
    assert.equal(undoneSearch.color, undefined)
    assert.equal(undoneSearch.query, '蓝色', 'Removing color filter must preserve existing text query')
    assert.equal(undoneSearch.untagged, true, 'Removing color filter must preserve existing quick filters')
    await page.locator('#asset-card-open-poster-red').waitFor({ state: 'visible' })

    // Re-apply then clear all filters via menu.
    await page.getByRole('button', { name: '应用颜色筛选', exact: true }).click()
    await page.waitForFunction(() => Boolean((window as any).__colorHarness.searches.at(-1)?.color))
    await page.getByRole('button', { name: '更多功能菜单' }).click()
    await page.getByRole('menuitem', { name: '清除所有筛选', exact: true }).click()
    await page.waitForFunction(() => {
      const last = (window as any).__colorHarness.searches.at(-1)
      return last?.query === '' && !last?.untagged && last?.color === undefined
    })
    assert.equal(await searchInput.inputValue(), '')
    assert.equal(await page.getByRole('button', { name: '取消筛选 未标签素材' }).count(), 0)
  }, { assets, media })
})

await test('preview colors re-measure on asset version change and measurement failure is not masked by stale stored palette', async (t) => {
  await withLibraryRoute(async (page) => {
    page.setDefaultTimeout(3800)
    await installColorHarness(page)

    const paletteSection = page.locator('.lc-side-details section[aria-label="配色与占比"]')

    await t.test('updating asset revision re-measures preview colors instead of showing stale swatches', async () => {
      await page.locator('#asset-card-open-poster-blue').click()
      await paletteSection.locator('.palette button[aria-label*="336699"]').waitFor()
      assert.equal(
        await page.evaluate(() => (window as any).__colorHarness.colorCalls.filter((c: any) => c.assetId === 'poster-blue').length),
        1
      )

      // Mutate the same asset id to rev:2 with a new preview palette.
      await page.evaluate(() => {
        const harness = (window as any).__colorHarness
        harness.palettes['poster-blue'] = {
          success: true,
          value: {
            source: 'controlled-preview',
            recipe: 'srgb-128-alpha-histogram4-nearest5-v1',
            sampleWidth: 128,
            sampleHeight: 80,
            colors: [{ hex: '#11AA55', percentage: 100 }]
          }
        }
        const { store, qa } = (window as any).__libraryQA
        qa.rows[0].revision = 'rev:2'
        qa.rows[0].thumbnail_path = '/media/active/poster-blue-v2.svg'
        const updated = store.getState().assets.map((a: any) =>
          a.id === 'poster-blue'
            ? { ...a, revision: 'rev:2', thumbnailPath: '/media/active/poster-blue-v2.svg', fileUrl: '/media/active/poster-blue-v2.svg' }
            : a
        )
        const selected = updated.find((a: any) => a.id === 'poster-blue')
        store.setState({ assets: updated, selectedAsset: selected })
      })

      await paletteSection.locator('.palette button[aria-label*="11AA55"]').waitFor({ state: 'visible' })
      assert.equal(await paletteSection.locator('.palette button[aria-label*="336699"]').count(), 0)
      assert.equal(
        await page.evaluate(() => (window as any).__colorHarness.colorCalls.filter((c: any) => c.assetId === 'poster-blue').length),
        2,
        'Changing asset revision must trigger a fresh previewColors measurement'
      )
    })

    await t.test('previewColors failure is surfaced with retry even when asset carries stale color_palette_json', async () => {
      await page.evaluate(() => {
        const harness = (window as any).__colorHarness
        harness.palettes['poster-red'] = { success: false, error: 'PREVIEW_DECODE_FAILED' }
        const { store } = (window as any).__libraryQA
        const legacyPaletteJson = JSON.stringify({
          image_palette: { colors: [{ hex: '#AA1122', percentage: 100 }] }
        })
        const red = store.getState().assets.find((a: any) => a.id === 'poster-red')
        store.getState().setSelectedAsset({ ...red, color_palette_json: legacyPaletteJson })
      })

      await page.waitForFunction(() =>
        (window as any).__colorHarness.colorCalls.some((c: any) => c.assetId === 'poster-red')
      )

      const retryBtn = paletteSection.getByRole('button', { name: '重试取色', exact: true })
      await retryBtn.waitFor({ state: 'visible' })
      await paletteSection.getByText('配色暂不可用').waitFor({ state: 'visible' })
      assert.equal(
        await paletteSection.locator('.palette button[aria-label*="AA1122"]').count(),
        0,
        'Stale color_palette_json must not mask a failed preview color measurement'
      )

      // Retry after transient failure succeeds and displays the newly measured color.
      await page.evaluate(() => {
        (window as any).__colorHarness.palettes['poster-red'] = {
          success: true,
          value: {
            source: 'controlled-preview',
            recipe: 'srgb-128-alpha-histogram4-nearest5-v1',
            sampleWidth: 128,
            sampleHeight: 80,
            colors: [{ hex: '#993333', percentage: 100 }]
          }
        }
      })
      await retryBtn.click()
      await paletteSection.locator('.palette button[aria-label*="993333"]').waitFor({ state: 'visible' })
      assert.equal(await paletteSection.getByText('配色暂不可用').count(), 0)
    })
  }, { assets, media })
})

await test('entering a palette folder with checked assets keeps add-color and edit-folder controls reachable while preserving selection', async () => {
  await withLibraryRoute(async (page) => {
    page.setDefaultTimeout(3800)
    await installColorHarness(page)

    // Check an asset in All view so bulkSelectedAssetIds is non-empty.
    await page.locator('#asset-card-select-poster-blue').check()
    await page.locator('.selectionbar').getByText('1 份已选').waitFor()

    // Navigate to Folders and open the palette folder.
    await page.getByRole('button', { name: '文件夹', exact: true }).click()
    await page.getByRole('button', { name: '打开文件夹 品牌色板', exact: true }).click()
    await page.locator('.formal-palette-grid').waitFor()

    const addColorBtn = page.getByRole('button', { name: '添加颜色', exact: true })
    const editFolderBtn = page.getByRole('button', { name: '编辑文件夹', exact: true })
    const newPaletteBtn = page.getByRole('button', { name: '新建色板', exact: true })
    await addColorBtn.waitFor({ state: 'visible' })
    await editFolderBtn.waitFor({ state: 'visible' })
    await newPaletteBtn.waitFor({ state: 'visible' })

    // Add a color while selection is preserved.
    await addColorBtn.click()
    const colorDialog = page.getByRole('dialog', { name: '收藏颜色' })
    await colorDialog.waitFor()
    await colorDialog.getByRole('textbox', { name: '颜色代码' }).fill('#229966')
    await colorDialog.getByRole('button', { name: '保存颜色', exact: true }).click()
    await colorDialog.waitFor({ state: 'detached' })
    await page.getByRole('button', { name: '复制收藏颜色 #229966', exact: true }).waitFor()

    // Rename/edit the palette folder while selection is preserved.
    await editFolderBtn.click()
    const editDialog = page.getByRole('dialog', { name: '编辑文件夹' })
    await editDialog.waitFor()
    await editDialog.getByRole('textbox', { name: '文件夹名称' }).fill('品牌主色板')
    await editDialog.getByRole('button', { name: '保存文件夹', exact: true }).click()
    await editDialog.waitFor({ state: 'detached' })
    await page.locator('.floating-navigation').getByText('品牌主色板', { exact: true }).waitFor()

    const writes = await page.evaluate(() => (window as any).__colorHarness.orgWrites)
    assert.deepEqual(writes, [
      { kind: 'add-color', folderId: 'palette-1', hex: '#229966', sourceAssetId: null },
      { kind: 'update', folderId: 'palette-1', name: '品牌主色板', parentId: null }
    ])

    // Returning to All still retains the checked asset selection.
    await page.getByRole('button', { name: '全部', exact: true }).click()
    await page.locator('.selectionbar').getByText('1 份已选').waitFor()
  }, { assets, media })
})
