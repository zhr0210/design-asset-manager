import {isKnownLibrarySchemaVersion} from './library-schema-version'
import type Database from 'better-sqlite3'
import {applySmartFilterSchema} from './smart-filter.schema'

export const ASSET_USAGE_SQL = `
CREATE TABLE asset_usage_records (
  asset_id TEXT PRIMARY KEY NOT NULL REFERENCES assets(id) ON DELETE CASCADE,
  asset_revision TEXT NOT NULL,
  source_generation TEXT NOT NULL,
  revision INTEGER NOT NULL CHECK(revision>0),
  format_version INTEGER NOT NULL CHECK(format_version>0),
  entry_json TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE asset_usage_receipts (
  request_id TEXT PRIMARY KEY NOT NULL,
  asset_id TEXT NOT NULL REFERENCES assets(id) ON DELETE CASCADE,
  command_digest TEXT NOT NULL,
  revision INTEGER NOT NULL CHECK(revision>0)
);
`

export function applyAssetUsageSchema(db: Database.Database) {
  const version = Number(db.pragma('user_version',{simple:true}))
  if (isKnownLibrarySchemaVersion(version,18)) return
  if (!Number.isInteger(version) || version<1 || version>17) throw Error('ASSET_USAGE_SCHEMA_UNSUPPORTED')
  applySmartFilterSchema(db)
  db.exec(ASSET_USAGE_SQL)
  db.pragma('user_version=18')
}
