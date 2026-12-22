import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { defaultDirectory } from './local-checklist-store.mjs'

// Match the Redis hashes and compare-and-swap semantics, including across
// independent Vite dev/preview processes using the same private data directory.
export async function openLocalInventory(directory = defaultDirectory()) {
  const { DatabaseSync } = await import('node:sqlite')
  await mkdir(directory, { recursive: true, mode: 0o700 })
  const db = new DatabaseSync(join(directory, 'inventory.sqlite'))
  db.exec(`
    PRAGMA busy_timeout=5000;
    CREATE TABLE IF NOT EXISTS inventory (
      bucket TEXT NOT NULL, field TEXT NOT NULL, value TEXT NOT NULL, expires INTEGER NOT NULL,
      PRIMARY KEY(bucket, field)
    );
    CREATE INDEX IF NOT EXISTS inventory_expiry ON inventory(expires) WHERE expires>0;
  `)
  const read = db.prepare('SELECT value FROM inventory WHERE bucket=? AND field=? AND (expires=0 OR expires>?)')
  const write = db.prepare('INSERT OR REPLACE INTO inventory (bucket,field,value,expires) VALUES (?,?,?,?)')
  const purge = db.prepare('DELETE FROM inventory WHERE expires>0 AND expires<=?')
  const remove = db.prepare('DELETE FROM inventory WHERE bucket=?')
  const promote = db.prepare('UPDATE inventory SET bucket=?,expires=0 WHERE bucket=?')
  const all = db.prepare('SELECT value FROM inventory WHERE bucket=?')
  function transaction(operation) {
    db.exec('BEGIN IMMEDIATE')
    try {
      purge.run(Date.now())
      const result = operation()
      db.exec('COMMIT')
      return result
    } catch (error) {
      db.exec('ROLLBACK')
      throw error
    }
  }
  function get(key, field) {
    return read.get(key, field, Date.now())?.value ?? null
  }
  return {
    read: (key, fields) => fields.map((field) => get(key, field)),
    value: (key) => get(key, 'value'),
    set: (key, value, seconds) => transaction(() => write.run(key, 'value', value, Date.now() + seconds * 1000)),
    attempt: (key, failed, limit) =>
      transaction(() => {
        const count = Number(get(key, 'value'))
        if (count >= limit) return false
        if (failed) write.run(key, 'value', String(count + 1), Date.now() + 60_000)
        return true
      }),
    presence: (key, device, value) =>
      transaction(() => {
        write.run(key, device, value, Date.now() + 86_400_000)
        return all.all(key).map((entry) => entry.value)
      }),
    commit: (key, before, after, { entries = [], clear = false, source, sourceMeta, expires = 0 } = {}) =>
      transaction(() => {
        if (get(key, 'meta') !== before) return false
        if (source && get(source, 'meta') !== sourceMeta) return false
        if (clear || source) remove.run(key)
        if (source) promote.run(key, source)
        for (const [field, value] of entries) write.run(key, field, value, expires)
        write.run(key, 'meta', after, expires)
        return true
      }),
    close: () => db.close(),
  }
}
