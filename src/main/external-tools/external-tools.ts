import type Database from 'better-sqlite3'
import type { ActiveLibraryHost } from '../../shared/contracts/active-library.contract'
import { parseDecision, parseGrantInput, type ExternalTools } from '../../shared/contracts/external-tools.contract'
import { workId } from '../../shared/contracts/work-set.contract'
import type { LibraryTools } from '../library-tools/library-tools'
import { createToolGrants } from './grants'
import { serveMcp } from './mcp-server'
import { createProposals } from './proposals'
import { createTools } from './tools'

/** Outside programs keep the address in their settings, so the port stays the same once chosen. */
const PORTS = [47720, 47721, 47722, 47723, 47724]

/** Lets other software on this computer search the library and suggest changes, once the user turns it on. */
export function createExternalTools(deps: {
  database: Database.Database
  host: ActiveLibraryHost
  library: LibraryTools
  version: string
  changed(): void
  applied(): void
  ports?: number[]
}) {
  const { database } = deps
  database.exec('CREATE TABLE IF NOT EXISTS external_tool_service(singleton INTEGER PRIMARY KEY CHECK(singleton=1), enabled INTEGER NOT NULL, port INTEGER)')
  const grants = createToolGrants(database)
  const proposals = createProposals({ database, host: deps.host, library: deps.library })
  const tools = createTools({ library: deps.library, proposals, readPreview: id => deps.host.readPreview(id), proposed: deps.changed })
  let server: Awaited<ReturnType<typeof serveMcp>> | undefined
  let error: string | null = null
  let queue: Promise<unknown> = Promise.resolve()

  const saved = () => database.prepare('SELECT enabled, port FROM external_tool_service WHERE singleton=1').get() as { enabled: number; port: number | null } | undefined
  const save = (enabled: boolean, port: number | null) => database.prepare(
    'INSERT INTO external_tool_service VALUES(1,?,?) ON CONFLICT(singleton) DO UPDATE SET enabled=excluded.enabled, port=excluded.port').run(Number(enabled), port)

  async function start() {
    if (server) return
    error = null
    const chosen = saved()?.port, ports = chosen ? [chosen] : deps.ports ?? PORTS
    for (const port of ports) {
      try {
        server = await serveMcp({ port, version: deps.version, authenticate: grants.authenticate, tools })
        save(true, server.port)
        return
      } catch (reason) { if ((reason as NodeJS.ErrnoException).code !== 'EADDRINUSE') throw reason }
    }
    error = chosen ? `端口 ${chosen} 被其他程序占用。关闭那个程序后重新打开开关。` : '可用的端口都被占用，请关闭其他程序后重试。'
  }
  const stop = async () => { const current = server; server = undefined; await current?.close() }
  /** Turning the switch quickly must not leave two servers behind. */
  const inOrder = <T>(work: () => Promise<T>) => { const next = queue.then(work); queue = next.catch(() => {}); return next }

  const read = async (): Promise<ExternalTools> => ({
    enabled: Boolean(saved()?.enabled), address: server ? `http://127.0.0.1:${server.port}/mcp` : null, error,
    grants: grants.list(), proposals: await proposals.list()
  })
  return {
    read,
    resume: () => inOrder(async () => { if (saved()?.enabled) await start() }),
    enable: (value: unknown) => inOrder(async () => {
      if (typeof value !== 'boolean') throw Error('请重新选择是否开启。')
      save(value, saved()?.port ?? null)
      if (value) await start()
      else { error = null; await stop() }
      deps.changed()
      return read()
    }),
    async grant(value: unknown) {
      const key = grants.create(parseGrantInput(value))
      deps.changed()
      return { key, tools: await read() }
    },
    async revoke(value: unknown) {
      const id = workId(value)
      if (!grants.revoke(id)) throw Error('这个工具已经移除。')
      proposals.withdraw(id)
      deps.changed()
      return read()
    },
    async decide(value: unknown) {
      const decision = parseDecision(value)
      // Accepting can stop partway, and the card and gallery must then show what was already saved.
      try { await proposals.decide(decision) } finally {
        if (decision.accept) deps.applied()
        deps.changed()
      }
      return read()
    },
    close: () => inOrder(stop)
  }
}
export type ExternalToolsService = ReturnType<typeof createExternalTools>
