import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { homedir } from 'node:os'
import { ChecklistError, emptyManifest } from './checklist-api.mjs'

// Keep the database outside the web root, including when Vite serves the source tree.
export function defaultDirectory() {
  const base = process.env.LOCALAPPDATA || process.env.XDG_DATA_HOME || join(homedir(), '.local','share')
  return process.env.RESTOCKULATOR_DATA_DIR || join(base, 'Red Raccoon Games', 'Restockulator')
}

export async function openLocalDesk(directory = defaultDirectory()) {
  let sqlite
  try { sqlite = await import('node:sqlite') }
  catch { throw new ChecklistError(503, 'Local checklist storage requires Node.js 22.13 or newer. Restart the Restockulator server with a supported Node.js version.') }
  await mkdir(directory, {recursive: true, mode: 0o700})
  const db = new sqlite.DatabaseSync(join(directory, 'checklists.sqlite'))
  db.exec('PRAGMA busy_timeout=5000; CREATE TABLE IF NOT EXISTS checklist_data (desk TEXT NOT NULL, field TEXT NOT NULL, value TEXT NOT NULL, PRIMARY KEY (desk,field))')
  const read = db.prepare('SELECT value FROM checklist_data WHERE desk=? AND field=?')
  const write = db.prepare('INSERT INTO checklist_data (desk,field,value) VALUES (?,?,?) ON CONFLICT(desk,field) DO UPDATE SET value=excluded.value')
  const reserve = db.prepare('INSERT INTO checklist_data (desk,field,value) VALUES (?,?,?) ON CONFLICT(desk,field) DO NOTHING')
  const remove = db.prepare('DELETE FROM checklist_data WHERE desk=? AND field=?')
  function get(desk, field) {
    const entry = read.get(desk, field)
    return entry ? JSON.parse(entry.value) : null
  }
  function manifest(desk) { return get(desk, 'manifest') ?? emptyManifest() }
  return {
    manifest,
    outstanding: desk => get(desk, 'outstanding'),
    run: (desk, id) => get(desk, 'run:' + id),
    teamsReceipt: (desk, id) => get(desk, 'teams:' + id),
    saveTeamsReceipt: (desk, id, receipt) => write.run(desk, 'teams:' + id, JSON.stringify(receipt)),
    commit(desk, expected, next, changes, removed, reservation, ledger) {
      db.exec('BEGIN IMMEDIATE')
      try {
        if (manifest(desk).revision !== expected ||
            (ledger && (get(desk, 'outstandingRevision') ?? 0) !== ledger.revision - 1)) {
          db.exec('ROLLBACK')
          return false
        }
        for (const run of changes) write.run(desk, 'run:' + run.id, JSON.stringify({version: next.revision, run}))
        for (const id of removed) remove.run(desk, 'run:' + id)
        const reserved = reservation
          ? reserve.run(desk, 'teams:' + reservation.id, JSON.stringify(reservation.receipt)).changes === 1
          : false
        if (ledger) {
          write.run(desk, 'outstandingRevision', JSON.stringify(ledger.revision))
          write.run(desk, 'outstanding', JSON.stringify(ledger))
        }
        write.run(desk, 'manifest', JSON.stringify(next))
        db.exec('COMMIT')
        return {reserved}
      } catch (error) {
        db.exec('ROLLBACK')
        throw error
      }
    },
    close: () => db.close(),
  }
}
