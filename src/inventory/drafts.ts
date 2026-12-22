import { openDB } from 'idb'
export const draftDB = () =>
  openDB('inventory-import', 1, {
    upgrade(db) {
      db.createObjectStore('drafts')
    },
  })
export async function clearDraft(key: string) {
  const db = await draftDB()
  await db.delete('drafts', key)
  await db.delete('drafts', key + '-decisions')
  db.close()
}
