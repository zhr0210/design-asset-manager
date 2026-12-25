import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
const settingsPath = 'src/renderer/routes/Settings.tsx'
const settingsSource = await fs.readFile(settingsPath, 'utf8')

assert.match(settingsSource, /const base = settings.libraryPath[\s\S]*await api.settingsSelectFolder[\s\S]*updateSettings\(\{ libraryPath: path \}, \{ libraryPath: base \}\)/)
assert.doesNotMatch(settingsSource, /pathDraft|preferences-savebar/)
assert.doesNotMatch(settingsSource, /PathGovernanceSummary/)
assert.doesNotMatch(settingsSource, /test-path-governance-panel/)

// Behavioral check: path preference save sends only libraryPath and original baseline,
// preserves unrelated settings, and reloads the peer value on conflict.
const { installWorkspaceClient } = await import('../src/renderer/workspace-client')
const saves: Array<{ patch: Record<string, unknown>; expected: Record<string, unknown> | undefined }> = []
let stored: Record<string, unknown> = {
  libraryPath: '/synthetic/library/base',
  concurrency: 3,
  modelRootDir: '/synthetic/models/base'
}
installWorkspaceClient({
  settingsLoad: async () => structuredClone(stored),
  settingsSave: async (patch: Record<string, unknown>, expected?: Record<string, unknown>) => {
    saves.push({ patch: structuredClone(patch), expected: structuredClone(expected) })
    for (const key of Object.keys(patch)) {
      if ((stored[key] ?? null) !== expected?.[key]) throw new Error('SYNTHETIC_SETTINGS_CONFLICT')
    }
    stored = { ...stored, ...structuredClone(patch), concurrency: 7, modelRootDir: '/synthetic/models/peer' }
    return structuredClone(stored)
  }
} as any)

const { useSettingsStore } = await import('../src/renderer/stores/settings.store')
await useSettingsStore.getState().loadSettings(true)
assert.equal(useSettingsStore.getState().readState, 'ready')
assert.equal(useSettingsStore.getState().settings.libraryPath, '/synthetic/library/base')

await useSettingsStore.getState().updateSettings({ libraryPath: '/synthetic/library/next' }, { libraryPath: '/synthetic/library/base' })
assert.deepEqual(saves[0], {
  patch: { libraryPath: '/synthetic/library/next' },
  expected: { libraryPath: '/synthetic/library/base' }
})
assert.deepEqual(Object.keys(saves[0].patch), ['libraryPath'])
assert.deepEqual(Object.keys(saves[0].expected ?? {}), ['libraryPath'])
assert.equal(useSettingsStore.getState().settings.libraryPath, '/synthetic/library/next')
assert.equal(useSettingsStore.getState().settings.concurrency, 7)
assert.equal(useSettingsStore.getState().settings.modelRootDir, '/synthetic/models/peer')

// Simulate peer change to libraryPath while folder picker still holds the old baseline.
stored = { ...stored, libraryPath: '/synthetic/library/peer' }
await assert.rejects(
  useSettingsStore.getState().updateSettings({ libraryPath: '/synthetic/library/local' }, { libraryPath: '/synthetic/library/next' }),
  /SYNTHETIC_SETTINGS_CONFLICT/
)
assert.deepEqual(saves[1], {
  patch: { libraryPath: '/synthetic/library/local' },
  expected: { libraryPath: '/synthetic/library/next' }
})
assert.equal(stored.libraryPath, '/synthetic/library/peer')
assert.equal(useSettingsStore.getState().settings.libraryPath, '/synthetic/library/next')
await useSettingsStore.getState().loadSettings()
assert.equal(useSettingsStore.getState().settings.libraryPath, '/synthetic/library/peer')
