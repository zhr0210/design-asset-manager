// Prepares the DAM inference host on this Mac from model files that are already here. Downloads nothing.
//   node setup.mjs --key-sha256 <hash> --assistant <GGUF folder> [--root ~/Models/DAM] [--listen 192.168.64.1] [--port 18080]
import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { access, copyFile, mkdir, readdir, readFile, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs, promisify } from 'node:util'
import { readConfig } from './gateway.mjs'

const GiB = 1024 ** 3
const run = promisify(execFile)
const here = dirname(fileURLToPath(import.meta.url))
const { values } = parseArgs({ options: {
  root: { type: 'string', default: join(homedir(), 'Models/DAM') },
  assistant: { type: 'string' }, 'key-sha256': { type: 'string' },
  listen: { type: 'string', default: '192.168.64.1' }, port: { type: 'string', default: '18080' },
} })
const root = resolve(values.root)
const out = join(root, 'host')
const engines = join(root, 'engines')

async function digest(files, ...facts) {
  const total = createHash('sha256')
  for (const file of files) {
    const hash = createHash('sha256')
    for await (const part of createReadStream(file, { highWaterMark: 8 * 1024 ** 2 })) hash.update(part)
    total.update(hash.digest())
  }
  return total.update(JSON.stringify(facts)).digest('hex')
}

await mkdir(out, { recursive: true, mode: 0o700 })
await copyFile(join(here, 'embedding_worker.py'), join(out, 'embedding_worker.py'))
await copyFile(join(here, 'gateway.mjs'), join(out, 'gateway-core.mjs'))
// The entry keeps the name that login items installed by an earlier setup already start.
await writeFile(join(out, 'gateway.mjs'), (await readFile(join(here, 'serve.mjs'), 'utf8')).replace('./gateway.mjs', './gateway-core.mjs'))

const llama = join(engines, 'llama-b13360')
try { await access(join(llama, 'llama-server')) }
catch { await run('/usr/bin/tar', ['-xzf', llama + '-bin-macos-arm64.tar.gz', '-C', engines]) }

const mini = join(root, 'OpenBMB/MiniCPM-V-4.7-1B-gguf')
const miniFiles = ['MiniCPM-V-4_7-1B-F16.gguf', 'mmproj-model-f16.gguf'].map(f => join(mini, f))
const miniArgs = ['--ctx-size', '16384', '--parallel', '2', '--gpu-layers', 'all', '--jinja', '--reasoning', 'off',
  '--cache-ram', '0', '--no-webui']
const analysis = {
  name: 'minicpm-v-4.7-1b',
  command: [join(llama, 'llama-server'), '--model', miniFiles[0], '--mmproj', miniFiles[1], '--host', '{socket}', ...miniArgs],
  fingerprint: await digest([...miniFiles, join(engines, 'llama-b13360-bin-macos-arm64.tar.gz')], miniArgs),
  memoryBytes: 6 * GiB, idleSeconds: 900, parallel: 2, startSeconds: 120, maxImages: 1,
}

const gemma = join(root, 'google/embeddinggemma-2')
const worker = join(out, 'embedding_worker.py')
const embeddings = {
  name: 'embeddinggemma-2',
  command: [join(engines, 'gemma2/bin/python'), '-I', '-B', worker, gemma, 'mps'],
  fingerprint: await digest([join(gemma, 'model.safetensors'), join(gemma, 'tokenizer.json'), join(gemma, 'config.json'), worker], 'mps'),
  // Slow to start and needed by every search, so it stays longer. It still leaves when another model needs the room.
  memoryBytes: 4 * GiB, idleSeconds: 3600, parallel: 1, startSeconds: 180,
}

const models = { analysis, embeddings }
if (values.assistant) {
  const folder = resolve(values.assistant)
  const names = (await readdir(folder)).filter(n => n.endsWith('.gguf')).sort()
  const projector = names.find(n => n.startsWith('mmproj'))
  const weights = names.filter(n => n !== projector)
  if (!weights.length || !projector) throw Error('The assistant folder needs GGUF weights and an mmproj file.')
  const splash = join(engines, 'Splash.app/Contents/Resources/splash')
  const draft = join(root, 'RadixArk/Qwen4-35B-A3B-Dflash2')
  const name = 'local/' + weights[0].replace(/(-\d+-of-\d+)?\.gguf$/, '')
  const args = ['--max-concurrent-requests', '1', '--max-context', '32768', '--max-memory', '20G', '--max-cache-disk', '0',
    '--reasoning-effort', 'none', '--shutdown-timeout', '1s']
  models.assistant = {
    name,
    command: [join(splash, 'python/bin/python3'), '-s', '-P', '-B', '-m', 'install.launcher', 'serve', '--offline', '--no-webui',
      '--model', name, '--model-dir', folder, '--mmproj', join(folder, projector), '--draft-model', draft,
      '--host', 'unix:{socket}', ...args],
    env: { PYTHONPATH: splash, SPLASH_DATA_DIR: join(out, 'splash-data'), CFFIXED_USER_HOME: '{home}', HF_HUB_DISABLE_TELEMETRY: '1' },
    ready: '/ready',
    fingerprint: await digest([...weights, projector].map(n => join(folder, n)).concat(join(draft, 'model.safetensors')), 'splash-1.8.0-m1', args),
    memoryBytes: 22 * GiB, idleSeconds: 600, parallel: 1, startSeconds: 600, maxImages: 8,
  }
}

const config = readConfig({ listen: values.listen, port: Number(values.port), keySha256: values['key-sha256'], models })
await writeFile(join(out, 'config.json'), JSON.stringify(config, null, 2) + '\n', { mode: 0o600 })
const text = s => s.replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c])
await writeFile(join(out, 'com.dam.inference-host.plist'), `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>Label</key><string>com.dam.inference-host</string>
<key>ProgramArguments</key><array>${[process.execPath, join(out, 'gateway.mjs'), join(out, 'config.json')].map(a => `<string>${text(a)}</string>`).join('')}</array>
<key>RunAtLoad</key><true/><key>KeepAlive</key><true/><key>ThrottleInterval</key><integer>10</integer>
<key>StandardOutPath</key><string>${text(join(out, 'host.log'))}</string>
<key>StandardErrorPath</key><string>${text(join(out, 'host.log'))}</string>
</dict></plist>
`, { mode: 0o600 })
console.log(JSON.stringify(Object.fromEntries(Object.entries(models).map(([role, m]) => [role, { name: m.name, fingerprint: m.fingerprint }])), null, 2))
console.log(`Start: launchctl bootstrap gui/$(id -u) ${join(out, 'com.dam.inference-host.plist')}`)
console.log('Stop:  launchctl bootout gui/$(id -u)/com.dam.inference-host')
