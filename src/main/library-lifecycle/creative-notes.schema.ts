import type Database from 'better-sqlite3'
import {applyTranscriptionSchema} from '../ocr/transcription.schema'
import {isKnownLibrarySchemaVersion} from './library-schema-version'

export const CREATIVE_SQL=`CREATE TABLE creative_notes (
 asset_id TEXT NOT NULL REFERENCES assets(id) ON DELETE CASCADE,
 field TEXT NOT NULL CHECK(field IN ('idea','prompt')),
 asset_revision TEXT NOT NULL,
 source_generation TEXT NOT NULL,
 revision INTEGER NOT NULL CHECK(revision>0),
 format_version INTEGER NOT NULL CHECK(format_version>0),
 entry_json TEXT NOT NULL,
 updated_at TEXT NOT NULL,
 PRIMARY KEY(asset_id,field)
);
CREATE TABLE creative_receipts (
 request_id TEXT PRIMARY KEY NOT NULL,
 asset_id TEXT NOT NULL,
 field TEXT NOT NULL,
 revision INTEGER NOT NULL CHECK(revision>0),
 command_digest TEXT NOT NULL,
 approval_digest TEXT UNIQUE,
 FOREIGN KEY(asset_id,field) REFERENCES creative_notes(asset_id,field) ON DELETE CASCADE
);`
export function applyCreativeSchema(db:Database.Database) {
 const version=Number(db.pragma('user_version',{simple:true}))
 if(!db.inTransaction||!isKnownLibrarySchemaVersion(version))throw Error('CREATIVE_SCHEMA_UNSUPPORTED')
 if(version>=21)return
 applyTranscriptionSchema(db)
 db.exec(CREATIVE_SQL)
 db.pragma('user_version=21')
}
