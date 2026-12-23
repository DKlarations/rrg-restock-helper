import { openDB, type IDBPObjectStore } from 'idb'
import { prepareDraft, type Draft } from './catalogReview'
export const draftDB = () =>
  openDB('inventory-import', 1, {
    upgrade(db) {
      db.createObjectStore('drafts')
    },
  })
type DraftStore = IDBPObjectStore<unknown, ['drafts'], 'drafts', 'readwrite'>

async function editDraft<T>(edit: (store: DraftStore) => Promise<T>) {
  const db = await draftDB()
  try {
    const tx = db.transaction('drafts', 'readwrite')
    const result = await edit(tx.store)
    await tx.done
    return result
  } finally {
    db.close()
  }
}

export function loadDraft(key: string) {
  return editDraft(async (store): Promise<Draft | undefined> => {
    const files = await store.get(key)
    if (!files) return
    const decisions = await store.get(key + '-decisions')
    const draft: Draft = { ...files, ...decisions }
    if (draft.data.matchSummary) return draft
    // Migrate both halves together so a reload cannot reuse old decisions
    // against a different set of candidates.
    const { data, sources, ...updated } = prepareDraft(draft)
    await store.put({ data, sources }, key)
    await store.put(updated, key + '-decisions')
    return { data, sources, ...updated }
  })
}

export function saveDraft(key: string, draft: Draft, initial = false) {
  return editDraft(async (store) => {
    const { data, sources, ...decisions } = draft
    if (initial) await store.put({ data, sources }, key)
    await store.put(decisions, key + '-decisions')
  })
}

export function clearDraft(key: string) {
  return editDraft(async (store) => {
    await store.delete(key)
    await store.delete(key + '-decisions')
  })
}
