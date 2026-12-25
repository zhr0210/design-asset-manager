import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
const appSource = await fs.readFile('src/renderer/App.tsx', 'utf8')
const preloadSource = await fs.readFile('src/preload/index.ts', 'utf8')
const clientSource = await fs.readFile('src/shared/client/workspace-client.ts', 'utf8')
const aiWorkspaceSource = await fs.readFile('src/renderer/routes/AiWorkspace.tsx', 'utf8')
const aiConsoleSource = await fs.readFile(
  'src/renderer/routes/AiConsolePage.tsx',
  'utf8'
)

assert.match(appSource, /import AiConsolePage from ['"]\.\/routes\/AiConsolePage['"]/)
assert.match(aiConsoleSource, /export \{default\} from ['"]\.\/AiWorkspace['"]/)
assert.match(preloadSource, /createWorkspaceClient\(/)
assert.match(preloadSource, /exposeInMainWorld\(['"]damClient['"], client\)/)
assert.match(clientSource, /modelLibraryWorkspace:/)


console.log('model-library-workspace-ui passed')
assert.doesNotMatch(aiWorkspaceSource, /ModelLibraryPage|ManagedModelSettings|RetrievalModelSettings|AiServiceAcceptancePanel|ai-section-tabs/)
assert.match(aiWorkspaceSource, /'ocr', '本机文字识别', OcrEnvironmentSettings/)
assert.match(aiWorkspaceSource, /'local', '本机助手', AssistantSettings/)
