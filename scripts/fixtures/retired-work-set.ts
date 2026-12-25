import Database from 'better-sqlite3'

export interface RetiredWorkSet { id: string; name: string; assetIds: string[]; columns: number; device?: string; layout?: object }

/** Adds a work set the way older versions stored it. The app no longer writes these tables, but it must keep their rows. */
export function seedRetiredWorkSet(file: string, set: RetiredWorkSet) {
  const db = new Database(file)
  try {
    db.pragma('foreign_keys = ON')
    db.transaction(() => {
      // Before v16 the note and colours had no default.
      const legacy = (db.pragma('table_info(work_sets)') as { name: string }[]).some(column => column.name === 'note')
      db.prepare(legacy ? "INSERT INTO work_sets VALUES(?,?,'',?,1,'[]','2026-10-01')" : "INSERT INTO work_sets VALUES(?,?,?,1,'2026-10-01')")
        .run(set.id, set.name, set.columns)
      set.assetIds.forEach((id, position) => db.prepare('INSERT INTO work_set_members VALUES(?,?,?)').run(set.id, id, position))
      if (set.layout) db.prepare('INSERT INTO work_window_layouts VALUES(?,?,?)').run(set.id, set.device ?? 'device:test', JSON.stringify(set.layout))
    })()
  } finally { db.close() }
}

export function readRetiredWorkSet(file: string, id: string) {
  const db = new Database(file, { readonly: true })
  try {
    const row = db.prepare<[string], { name: string; revision: number }>('SELECT name,revision FROM work_sets WHERE id=?').get(id)
    const layout = db.prepare<[string], string>('SELECT layout_json FROM work_window_layouts WHERE set_id=?').pluck().get(id)
    return { ...row, layout: layout === undefined ? null : JSON.parse(layout),
      assetIds: db.prepare('SELECT asset_id FROM work_set_members WHERE set_id=? ORDER BY position').pluck().all(id) }
  } finally { db.close() }
}
