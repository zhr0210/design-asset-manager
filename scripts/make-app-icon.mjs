import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import sharp from 'sharp'

// Draws build/icon.icns, the copy in the browser launcher and build/icon.ico from build/icon/icon.svg. The .icns part needs macOS.
const artwork = fs.readFileSync('build/icon/icon.svg')
const draw = size => sharp(artwork, { density: 72 * Math.max(1, size / 824) }).resize(size, size).png().toBuffer()

/** macOS icons leave a margin and carry their own shadow; Windows icons fill the square. */
async function macPicture(size) {
  const inner = Math.round(size * 824 / 1024), margin = Math.round((size - inner) / 2), body = await draw(inner)
  const shadow = await sharp({ create: { width: size, height: size, channels: 4, background: '#0000' } })
    .composite([{ input: Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${inner}" height="${inner}"><rect width="${inner}" height="${inner}" rx="${inner * .226}" fill="#000" fill-opacity=".3"/></svg>`),
      left: margin, top: margin + Math.round(size * .01) }]).png().toBuffer()
  return sharp(size >= 64 ? await sharp(shadow).blur(size * .01).png().toBuffer() : shadow)
    .composite([{ input: body, left: margin, top: margin }]).png({ compressionLevel: 9 }).toBuffer()
}

const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'dam-icon-')), iconset = path.join(folder, 'icon.iconset')
fs.mkdirSync(iconset)
try {
  for (const size of [16, 32, 128, 256, 512]) for (const scale of [1, 2])
    fs.writeFileSync(path.join(iconset, `icon_${size}x${size}${scale === 2 ? '@2x' : ''}.png`), await macPicture(size * scale))
  execFileSync('/usr/bin/iconutil', ['-c', 'icns', iconset, '-o', 'build/icon.icns'])
  fs.mkdirSync('build/macos/DAM 浏览器版.app/Contents/Resources', { recursive: true })
  fs.copyFileSync('build/icon.icns', 'build/macos/DAM 浏览器版.app/Contents/Resources/icon.icns')
} finally {
  fs.rmSync(folder, { recursive: true, force: true })
}

const sizes = [16, 24, 32, 48, 64, 128, 256], pictures = await Promise.all(sizes.map(draw))
const header = Buffer.alloc(6 + 16 * sizes.length)
header.writeUInt16LE(1, 2)
header.writeUInt16LE(sizes.length, 4)
let at = header.length
sizes.forEach((size, i) => {
  const entry = 6 + 16 * i
  header.writeUInt8(size % 256, entry)
  header.writeUInt8(size % 256, entry + 1)
  header.writeUInt16LE(1, entry + 4)
  header.writeUInt16LE(32, entry + 6)
  header.writeUInt32LE(pictures[i].length, entry + 8)
  header.writeUInt32LE(at, entry + 12)
  at += pictures[i].length
})
fs.writeFileSync('build/icon.ico', Buffer.concat([header, ...pictures]))
