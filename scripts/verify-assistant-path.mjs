export async function verifyAssistant({
  desktop,
  web,
  app,
  observe,
  begin,
  proof,
  record,
  visible,
  hidden,
  button,
  textbox,
  role,
  requireThat,
  reopen,
}) {
  const panel = page => role(page, 'dialog', '本机助手')
  const images = page => role(panel(page), 'list', '本次图片').getByRole('listitem')
  const question = page => textbox(panel(page), '提问')
  const entry = page => button(page, '打开本机助手')
  const attach = page => button(page, '附到本机助手')
  const focusBack = locator => locator.evaluate(el => el === document.activeElement)
  const reviewModel = async (page, opener) => {
    await button(opener, '模型设置').click()
    const card = role(page, 'region', '助手模型')
    await visible(card)
    await card.locator('summary', { hasText: '在这台设备上运行的条件' }).click()
    const quant = role(card, 'combobox', '核对量化版本')
    await visible(quant)
    requireThat((await quant.locator('option').count()) === 21, 'Assistant quantization list changed')
    await quant.selectOption('UD-IQ2_S')
    const content = await card.innerText()
    requireThat(
      content.includes('Splash 1.7.6') && content.includes('助手尚未启用') && content.includes('空间待测'),
      'Unexpected activation',
    )
    await proof(page, 'assistant-configuration')
    await card.locator('summary', { hasText: '文件清单与版本' }).click()
    const details = await card.innerText()
    requireThat(
      details.includes('PLE IQ4_NL') &&
        details.includes('unsloth/Qwen4-35B-A3B-GGUF') &&
        details.includes('mmproj-BF16.gguf') &&
        details.includes('DFlash2') &&
        details.includes('b3564a9210e118b22a3062d741ab28a8e1038f6a94ae9b8e0ae3217cb368f8c4'),
      'Wrong component identity',
    )
    requireThat(await card.evaluate(el => el.scrollWidth <= el.clientWidth + 1), 'Model details overrun the panel')
    await proof(page, 'assistant-components')
    await role(page, 'link', '返回素材工作区').click()
    await visible(entry(page))
    await entry(page).click()
  }
  const idle = async (page, entryName) => {
    const overlap = await page.evaluate(name => {
      const control =
        document.querySelector('[aria-label="' + name + '"]') ??
        Array.from(document.querySelectorAll('button')).find(e => e.textContent.trim() === name)
      const rect = control.getBoundingClientRect()
      const intersections = Array.from(document.querySelectorAll('article img'), img => {
        const image = img.getBoundingClientRect()
        return (
          Math.max(0, Math.min(image.right, rect.right) - Math.max(image.left, rect.left)) *
          Math.max(0, Math.min(image.bottom, rect.bottom) - Math.max(image.top, rect.top))
        )
      })
      return {
        cssWidth: rect.width,
        cssHeight: rect.height,
        images: intersections.length,
        overlap: intersections.reduce((a, b) => a + b, 0),
      }
    }, entryName)
    record('collapsed entry geometry', { client: page === desktop ? 'desktop' : 'browser', entryName, ...overlap })
    requireThat(
      overlap.images === 4 && overlap.overlap === 0 && Math.min(overlap.cssWidth, overlap.cssHeight) >= 24,
      'Entry interfered with artwork or target size',
    )
  }
  const select = async (page, title) => role(page, 'checkbox', '选择 ' + title).press('Space')
  const gated = async (page, names) => {
    await visible(question(page))
    await visible(panel(page).getByText(/Splash 未就绪/))
    requireThat(
      !(await panel(page).getByRole('combobox').count()) && (await button(panel(page), '发送问题').isDisabled()),
      'Unexpected runtime selection or working send',
    )
    const items = images(page)
    requireThat((await items.count()) === names.length, 'Unexpected attachment count')
    for (const [index, name] of names.entries()) {
      const item = items.nth(index)
      requireThat((await item.innerText()).includes(name), 'Incorrect attachment order')
      await item.locator('img').evaluate(img => img.decode())
    }
  }
  begin('assistant · verify both entry points on the same four works')
  for (const page of [desktop, web]) {
    await visible(entry(page))
    await idle(page, '打开本机助手')
    await select(page, 'tidal-july')
    await select(page, 'ember')
    await visible(attach(page))
    await idle(page, '附到本机助手')
    requireThat(
      await attach(page).evaluate(control => {
        const zone = control.closest('.selectionbar'),
          r = zone.getBoundingClientRect()
        return (
          zone.scrollWidth === zone.clientWidth &&
          ['.floating-history', '.floating-actions'].every(selector => {
            const bounds = document.querySelector(selector).getBoundingClientRect()
            return (
              bounds.right <= r.left || r.right <= bounds.left || bounds.bottom <= r.top || r.bottom <= bounds.top
            )
          })
        )
      }),
      'Selection controls overlap or are clipped',
    )
    await proof(page, 'assistant-entry')
  }
  const opening = app.waitForEvent('window', { timeout: 12000 })
  await attach(desktop).click()
  await gated(desktop, ['tidal-july', 'ember'])
  await button(panel(desktop), '在独立窗口打开').click()
  const windowPage = await opening
  observe(windowPage)
  const win = await app.browserWindow(windowPage)
  await gated(windowPage, ['tidal-july', 'ember'])
  const bounds = await win.evaluate(w => ({
    size: w.getSize(),
    resizable: w.isResizable(),
    movable: w.isMovable(),
    pinned: w.isAlwaysOnTop(),
  }))
  requireThat(bounds.movable && bounds.resizable && !bounds.pinned, 'Wrong initial window options')
  record('assistant window at first open', bounds)
  const pin = button(windowPage, '置顶助手')
  await pin.click()
  await visible(windowPage.locator('button[aria-pressed="true"]'))
  requireThat(await win.evaluate(w => w.isAlwaysOnTop()), 'Pinning did not change the window')
  await question(windowPage).fill('这两张图的明暗关系如何？')
  await gated(windowPage, ['tidal-july', 'ember'])
  await proof(windowPage, 'assistant-pinned')
  await pin.click()
  await button(windowPage, '收起助手').click()
  await desktop.waitForFunction(() => document.activeElement?.textContent === '附到本机助手')
  requireThat(
    !(await win.evaluate(w => w.isVisible())) && (await focusBack(attach(desktop))),
    'Window did not return focus',
  )
  begin('assistant · independent browser order, cancel clear and restore by keyboard')
  await entry(web).click()
  await gated(web, ['tidal-july', 'ember'])
  requireThat(
    !(await question(web).inputValue()) && !(await button(web, '置顶助手').count()),
    'Desktop contents reached browser',
  )
  await question(web).fill('请核对两幅图的主色。')
  await button(web, '前移图 2').click()
  await visible(images(web).first().getByText('ember'))
  await gated(web, ['ember', 'tidal-july'])
  await proof(web, 'assistant-reordered')
  await question(web).press('Escape')
  await hidden(panel(web))
  requireThat(await focusBack(entry(web)), 'Browser did not return focus')
  await select(web, 'tidal-july')
  begin('assistant · shortcut from a focused selection checkbox retains previous order')
  await web.keyboard.press('Control+Shift+Period')
  await gated(web, ['ember', 'tidal-july'])
  requireThat((await question(web).inputValue()) === '请核对两幅图的主色。', 'Hidden question lost')
  await button(web, '收起助手').click()
  await hidden(panel(web))
  begin('assistant · return from settings without sending or losing the in-memory question')
  await role(web, 'link', '打开设置').click()
  await role(web, 'link', '返回素材工作区').click()
  await entry(web).click()
  await gated(web, ['ember', 'tidal-july'])
  requireThat(
    (await question(web).inputValue()) === '请核对两幅图的主色。',
    'Browser lost input on the settings round trip',
  )
  await proof(web, 'assistant-after-settings')
  begin('assistant · model settings on each client keep this question and attachment order')
  await reviewModel(web, web)
  await gated(web, ['ember', 'tidal-july'])
  requireThat((await question(web).inputValue()) === '请核对两幅图的主色。', 'Web model settings lost input')
  await button(web, '移除图 1').click()
  await hidden(images(web).nth(1))
  await gated(web, ['tidal-july'])
  await button(web, '清空会话').click()
  await button(web, '取消清空').click()
  await gated(web, ['tidal-july'])
  await button(web, '清空会话').click()
  await button(web, '确认清空会话').click()
  await hidden(images(web).first())
  requireThat(!(await question(web).inputValue()), 'Question survived clear')
  await button(web, '收起助手').click()
  await hidden(panel(web))
  await button(web, '取消选择').click()
  await select(desktop, 'ember')
  await entry(desktop).click()
  await gated(windowPage, ['tidal-july', 'ember'])
  requireThat((await question(windowPage).inputValue()) === '这两张图的明暗关系如何？', 'Desktop input lost')
  await reviewModel(desktop, windowPage)
  await gated(windowPage, ['tidal-july', 'ember'])
  requireThat(
    (await question(windowPage).inputValue()) === '这两张图的明暗关系如何？',
    'Desktop model settings lost input',
  )
  await button(windowPage, '收起助手').click()
  await desktop.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === '打开本机助手')
  await button(desktop, '取消选择').click()
  begin('assistant · end owner and release both sessions on library close')
  await reopen()
  requireThat(windowPage.isClosed(), 'Assistant survived authority change')
  await entry(web).click()
  await gated(web, [])
  requireThat(!(await question(web).inputValue()), 'Question crossed library sessions')
  await proof(web, 'assistant-fresh')
  await button(web, '收起助手').click()
}
