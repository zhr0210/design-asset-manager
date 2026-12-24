import { createHash } from 'node:crypto'
import sharp from 'sharp'
import { corpus } from './corpus.ts'
import { Host } from './host.ts'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

const assets = await corpus()
const quality = JSON.parse(await readFile('results/quality.json', 'utf8'))
assert.deepEqual(
  assets.map((a) => a.sha),
  quality.assets.map((a: { sha: string }) => a.sha),
)
const before = await Promise.all(
  assets.map(async (a) =>
    (
      await sharp(Buffer.from(a.png, 'base64'))
        .resize({ width: 320, height: 400, fit: 'inside', withoutEnlargement: true })
        .png()
        .toBuffer()
    ).toString('base64'),
  ),
)
const after = assets.map((a) => a.preview)
const pixels = (values: string[]) =>
  Promise.all(
    values.map(async (value) =>
      createHash('sha256')
        .update(await sharp(Buffer.from(value, 'base64')).raw().toBuffer())
        .digest('hex'),
    ),
  )
const previewPixels = { before: await pixels(before), after: await pixels(after) }
assert.equal(previewPixels.after[1], JSON.parse(await readFile('results/access.json', 'utf8')).previewPixels)
const library = await Host.open({ size: 10000 })
try {
  const page = await library.connect('measure', ['search', 'details']).search({ query: '', mode: 'text' })
  const pages = [80, 100].map((count) => {
    const items = page.items.slice(0, count)
    assert.equal(items.length, count)
    const bytes = (previews?: string[]) =>
      Buffer.byteLength(
        JSON.stringify({
          value: {
            ...page,
            stale: [],
            items: items.map((a) => ({ ...a, png: previews?.[Number(a.draftKey) % assets.length] })),
          },
        }),
      )
    return { count, inline: bytes(before), paletteInline: bytes(after), metadata: bytes() }
  })
  const sizes = (values: string[]) => values.map((v) => Buffer.byteLength(v, 'base64'))
  console.log(
    JSON.stringify(
      { originalShaVerified: true, before: sizes(before), after: sizes(after), previewPixels, pages },
      null,
      2,
    ),
  )
} finally {
  await library.close()
}
