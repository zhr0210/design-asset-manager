import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import { registerDisabledAppIpc } from '../src/main/ipc/disabled-app.ipc'
const settingsRouteSource = await fs.readFile('src/renderer/routes/Settings.tsx', 'utf8')
const settingsStoreSource = await fs.readFile('src/renderer/stores/settings.store.ts', 'utf8')
const aiWorkspaceSource = await fs.readFile('src/renderer/routes/AiWorkspace.tsx', 'utf8')
const compositionSource = await fs.readFile('src/main/ipc/main-ipc-composition.ts', 'utf8')

// Neither client mounts a migration panel. Legacy migration commands stay disabled.
assert.doesNotMatch(settingsRouteSource, /SettingsMigrationPanel/)
assert.doesNotMatch(aiWorkspaceSource, /SettingsMigrationPanel/)
assert.match(compositionSource, /registerDisabledAppIpc\(dependencies\.handle\)/)
assert.doesNotMatch(compositionSource, /registerSettingsMigrationIpc\(/)
const disabled = new Map<string, (...args: any[]) => unknown>()
registerDisabledAppIpc((channel, handler) => { disabled.set(channel, handler) })
for (const channel of ['settingsMigration:createPlan', 'settingsMigration:dryRun', 'settingsMigration:analyze', 'settingsMigration:listBackups']) {
  assert.ok(disabled.has(channel), channel)
  assert.deepEqual(await disabled.get(channel)!({}), { success: false, error: 'This operation is unavailable while Active Library authority is active.', code: 'LIBRARY_FEATURE_DISABLED' }, channel)
}
assert.doesNotMatch(settingsRouteSource, /AiRuntimePanel/)

const saveHandlerStart = settingsRouteSource.indexOf('const selectFolder')
const saveHandlerEnd = settingsRouteSource.indexOf('return <div className="ui-page', saveHandlerStart)
const saveHandlerBlock = settingsRouteSource.slice(saveHandlerStart, saveHandlerEnd)
assert.match(saveHandlerBlock, /updateSettings/)
assert.doesNotMatch(saveHandlerBlock, /settingsMigration|createPlan|dryRun|analyze|listBackups/)
assert.doesNotMatch(settingsStoreSource, /settingsMigration|settings-migration/)
console.log('settings-migration retained panel boundaries and formal absence passed')
