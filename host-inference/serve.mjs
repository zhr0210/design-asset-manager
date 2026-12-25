// Runs the gateway on its own: node serve.mjs <config.json>
import { readFileSync } from 'node:fs'
import { createGateway } from './gateway.mjs'

const gateway = createGateway(JSON.parse(readFileSync(process.argv[2], 'utf8')))
const { address, port } = await gateway.listen()
console.log(`DAM inference host ready on http://${address}:${port}`)
for (const name of ['SIGINT', 'SIGTERM']) process.once(name, () => void gateway.close().then(() => process.exit(0)))
