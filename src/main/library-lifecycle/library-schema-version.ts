import type Database from 'better-sqlite3'
import type { LibraryFormat } from '../../shared/contracts/library-format.contract'

/** Known Managed profiles only. Feature presence never grants write authority. */
export const CURRENT_MANAGED_SCHEMA_VERSION = 21
export function isKnownLibrarySchemaVersion(version: unknown, minimum = 1): version is number {
  return typeof version === 'number' && Number.isInteger(version) && version >= minimum && version <= CURRENT_MANAGED_SCHEMA_VERSION
}
export function readLibraryFormat(active: { database: Database.Database; identity: string; generation: string }): LibraryFormat {
  const version = Number(active.database.pragma('user_version', { simple: true }))
  return { libraryIdentity: active.identity, generation: active.generation, outdated: version < CURRENT_MANAGED_SCHEMA_VERSION }
}
