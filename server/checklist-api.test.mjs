import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createServer } from 'node:http'
import { mkdtemp, rmdir, unlink } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { createHash } from 'node:crypto'
import { checklistHandler } from './checklist-api.mjs'
import { openLocalDesk } from './local-checklist-store.mjs'
import { redisDesk } from './redis-checklist-store.mjs'

const packet = {
  id:'morning', kind:'regular', printedAt:'2026-12-03T15:00:00Z', parts:1, handoffNotes:[],
  rows:[{id:'regular-1',key:'azul',item:'Azul',categories:['Board Games'],categoryLabel:'Board Games',
    currentStock:8,qtySold:2,qtyToPull:2,firstSeen:1,isMiscOrSingle:false,
    section:'regular',age:0,unchecked:false,detail:'',note:'',part:1}],
  results:{}, note:'', closed:false, consumed:false, settings:{includeMiscAndSingles:false,
    showCategoryHeadings:true,printVerifyStock:true,splitReport:false,splitCount:2,
    printFontSize:10,rowDensity:'compact',ignoreText:''}, inventoryFileName:'inventory.csv',
  salesFileNames:['sales.csv'],repeatContext:null,repeatErrors:[],
}

describe('shared checklist API', () => {
  let folder, store, server, url
  beforeEach(async () => {
    folder = await mkdtemp(join(tmpdir(),'restockulator-storage-test-'))
    store = await openLocalDesk(folder)
    server = createServer(checklistHandler(() => store))
    await new Promise(resolve => server.listen(0,'127.0.0.1',resolve))
    url = 'http://127.0.0.1:' + server.address().port + '/api/checklists'
  })
  afterEach(async () => {
    if (server) await new Promise(resolve => server.close(resolve))
    store?.close()
    if (folder) { await unlink(join(folder,'checklists.sqlite')); await rmdir(folder) }
  })
  const save = (body, headers = {}) => fetch(url,{method:'PUT',headers:{'Content-Type':'application/json', ...headers},body:JSON.stringify(body)})
  const read = async (path = '') => (await fetch(url + path)).json()

  it('serves the same public desk to readers and writers without pairing or cookies', async () => {
    expect(await read()).toEqual({revision:0,entries:[]})
    expect(await (await save({revision:0,ids:[packet.id],changes:[packet]})).json()).toEqual({revision:1,entries:[{id:'morning',version:1}]})
    expect(await read('?run=morning&version=1')).toEqual(packet)
  })

  it('persists per-part bulk undo and note-only edits with the same atomic revision check as other checklist edits', async () => {
    const legacyRow = {...packet.rows[0]}
    delete legacyRow.part
    const before = {...packet,rows:[legacyRow],results:{'regular-1':{status:'',count:null,note:'Try upstairs'}}}
    expect((await save({revision:0,ids:[packet.id],changes:[before]})).status).toBe(200)
    const marked = {...before,lastBulkFound:{1:'batch-a'},results:{'regular-1':{status:'found',count:2,note:'Try upstairs',bulkFoundId:'batch-a'}}}
    expect((await save({revision:1,ids:[packet.id],changes:[marked]})).status).toBe(200)
    expect((await save({revision:1,ids:[packet.id],changes:[before]})).status).toBe(409)
    expect(await read('?run=morning&version=2')).toEqual(marked)
    for (const invalid of [{...marked,lastBulkFound:{zero:'batch-a'}}, {...marked,results:{'regular-1':{...marked.results['regular-1'],bulkFoundId:['batch-a']}}}]) {
      expect((await save({revision:2,ids:[packet.id],changes:[invalid]})).status).toBe(400)
    }
  })

  it('keeps legacy private rows separate and prevents an old tab from publishing a queued private edit', async () => {
    const token = 'ab'.repeat(32)
    const privateDesk = createHash('sha256').update(token).digest('hex')
    const privateRun = {...packet,note:'Private legacy note'}
    const manifest = {revision:1,entries:[{id:packet.id,version:1}]}
    await store.commit(privateDesk,0,manifest,[privateRun],[])
    expect(await read('?desk='+privateDesk)).toEqual({revision:0,entries:[]})
    expect((await fetch(url+'?run=morning&version=1&desk='+privateDesk)).status).toBe(409)
    const legacyHeaders = {Authorization:'Bearer '+token}
    expect((await fetch(url,{headers:legacyHeaders})).status).toBe(410)
    expect((await save({revision:0,ids:[packet.id],changes:[privateRun]},legacyHeaders)).status).toBe(410)
    expect((await save({revision:0,ids:[packet.id],changes:[packet]})).status).toBe(200)
    expect((await read('?run=morning&version=1')).note).toBe('')
    expect(store.run(privateDesk,packet.id)).toEqual({version:1,run:privateRun})
    expect(store.manifest(privateDesk)).toEqual(manifest)
  })

  it('preserves the winner of concurrent saves and loads the same data after a server restart', async () => {
    const [a,b] = await Promise.all(['First desk','Second desk'].map(note =>
      save({revision:0,ids:[packet.id],changes:[{...packet,note}]})))
    expect([a.status,b.status].sort()).toEqual([200,409])
    const winningNote = a.status === 200 ? 'First desk' : 'Second desk'
    const pm = {...packet,id:'afternoon',kind:'additional'}
    expect((await save({revision:1,ids:['afternoon','morning'],changes:[pm]})).status).toBe(200)
    store.close()
    store = await openLocalDesk(folder)
    expect(await read()).toEqual({revision:2,entries:[{id:'afternoon',version:2},{id:'morning',version:1}]})
    expect((await read('?run=morning&version=1')).note).toBe(winningNote)
    expect((await read('?run=afternoon&version=2')).kind).toBe('additional')
  })

  it('restores the preceding packet atomically with undo and rejects stale saves after clearing the queue', async () => {
    const draft = {status:'',count:1,note:'Back room'}
    const original = {...packet, results:{'regular-1':draft}}
    const sealed = {...original, closed:true, consumed:true, results:{'regular-1':{...draft,status:'partial-check',autoUnchecked:true}}}
    const later = {...packet,id:'afternoon',handoffUndo:[{id:packet.id,closed:false,priorResults:{'regular-1':draft}}]}
    const ids = [packet.id,later.id]
    expect((await save({revision:0,ids,changes:[sealed,later]})).status).toBe(200)
    expect(await read('?run=afternoon&version=1')).toEqual(later)
    const invalid = {...later,handoffUndo:[{id:packet.id,closed:false,priorResults:{'regular-1':{...draft,rawCsv:'Unexpected'}}}]}
    expect((await save({revision:1,ids,changes:[invalid]})).status).toBe(400)
    expect(await (await save({revision:1,ids:[packet.id],changes:[original]})).json()).toEqual({
      revision:2,entries:[{id:packet.id,version:2}],
    })
    expect((await fetch(url+'?run=afternoon&version=1')).status).toBe(409)
    expect(await read('?run=morning&version=2')).toEqual(original)
    expect(await (await save({revision:2,ids:[],changes:[]})).json()).toEqual({revision:3,entries:[]})
    expect((await save({revision:2,ids:[packet.id],changes:[{...original,note:'Stale note'}]})).status).toBe(409)
    expect((await fetch(url+'?run=morning&version=2')).status).toBe(409)
  })

  it('rejects raw report content, incomplete updates and oversized writes without advancing the desk', async () => {
    for (const unsafe of [{...packet, csvText:'raw data'}, {...packet,rows:[{...packet.rows[0],raw:'raw data'}]}]) {
      expect((await save({revision:0,ids:[packet.id],changes:[unsafe]})).status).toBe(400)
    }
    expect((await save({revision:0,ids:['ghost'],changes:[]})).status).toBe(400)
    expect((await save({revision:0,ids:[packet.id],changes:[{...packet,note:'x'.repeat(4*1024*1024)}]})).status).toBe(413)
    expect(await read()).toEqual({revision:0,entries:[]})
  })

  it('requires a complete hosted credential pair without a local fallback', () => {
    expect(() => redisDesk({})).toThrow(/Set UPSTASH_REDIS_REST_URL/)
    expect(() => redisDesk({RESTOCKULATOR_REDIS_REST_URL:'https://example.invalid',KV_REST_API_TOKEN:'unused'})).toThrow()
  })
})
