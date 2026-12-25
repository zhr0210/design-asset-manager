import fs from 'node:fs/promises'
import path from 'node:path'
import ts from 'typescript'

export type AssetAuthoritySources = ReadonlyMap<string, string>
export type AssetAuthorityViolation = Readonly<{ code: string; file: string }>

const LEGACY_READONLY_WORKSPACE = 'src/main/legacy-readonly-workspace/legacy-readonly-workspace.ts'
const READONLY_LIBRARY_DATABASE_HELPER = 'src/main/library-lifecycle/readonly-library-database.internal.ts'
const READONLY_LIBRARY_DATABASE_BINDINGS = [
  'openReadonlyLibraryDatabase',
  'sqliteRecoverySidecarsAbsent'
].sort().join(',')

// Reviewed consumers of the existing authority, not new global DB owners.
const LIBRARY_CONSUMER_IMPORTS: Record<string, Record<string, string>> = {
  'src/main/ai-acceptance/acceptance-service.ts': {
    'src/main/library-lifecycle/index.ts': 'createActiveLibraryHost',
    'src/main/library-lifecycle/production-active-library-dependencies.ts': 'createProductionActiveLibraryHostDependencies'
  },
  'src/main/retrieval-workspace/query-file-grants.ts': {
    'src/main/library-lifecycle/bounded-preview-reader.ts': 'readBoundedPreviewBytes'
  },
  'src/main/independent-tags/tag-execution-controller.ts': {
    'src/main/library-lifecycle/library-schema-version.ts': 'isKnownLibrarySchemaVersion'
  },
}

/** Development-only adapter. Read source text, never import application modules. */
export async function readAssetAuthoritySources(): Promise<AssetAuthoritySources> {
  const sources = new Map<string, string>()
  async function visit(directory: string): Promise<void> {
    for (const entry of await fs.readdir(directory, { withFileTypes: true })) {
      const file = path.posix.join(directory, entry.name)
      if (entry.isDirectory() && !['tests', '__tests__', 'extensions'].includes(entry.name)) {
        await visit(file)
      } else if (entry.isFile() && /\.[cm]?[jt]sx?$/.test(file) && !/\.(?:d|test|spec)\.[cm]?[jt]sx?$/.test(file)) {
        sources.set(file, await fs.readFile(file, 'utf8'))
      }
    }
  }
  for (const directory of ['src/main', 'src/preload', 'src/renderer', 'src/shared']) {
    await visit(directory)
  }
  // Main also runs this file, which is shared with the standalone inference host.
  const gateway = 'host-inference/gateway.mjs'
  sources.set(gateway, await fs.readFile(gateway, 'utf8'))
  return sources
}

