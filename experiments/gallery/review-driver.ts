import type { Page } from 'playwright'

export async function approve(page: Page, expected: RegExp, text?: string) {
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  await button('核对外部提案').click()
  const dialog = page.getByRole('dialog', { name: '外部提案' })
  await dialog.getByText(expected).waitFor()
  await dialog.getByRole('img').evaluate(async (img) => (img as HTMLImageElement).decode())
  if (text) await dialog.getByText(text, { exact: true }).waitFor()
  await button('批准提案').click()
  await dialog.getByText('已保存', { exact: true }).waitFor()
  await button('关闭').click()
}
