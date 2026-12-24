import type Database from 'better-sqlite3'
import {applyVectorLibrarySchema} from '../library-lifecycle/vector-library.schema'
import {isKnownLibrarySchemaVersion} from '../library-lifecycle/library-schema-version'

export const VISUAL_TRANSCRIPTION_SQL=`CREATE TABLE visual_transcription_edits (
    asset_id TEXT PRIMARY KEY NOT NULL REFERENCES assets(id) ON DELETE CASCADE,
    preview_generation TEXT NOT NULL,
    evidence_id TEXT NOT NULL REFERENCES visual_ai_evidence(id) ON DELETE RESTRICT,
    revision INTEGER NOT NULL CHECK(revision>0),
    edited_text TEXT,
    updated_at TEXT NOT NULL
  );`

export function applyTranscriptionSchema(db:Database.Database) {
  const version=Number(db.pragma('user_version',{simple:true}))
  if (!db.inTransaction || !isKnownLibrarySchemaVersion(version)) throw Error('OCR_SCHEMA_UNSUPPORTED')
  if (version>=20) return
  applyVectorLibrarySchema(db)
  db.exec(VISUAL_TRANSCRIPTION_SQL)
  db.pragma('user_version=20')
}
