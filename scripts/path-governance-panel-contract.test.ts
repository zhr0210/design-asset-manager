import assert from 'node:assert/strict'
import fs from 'node:fs/promises'

const summaryPath = 'src/renderer/components/settings/PathGovernanceSummary.tsx'
const doctorPanelPath = 'src/renderer/components/settings/DoctorPanel.tsx'
const settingsPath = 'src/renderer/routes/Settings.tsx'

const summarySource = await fs.readFile(summaryPath, 'utf8')
const doctorPanelSource = await fs.readFile(doctorPanelPath, 'utf8')
const settingsSource = await fs.readFile(settingsPath, 'utf8')

assert.ok(summarySource.length > 0)
assert.match(doctorPanelSource, /PathGovernanceSummary/)
assert.match(doctorPanelSource, /<PathGovernanceSummary report=\{report\} \/>/)
assert.match(summarySource, /projectDoctorPathSummaryDisplay/)
assert.doesNotMatch(summarySource, /const\s+STATUS_STYLE/)
assert.doesNotMatch(summarySource, /MANAGED_PATH_KEYS/)
assert.doesNotMatch(summarySource, /function buildSummary/)
assert.doesNotMatch(summarySource, /function collectPaths/)
assert.doesNotMatch(summarySource, /function maskPath/)
assert.doesNotMatch(summarySource, /Path governance/)
assert.doesNotMatch(summarySource, /No Doctor report has been loaded yet/)

assert.doesNotMatch(summarySource, /ipcRenderer|damClient|window\.damClient/)
assert.doesNotMatch(summarySource, /process\.platform/)
assert.doesNotMatch(summarySource, /from ['"](?:node:)?fs['"]|from ['"](?:node:)?path['"]|require\(['"](?:node:)?fs['"]\)|require\(['"](?:node:)?path['"]\)/)
assert.doesNotMatch(summarySource, /writeFile|unlink|rename|openPath|revealInFolder/)
assert.doesNotMatch(summarySource, /\brm\s*\(|\brmSync\s*\(/)
assert.doesNotMatch(summarySource, /\bfetch\s*\(|XMLHttpRequest|https?:\s*request|createConnection|createServer/)
assert.doesNotMatch(summarySource, /startRuntime|restartRuntime|stopRuntime|child_process|execFile\s*\(/)
assert.doesNotMatch(summarySource, />[^<]*(cleanup|migrate|repair)[^<]*</i)
assert.doesNotMatch(summarySource, /button/i)

const effectBlocks = doctorPanelSource.match(/useEffect\(\(\) => \{[\s\S]*?\}, \[\]\)/g) ?? []
assert.ok(effectBlocks.every((block) => !block.includes('runAll')))
assert.match(doctorPanelSource, /api\.runAll\(\)/)
assert.match(doctorPanelSource, /api\.getLastReport\(\)/)
assert.match(doctorPanelSource, /api\.clearLastReport\(\)/)
assert.match(doctorPanelSource, /api\.listChecks\(\)/)

assert.match(settingsSource, /const conflicting = dirty && !saving && pathDraft\?\.base !== settings\.libraryPath/)
assert.match(settingsSource, /if \(busy \|\| !ready \|\| !pathDraft \|\| !dirty \|\| conflicting \|\| leave\) return/)
assert.match(settingsSource, /updateSettings\(\{ libraryPath \}, \{ libraryPath: pathDraft\.base \}\)/)
assert.doesNotMatch(settingsSource, /PathGovernanceSummary/)
assert.doesNotMatch(settingsSource, /test-path-governance-panel/)

// Behavioral check: path preference save sends only libraryPath and original baseline,
// preserves unrelated settings, and retains unsaved draft on conflict.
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

useSettingsStore.setState({ pathDraft: { value: '/synthetic/library/next', base: '/synthetic/library/base' } })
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

// Simulate peer change to libraryPath while local draft still holds the old baseline.
stored = { ...stored, libraryPath: '/synthetic/library/peer' }
useSettingsStore.setState({ pathDraft: { value: '/synthetic/library/local', base: '/synthetic/library/next' } })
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
assert.deepEqual(useSettingsStore.getState().pathDraft, {
  value: '/synthetic/library/local',
  base: '/synthetic/library/next'
})
