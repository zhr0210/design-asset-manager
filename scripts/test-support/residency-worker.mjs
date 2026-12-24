import fs from 'node:fs/promises'
import { join } from 'node:path'
import sharp from 'sharp'

const [role, root] = process.argv.slice(2)
if (!process.send || !['vision', 'retrieval'].includes(role)) throw Error('INVALID_CONTROLLED_WORKER')
sharp.cache(false)
sharp.concurrency(1)
let logicalBytes = 0
const samples = []
async function decode(index) {
  if (!Number.isInteger(index) || index < 0 || index > 5) throw Error('INVALID_SAMPLE')
  const source = await fs.readFile(join(root, String(index) + '.png'))
  logicalBytes += source.length
  const { data, info } = await sharp(source)
    .resize(16, 16, { fit: 'fill' })
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true })
  if (info.channels !== 3 || data.length !== 768) throw Error('INVALID_THUMBNAIL')
  const length = Math.hypot(...data)
  if (!(length > 0)) throw Error('EMPTY_IMAGE')
  return Array.from(data, value => value / length)
}
process.on('message', async message => {
  try {
    if (message === 'stop') {
      process.disconnect()
      return
    }
    if (message === 'load') {
      if (role === 'retrieval') for (let i = 0; i < 6; i++) samples.push(await decode(i))
      process.send({ logicalBytes })
      return
    }
    if (message.role !== role) throw Error('ROLE_MISMATCH')
    if (role === 'vision') {
      const colors = [0, 0, 0]
      const values = await decode(message.index)
      values.forEach((value, i) => {
        colors[i % 3] += value
      })
      process.send({ logicalBytes, dominant: colors.indexOf(Math.max(...colors)) })
    } else {
      const channel = ['红色海报', '绿色海报', '蓝色海报'].indexOf(message.text)
      const english = ['red poster', 'green poster', 'blue poster'].indexOf(message.text)
      const component = Math.max(channel, english)
      if (component < 0 || samples.length !== 6) throw Error('UNKNOWN_TERM')
      const scores = samples.map(values =>
        values.reduce((sum, value, i) => (i % 3 === component ? sum + value / 16 : sum), 0),
      )
      process.send({ logicalBytes, scores })
    }
  } catch {
    process.exitCode = 1
    process.disconnect()
  }
})