/** Source-policy evidence only; this cannot grant Library write authority. */
export function checkAssetAuthorityBaseline(sources: AssetAuthoritySources): readonly AssetAuthorityViolation[] {
  const violations: AssetAuthorityViolation[] = []
  const main = sources.get('src/main/index.ts') ?? ''
  const activeIpc = sources.get('src/main/ipc/active-library.ipc.ts') ?? ''
  const commandFile = 'src/main/local-host/active-library-commands.ts'
  const commands = sources.get(commandFile) ?? ''
  const preload = sources.get('src/preload/index.ts') ?? ''
  const workspaceClient = sources.get('src/shared/client/workspace-client.ts') ?? ''
  const host = sources.get('src/main/library-lifecycle/active-library-host.ts') ?? ''
  if (/initDatabase|ColorPaletteService|startQueueSync|resolvePythonExecutable/u.test(main) ||
    /registerAssetIpc|registerTagIpc|registerAssetTagIpc|registerAiWorkerIpc|registerPathGovernanceIpc/u.test(main)) {
    violations.push({ code: 'active-authority-composition-changed', file: 'src/main/index.ts' })
  }
  if (!commands.includes("'assets:delete'") || !commands.includes('LEGACY_DELETE_DISABLED') ||
    !/dependencies\.isTrustedSender\?\.\(event\)\s*!==\s*true/u.test(activeIpc) || !commands.includes('CHANNEL_LIBRARY_TRASH_PREPARE') ||
    !activeIpc.includes('createActiveLibraryCommands') || !activeIpc.includes('commands.invoke(channel, ...args)')) {
    violations.push({ code: 'active-authority-ipc-changed', file: 'src/main/ipc/active-library.ipc.ts' })
  }
  if (preload.includes("'assets:delete'") || workspaceClient.includes("'assets:delete'")) {
    violations.push({ code: 'active-authority-bridge-changed', file: 'src/preload/index.ts' })
  }
  if (host.includes('getDatabase') || /withDatabase|setDatabase\(/u.test(host)) {
    violations.push({ code: 'active-authority-host-changed', file: 'src/main/library-lifecycle/active-library-host.ts' })
  }
  for (const file of ['src/main/active-library-runtime.ts', 'src/main/app-storage/app-storage.ts', 'src/main/ipc/active-library.ipc.ts']) {
    if (!sources.has(file)) violations.push({ code: 'active-authority-source-missing', file })
  }
  const visited = new Set<string>()
  const visit = (file: string, libraryAllowed: boolean): void => {
    if (visited.has(file)) return
    visited.add(file)
    const sourceText = sources.get(file)
    if (sourceText === undefined) { violations.push({ code: 'active-authority-source-missing', file }); return }
    const source = ts.createSourceFile(file, sourceText, ts.ScriptTarget.Latest, true)
    for (const dependency of runtimeImports(source)) {
      const target = localTarget(file, dependency.specifier)
      if (!target) continue
      const resolved = resolveSource(target, sources)
      if (!resolved) {
        if (!/\.(?:json|css|scss|svg|png|jpe?g|webp|ico)$/u.test(target)) {
          violations.push({ code: 'active-authority-source-missing', file })
        }
        continue
      }
      const exactReadonlyHelper = file === LEGACY_READONLY_WORKSPACE &&
        resolved === READONLY_LIBRARY_DATABASE_HELPER &&
        [...dependency.bindings].sort().join(',') === READONLY_LIBRARY_DATABASE_BINDINGS
      const reviewedBinding = LIBRARY_CONSUMER_IMPORTS[file]?.[resolved]
      const exactConsumer = reviewedBinding !== undefined &&
        [...dependency.bindings].sort().join(',') === reviewedBinding
      const isLibrary = /(?:^|\/)(?:capture-intake|library-lifecycle)(?:[/.]|$)/u.test(resolved)
      const currentAllowsLibrary = libraryAllowed || file === 'src/main/active-library-runtime.ts' || file === 'src/main/ipc/active-library.ipc.ts'
      if (isLibrary && !currentAllowsLibrary && !exactReadonlyHelper && !exactConsumer) {
        violations.push({ code: 'active-authority-composition-changed', file })
      }
      visit(resolved, libraryAllowed || (isLibrary && !exactReadonlyHelper) ||
        file === 'src/main/active-library-runtime.ts' || file === 'src/main/ipc/active-library.ipc.ts')
    }
  }
  visit('src/main/index.ts', false)
  visit('src/preload/index.ts', false)
  for (const [file, source] of sources) {
    if (['src/renderer/stores/asset.store.ts', 'src/renderer/components/asset/AssetDeleteButton.tsx', 'src/renderer/routes/Library.tsx'].includes(file)) {
      if (/api\.(?:saveAsset|deleteAsset)\s*\(/u.test(source) || /(?:promoteCandidate|promotion)/iu.test(source)) violations.push({ code: 'active-authority-renderer-boundary', file })
    }
  }
  const trashRegistrations = (commands.match(/handle\(CHANNEL_LIBRARY_TRASH_(?:PREPARE|DISPATCH|INSPECT|LIST),/gu) ?? []).length
  if (trashRegistrations < 4) violations.push({ code: 'active-authority-ipc-changed', file: 'src/main/ipc/active-library.ipc.ts' })
  return violations
}

function literal(node: ts.Node | undefined): string | undefined {
  return node && ts.isStringLiteralLike(node) ? node.text : undefined
}

function runtimeImports(source: ts.SourceFile): Array<{ specifier: string; bindings: string[] }> {
  const imports: Array<{ specifier: string; bindings: string[] }> = []
  walk(source, (node) => {
    if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
      const clause = node.importClause
      const names = clause?.namedBindings
      if (clause?.isTypeOnly || (names && ts.isNamedImports(names) && !clause?.name &&
        names.elements.length > 0 && names.elements.every((name) => name.isTypeOnly))) return
      imports.push({ specifier: node.moduleSpecifier.text, bindings:
        names && ts.isNamedImports(names)
          ? names.elements.filter((name) => !name.isTypeOnly).map((name) => name.propertyName?.text ?? name.name.text)
          : ['*'] })
    } else if (ts.isExportDeclaration(node) && !node.isTypeOnly && node.moduleSpecifier &&
      ts.isStringLiteral(node.moduleSpecifier)) {
      if (node.exportClause && ts.isNamedExports(node.exportClause) &&
        node.exportClause.elements.every((name) => name.isTypeOnly)) return
      imports.push({ specifier: node.moduleSpecifier.text, bindings:
        node.exportClause && ts.isNamedExports(node.exportClause)
          ? node.exportClause.elements.filter((name) => !name.isTypeOnly).map((name) => name.propertyName?.text ?? name.name.text)
          : ['*'] })
    } else if (ts.isImportEqualsDeclaration(node) && !node.isTypeOnly &&
      ts.isExternalModuleReference(node.moduleReference) && literal(node.moduleReference.expression)) {
      imports.push({ specifier: literal(node.moduleReference.expression)!, bindings: ['*'] })
    } else if (ts.isCallExpression(node) &&
      (node.expression.kind === ts.SyntaxKind.ImportKeyword ||
        (ts.isIdentifier(node.expression) && node.expression.text === 'require')) &&
      node.arguments[0] && ts.isStringLiteralLike(node.arguments[0])) {
      imports.push({ specifier: node.arguments[0].text, bindings: ['*'] })
    }
  })
  return imports
}

function localTarget(file: string, specifier: string): string | undefined {
  if (specifier.startsWith('.')) return path.posix.join(path.posix.dirname(file), specifier)
  if (specifier.startsWith('@renderer/')) return specifier.replace('@renderer/', 'src/renderer/')
  return undefined
}

function resolveSource(target: string, sources: ReadonlyMap<string, unknown>): string | undefined {
  const stem = target.replace(/\.[cm]?[jt]sx?$/, '')
  return [target, ...['.ts', '.tsx', '.js', '.mjs', '.cjs', '/index.ts', '/index.tsx']
    .map((suffix) => `${stem}${suffix}`)].find((file) => sources.has(file))
}

function walk(node: ts.Node, visit: (node: ts.Node) => void): void {
  visit(node)
  ts.forEachChild(node, (child) => { walk(child, visit) })
}
