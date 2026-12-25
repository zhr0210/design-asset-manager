import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import { registerDisabledAppIpc } from '../src/main/ipc/disabled-app.ipc'
const settingsPath = 'src/renderer/routes/Settings.tsx'
const aiConsolePath = 'src/renderer/routes/AiConsolePage.tsx'
const aiWorkspacePath = 'src/renderer/routes/AiWorkspace.tsx'
const settingsSource = await fs.readFile(settingsPath, 'utf8')
const aiConsoleSource = await fs.readFile(aiConsolePath, 'utf8')
const aiWorkspaceSource = await fs.readFile(aiWorkspacePath, 'utf8')
const compositionSource = await fs.readFile('src/main/ipc/main-ipc-composition.ts', 'utf8')
assert.doesNotMatch(settingsSource, /AiRuntimePanel/)
// The workspace must not restore the retired Runtime/Doctor routes.
assert.match(aiConsoleSource, /export \{default\} from ['"]\.\/AiWorkspace['"]/)
assert.match(aiWorkspaceSource, /'diagnostics', '运行诊断', AiExecutionDiagnostics/)
assert.match(aiWorkspaceSource, /运行诊断/)
assert.doesNotMatch(aiWorkspaceSource, /AiRuntimePanel|DoctorPanel/)
assert.doesNotMatch(settingsSource, /<DoctorPanel/)
assert.match(compositionSource, /registerDisabledAppIpc\(dependencies\.handle\)/)
assert.doesNotMatch(compositionSource, /registerAiRuntimeIpc|registerDoctorIpc/)
const disabled = new Map<string, (...args: any[]) => unknown>()
registerDisabledAppIpc((channel, handler) => { disabled.set(channel, handler) })
for (const channel of ['aiRuntime:listRuntimes', 'aiRuntime:startRuntime', 'aiRuntime:probeOcrRealEvidence', 'doctor:runAll', 'doctor:repairCheck']) {
  assert.ok(disabled.has(channel), channel)
  assert.deepEqual(await disabled.get(channel)!({}), { success: false, error: 'This operation is unavailable while Active Library authority is active.', code: 'LIBRARY_FEATURE_DISABLED' }, channel)
}

const handleSaveStart = settingsSource.indexOf('const selectFolder')
const handleSaveEnd = settingsSource.indexOf('return <div className="ui-page', handleSaveStart)
const handleSaveBlock = settingsSource.slice(handleSaveStart, handleSaveEnd)
assert.match(handleSaveBlock, /updateSettings/)
assert.doesNotMatch(handleSaveBlock, /aiRuntime|aiRuntimeSettings|startRuntime|healthCheck/)
console.log('ai-runtime-panel removal and disabled workspace passed')
