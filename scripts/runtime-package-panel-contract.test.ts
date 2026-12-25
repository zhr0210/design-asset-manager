import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
const consoleSource = await fs.readFile('src/renderer/routes/AiConsolePage.tsx', 'utf8')
const preloadSource = await fs.readFile('src/shared/client/workspace-client.ts', 'utf8')

assert.match(consoleSource, /export \{default\} from '.\/AiWorkspace'/)
const formalWorkspace=await fs.readFile('src/renderer/routes/AiWorkspace.tsx','utf8')
assert.doesNotMatch(formalWorkspace,/RuntimePackagePanel/)

assert.match(preloadSource, /runtimePackage:\s*\{/)
assert.match(preloadSource, /selectLocalManifest: \(\) => transport\.invoke\(CHANNEL_RUNTIME_PACKAGE_SELECT_LOCAL_MANIFEST\)/)
assert.match(preloadSource, /executeSelection: \(request: RuntimePackageExecuteSelectionRequest\)/)
assert.match(preloadSource, /getExecutionStatus: \(request: RuntimePackageGetExecutionStatusRequest\)/)

console.log('runtime-package-panel-contract passed')
