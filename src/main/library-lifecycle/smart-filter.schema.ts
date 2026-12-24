import type Database from 'better-sqlite3'
import {isKnownLibrarySchemaVersion} from './library-schema-version'
import {applyWorkSetRetirementSchema} from './work-set-retirement.schema'

export const SMART_FILTER_SQL=`
CREATE TABLE smart_filters (
 id TEXT PRIMARY KEY NOT NULL,
 name TEXT NOT NULL,
 revision INTEGER NOT NULL CHECK(revision>0),
 format_version INTEGER NOT NULL CHECK(format_version>0),
 criteria_json TEXT NOT NULL,
 dependencies_json TEXT NOT NULL
);
CREATE TABLE smart_filter_receipts (
 request_id TEXT PRIMARY KEY NOT NULL,
 command_digest TEXT NOT NULL,
 filter_id TEXT NOT NULL,
 revision INTEGER NOT NULL,
 kind TEXT NOT NULL CHECK(kind IN ('create','save','delete'))
);
`

export function applySmartFilterSchema(db:Database.Database){
  const version=db.pragma('user_version',{simple:true})
  if(isKnownLibrarySchemaVersion(version,17))return
  applyWorkSetRetirementSchema(db)
  db.exec(SMART_FILTER_SQL)
  db.pragma('user_version=17')
}
