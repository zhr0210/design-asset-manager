import fs from 'node:fs/promises'
import { BUILD_IDENTITY_FILE, buildInputDigest, buildInputHashes } from './build-inputs.mjs'

const files = await buildInputHashes(), sourceDigest = buildInputDigest(files)
const identity = { buildId: 'dam-' + sourceDigest.slice(0, 16), sourceDigest, builtAt: new Date().toISOString(), digestAlgorithm: 'sha256(sorted-source-file-sha256-json)', sourceCount: Object.keys(files).length }
await fs.writeFile(BUILD_IDENTITY_FILE, '/** Generated at build time; excludes itself from the source digest. */\nexport const DAM_BUILD_IDENTITY = ' + JSON.stringify(identity, null, 2) + ' as const\n')
process.stdout.write(JSON.stringify({ buildId: identity.buildId, sourceCount: identity.sourceCount }) + '\n')
