import { openLab } from './launch.ts'
import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
const observations = new Map<string, { budget: number; raw: number[] }>()
function record(key: string, budget: number, start: number) {
  const entry = observations.get(key) ?? { budget, raw: [] }
  entry.raw.push(Number((performance.now() - start).toFixed(2)))
  observations.set(key, entry)
}
for (let i = 0; i < 3; i++) {
  const home = mkdtempSync(join(tmpdir(), 'gallery-performance-'))
  try {
    for (const label of ['cold', 'restart']) {
      const start = performance.now()
      const lab = await openLab({ home, size: 10000 })
      try {
        const [page] = lab.pages
        page.setDefaultTimeout(8000)
        const click = (name: string) =>
          page.getByText(name, { exact: true }).filter({ visible: true }).click()
        await page.getByRole('checkbox').first().click({ trial: true })
        record(label, 3000, start)
        const query = page.getByLabel('搜索素材')
        for (const state of ['off', 'on', 'crashed']) {
          if (state !== 'off') {
            await click('设置')
            if (state === 'on') await click('插件与固定操作')
            const change = performance.now()
            if (state === 'on') {
              await click('启用参考插件')
              await click('使用清单视图')
            } else {
              await click('模拟崩溃')
              await page.getByText('已恢复内置画廊').waitFor()
            }
            record(state + '.change', 500, change)
            await click('返回画廊')
          }
          for (const word of ['mist.png', 'dew.png']) {
            const host = performance.now()
            const result = await lab.measure.search({ query: word })
            record(state + '.host', 200, host)
            await query.fill(word)
            const submitted = performance.now()
            await query.press('Enter')
            await page.getByText(new RegExp('100/' + result.total + ' 张')).waitFor()
            await page
              .getByRole('checkbox', { name: '勾选 ' + word })
              .first()
              .click({ trial: true })
            record(state + '.actionable', 500, submitted)
            const grid = page.getByRole(state === 'on' ? 'list' : 'region', {
              name: state === 'on' ? '清单视图' : '素材',
            })
            await grid.hover()
            const scroll = performance.now()
            await page.mouse.wheel(0, 450)
            while (!(await grid.evaluate((el) => el.scrollTop > 0))) {
              if (performance.now() - scroll > 1000) throw Error('no scroll')
              await new Promise((r) => setTimeout(r, 8))
            }
            record(state + '.scroll', 100, scroll)
          }
        }
      } finally {
        await lab.close()
      }
    }
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
}
const report = Object.fromEntries(
  [...observations].map(([key, { raw, budget }]) => {
    const sorted = [...raw].sort((a, b) => a - b)
    const percentile = (p: number) => sorted[Math.ceil(p * raw.length) - 1]
    return [
      key,
      {
        n: raw.length,
        p50: percentile(0.5),
        p95: percentile(0.95),
        max: sorted.at(-1),
        budget,
        over: raw.filter((t) => t > budget).length,
        raw,
      },
    ]
  }),
)
console.log(JSON.stringify({ report, hostPeakKB: process.resourceUsage().maxRSS }, null, 2))
