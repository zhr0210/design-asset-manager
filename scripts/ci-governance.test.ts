import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import yaml from 'js-yaml'

const workflowPath = '.github/workflows/cross-platform-governance.yml'
const ciDocPath = 'docs/platform/CI_MATRIX.md'
const doctorCiPath = 'scripts/doctor-ci-check.mjs'
const packageJsonPath = 'package.json'

const workflow = await fs.readFile(workflowPath, 'utf8')
const ciDoc = await fs.readFile(ciDocPath, 'utf8')
const doctorCi = await fs.readFile(doctorCiPath, 'utf8')
const packageJson = JSON.parse(await fs.readFile(packageJsonPath, 'utf8')) as {
  scripts?: Record<string, string>
}

// GitHub ignores the whole workflow when it is not valid YAML.
const parsed = yaml.load(workflow) as {
  jobs: { governance: { steps: { if?: string; run?: string }[] } }
}
const { steps } = parsed.jobs.governance
assert.ok(steps.length > 0)
// This test needs a real Windows process, so it cannot be part of the shared ci:governance chain.
assert.equal(
  steps.find((step) => step.run === 'npm run test-windows-codec-qualification')?.if,
  "runner.os == 'Windows'"
)

assert.match(workflow, /windows-2022/)
assert.match(workflow, /macos-latest/)
assert.match(workflow, /actions\/checkout@v6/)
assert.match(workflow, /actions\/setup-node@v6/)
assert.match(workflow, /npm ci/)
assert.match(workflow, /npm run typecheck/)
assert.match(workflow, /npm run build/)
assert.match(workflow, /npm run ci:governance/)

for (const requiredScript of [
  'ci:prepare-native-deps',
  'ci:test-governance',
  'ci:test-runtime-safety',
  'ci:governance',
  'doctor:ci',
  'test-ci-governance'
]) {
  assert.ok(packageJson.scripts?.[requiredScript], `Missing npm script: ${requiredScript}`)
}

assert.equal(packageJson.scripts?.['ci:prepare-native-deps'], 'electron-builder install-app-deps')
assert.match(packageJson.scripts?.['ci:governance'] ?? '', /^npm run ci:prepare-native-deps &&/)

assert.match(doctorCi, /doctor-check\.mjs/)
assert.match(doctorCi, /--json/)
assert.match(doctorCi, /status === 'error'/)
assert.match(doctorCi, /DAM_CI_SAFE/)

const executableSurface = [workflow, doctorCi].join('\n')
assert.doesNotMatch(executableSurface, /\b(cuda|notarize|publish|release|model download|download model)\b/i)
assert.doesNotMatch(executableSurface, /\b(curl|wget)\b/i)

// The Python unit tests need a few small libraries. That one pinned file is the only pip install allowed here.
const testRequirementsPath = 'ai-service/requirements-test.txt'
const pipCommands = executableSurface.split('\n').filter((line) => /\bpip3?\b/i.test(line)).map((line) => line.trim())
const { allowedWorkflowCommands } = JSON.parse(await fs.readFile('.codeindex/ci-artifact-denylist.json', 'utf8')) as {
  allowedWorkflowCommands: string[]
}
assert.deepEqual(allowedWorkflowCommands, [
  `python -m pip install --disable-pip-version-check --only-binary=:all: -r ${testRequirementsPath}`
])
assert.deepEqual(pipCommands, allowedWorkflowCommands)
const testRequirements = (await fs.readFile(testRequirementsPath, 'utf8')).split(/\r?\n/)
  .map((line) => line.trim()).filter((line) => line && !line.startsWith('#'))
assert.ok(testRequirements.length > 0)
for (const requirement of testRequirements) assert.match(requirement, /^[A-Za-z0-9_.-]+==[0-9][0-9.]*$/)
assert.doesNotMatch(testRequirements.join('\n'), /torch|transformers|onnx|optimum|datasets|cuda|cupy|paddle|llama/i)
// `py -3` must select the version that setup-python installed the packages into.
const pythonVersion = workflow.match(/python-version: '([\d.]+)'/)?.[1]
assert.ok(pythonVersion)
assert.ok(workflow.includes(`PY_PYTHON3: '${pythonVersion}'`))
assert.doesNotMatch(executableSurface, /npm run (?:pack|dist):/i)
const combined = [workflow, ciDoc, doctorCi, JSON.stringify(packageJson.scripts)].join('\n')
assert.match(combined, /DAM_DISABLE_MODEL_DOWNLOADS/)
assert.match(combined, /DAM_DISABLE_REAL_AI_WORKER/)
assert.match(combined, /DAM_DISABLE_EXTERNAL_INFERENCE/)
