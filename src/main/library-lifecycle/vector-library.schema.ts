import {isKnownLibrarySchemaVersion} from './library-schema-version'
import type Database from 'better-sqlite3'
import {applyAssetUsageSchema} from './asset-usage.schema'
import {rebuildCaptureFormats} from '../work-mode/work-media.schema'

export function applyVectorLibrarySchema(db: Database.Database) {
  const version=Number(db.pragma('user_version',{simple:true}))
  if (isKnownLibrarySchemaVersion(version,19)) return
  if (!db.inTransaction || !Number.isInteger(version) || version<1 || version>18) throw Error('VECTOR_SCHEMA_UNSUPPORTED')
  applyAssetUsageSchema(db)
  rebuildCaptureFormats(db,19)
  if ((db.pragma('foreign_key_check') as unknown[]).length) throw Error('VECTOR_RELATION_INVALID')
  db.pragma('user_version=19')
}
