import assert from 'node:assert/strict'
import fs from 'node:fs'
const settingsSource = fs.readFileSync('src/renderer/routes/Settings.tsx', 'utf8')

// RUX: retained Doctor safety contract; retired Settings mount is intentionally absent.
assert.doesNotMatch(settingsSource, /import DoctorPanel|<DoctorPanel/)
const aboutSource = fs.readFileSync('src/renderer/routes/AboutPage.tsx', 'utf8')
assert.match(aboutSource, /to=\{appPath\('ai-diagnostics'\)\}/)
assert.match(aboutSource, /关于与帮助/)
assert.doesNotMatch(aboutSource, /构建编号|运行环境/)
