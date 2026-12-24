import { createHash, randomBytes, randomUUID } from 'node:crypto'
import type Database from 'better-sqlite3'
import type { ToolGrant, ToolScope } from '../../shared/contracts/external-tools.contract'

const GRANT_LIMIT = 20
const digest = (key: string) => createHash('sha256').update(key).digest('hex')
type Row = { id: string; name: string; scopes: string; created_at: string; last_used_at: string | null }

/** Named keys for outside programs. A lost key cannot be read back, only replaced. */
export function createToolGrants(database: Database.Database) {
  database.exec(`CREATE TABLE IF NOT EXISTS external_tool_grants(
    id TEXT PRIMARY KEY, name TEXT NOT NULL, key_digest TEXT NOT NULL UNIQUE, scopes TEXT NOT NULL,
    created_at TEXT NOT NULL, last_used_at TEXT)`)
  const project = (row: Row): ToolGrant => ({ id: row.id, name: row.name, scopes: JSON.parse(row.scopes), createdAt: row.created_at, lastUsedAt: row.last_used_at })
  return {
    list: () => (database.prepare('SELECT * FROM external_tool_grants ORDER BY created_at').all() as Row[]).map(project),
    create({ name, scopes }: { name: string; scopes: ToolScope[] }) {
      const { count } = database.prepare('SELECT COUNT(*) AS count FROM external_tool_grants').get() as { count: number }
      if (count >= GRANT_LIMIT) throw Error(`最多连接 ${GRANT_LIMIT} 个工具，请先移除不用的。`)
      const key = 'dam_' + randomBytes(32).toString('base64url')
      database.prepare('INSERT INTO external_tool_grants VALUES(?,?,?,?,?,NULL)').run(randomUUID(), name, digest(key), JSON.stringify(scopes), new Date().toISOString())
      return key
    },
    revoke: (id: string) => database.prepare('DELETE FROM external_tool_grants WHERE id=?').run(id).changes === 1,
    /** Looked up by digest, so comparison time says nothing about a stored key. */
    authenticate(key: string): ToolGrant | null {
      const row = database.prepare('SELECT * FROM external_tool_grants WHERE key_digest=?').get(digest(key)) as Row | undefined
      if (!row) return null
      database.prepare('UPDATE external_tool_grants SET last_used_at=? WHERE id=?').run(new Date().toISOString(), row.id)
      return project(row)
    }
  }
}
export type ToolGrants = ReturnType<typeof createToolGrants>
