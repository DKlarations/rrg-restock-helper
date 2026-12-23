import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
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
  let folder, store, server, url, env, webhook
  beforeEach(async () => {
    folder = await mkdtemp(join(tmpdir(),'restockulator-storage-test-'))
    store = await openLocalDesk(folder)
    env = {}
    webhook = vi.fn(async () => new Response(null, {status:202}))
    server = createServer(checklistHandler(() => store, {env,request:webhook}))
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
  const publicDesk = 'public-shared-v1'
  const finish = (revision, run) => save({revision, ids:[run.id], changes:[run], finishRunId:run.id})
  const missing = {...packet,closed:true,results:{'regular-1':{status:'miss',count:null,note:''}}}
  const issue = (run = packet) => save({revision:0,ids:[run.id],changes:[run]})

  it('reserves once at commit before submitting and retains the receipt across competing finishes, removal and restoration', async () => {
    env.RESTOCKULATOR_TEAMS_WEBHOOK_URL = 'https://workflow.example.invalid/submit'
    webhook.mockImplementation(async (_url, options) => {
      expect(store.run(publicDesk,packet.id).run.closed).toBe(true)
      expect(store.teamsReceipt(publicDesk,packet.id).status).toBe('reserved')
      expect(options.redirect).toBe('error')
      expect(JSON.parse(options.body).type).toBe('message')
      return new Response(null, {status:202})
    })
    expect((await issue()).status).toBe(200)
    const writes = await Promise.all([finish(1,missing),finish(1,missing)])
    expect(writes.map(result => result.status).sort()).toEqual([200,409])
    expect(await writes.find(result => result.status === 200).json()).toEqual({revision:2,entries:[{id:packet.id,version:2}]})
    expect(webhook).toHaveBeenCalledTimes(1)
    const receipt = store.teamsReceipt(publicDesk,packet.id)
    expect(receipt).toMatchObject({status:'accepted',httpStatus:202})
    expect((await save({revision:2,ids:[],changes:[]})).status).toBe(200)
    store.close()
    store = await openLocalDesk(folder)
    expect(store.teamsReceipt(publicDesk,packet.id)).toEqual(receipt)
    expect((await save({revision:3,ids:[packet.id],changes:[packet]})).status).toBe(200)
    expect((await finish(4,missing)).status).toBe(200)
    expect(webhook).toHaveBeenCalledTimes(1)
  })

  it('rejects incomplete, new, auto-filled, handoff and changed-paper finish requests', async () => {
    expect((await finish(0,missing)).status).toBe(400)
    expect((await issue()).status).toBe(200)
    for (const invalid of [{...packet,closed:true}, {...missing,consumed:true}, {...missing,rows:[]},
      {...missing,kind:'additional'}, {...missing,printedAt:'2026-12-05T15:00:00Z'},
      {...missing,results:{'regular-1':{status:'skip',count:null,autoUnchecked:true,note:''}}}]) {
      expect((await finish(1,invalid)).status).toBe(400)
    }
    // Legacy saves and handing off a prior run carry no explicit finish intent.
    expect((await save({revision:1,ids:[packet.id],changes:[{...missing,consumed:true}]})).status).toBe(200)
    expect((await finish(2,missing)).status).toBe(400)
    expect(webhook).not.toHaveBeenCalled()
    expect(store.teamsReceipt(publicDesk,packet.id)).toBeNull()
  })

  it.each([3,4])('uses %i distinct missed dates across a restart for one reserved Finish post', async count => {
    env.RESTOCKULATOR_TEAMS_WEBHOOK_URL = 'https://workflow.example.invalid'
    const first = {...missing,id:'first',consumed:true}
    const second = {...first,id:'second',printedAt:'2026-12-04T15:00:00Z',
      rows:[{...first.rows[0],id:'follow-1',section:'follow',age:1}],
      results:{'follow-1':missing.results['regular-1']}}
    const prior = [first,second]
    if (count === 4) prior.push({...second,id:'third',printedAt:'2026-12-05T15:00:00Z'})
    const latest = {...packet,printedAt:'2026-12-06T15:00:00Z',rows:[{...packet.rows[0],age:count-1,qtyToPull:3}]}
    const ids = [...prior,latest].map(run => run.id)
    expect((await save({revision:0,ids,changes:[...prior,latest]})).status).toBe(200)
    expect(webhook).not.toHaveBeenCalled()
    store.close()
    store = await openLocalDesk(folder)
    const request = {revision:1,ids,changes:[{...latest,closed:true,results:missing.results}],finishRunId:latest.id}
    const writes = await Promise.all([save(request),save(request)])
    expect(writes.map(response => response.status).sort()).toEqual([200,409])
    expect(webhook).toHaveBeenCalledTimes(1)
    const body = JSON.parse(webhook.mock.calls[0][1].body).attachments[0].content.body
    expect(body[1]).toMatchObject(count === 4
      ? {color:'Attention',text:'Action needed · Not found on 4 or more days'}
      : {color:'Accent',text:'Check again · Not found on 1–3 days'})
    expect(body.flatMap(block => block.inlines ?? [])).toContain(count === 4
      ? 'Azul - 3 missing · Listed stock 8' : 'Azul - 3 missing · Day 3')
    expect(store.teamsReceipt(publicDesk,latest.id).status).toBe('accepted')
  })

  it('finishes without a post or warning when there are no confirmed missing items', async () => {
    await issue()
    const found = {...missing,results:{'regular-1':{status:'found',count:2,note:''}}}
    const completed = await finish(1,found)
    expect(completed.status).toBe(200)
    expect(await completed.json()).not.toHaveProperty('teamsNotice')
    expect(webhook).not.toHaveBeenCalled()
    expect(store.teamsReceipt(publicDesk,packet.id)).toBeNull()
  })

  it('labels first and second miss days separately from the units requested in the same post', async () => {
    env.RESTOCKULATOR_TEAMS_WEBHOOK_URL = 'https://workflow.example.invalid'
    const first = {...missing,id:'first',consumed:true}
    const next = {...packet,printedAt:'2026-12-04T15:00:00Z',rows:[
      {...packet.rows[0],age:1,section:'follow',qtyToPull:1},
      {...packet.rows[0],id:'new',key:'wingspan',item:'Wingspan',qtyToPull:2},
    ]}
    const ids = [first.id,next.id]
    expect((await save({revision:0,ids,changes:[first,next]})).status).toBe(200)
    const results = {...missing.results,new:missing.results['regular-1']}
    expect((await save({revision:1,ids,changes:[{...next,closed:true,results}],finishRunId:next.id})).status).toBe(200)
    expect(webhook).toHaveBeenCalledTimes(1)
    const body = JSON.parse(webhook.mock.calls[0][1].body).attachments[0].content.body
    expect(body[1].text).toBe('Check again · Not found on 1–3 days')
    expect(body.slice(3).map(block => block.inlines[0])).toEqual(['Azul - 1 missing · Day 2','Wingspan - 2 missing · Day 1'])
  })

  it.each([
    ['not-configured', undefined, /not configured/],
    ['invalid-url', 'http://workflow.example.invalid', /URL is invalid/],
    ['too-large', 'https://workflow.example.invalid', /size limit/],
  ])('persists a saved checklist and a %s receipt without making a webhook request', async (status, url, notice) => {
    env.RESTOCKULATOR_TEAMS_WEBHOOK_URL = url
    const rows = status === 'too-large' ? [{...packet.rows[0],item:'A'.repeat(29*1024)}] : packet.rows
    await issue({...packet,rows})
    const completed = await finish(1,{...missing,rows})
    expect(completed.status).toBe(200)
    expect((await completed.json()).teamsNotice).toMatch(notice)
    expect(store.teamsReceipt(publicDesk,packet.id).status).toBe(status)
    expect((await read('?run=morning&version=2')).closed).toBe(true)
    expect(webhook).not.toHaveBeenCalled()
  })

  it.each(['timeout','HTTP error'])('preserves a completed run after %s and never retries an ambiguous delivery', async failure => {
    env.RESTOCKULATOR_TEAMS_WEBHOOK_URL = 'https://workflow.example.invalid'
    if (failure === 'timeout') webhook.mockRejectedValueOnce(new Error('timeout'))
    else webhook.mockResolvedValueOnce(new Response(null,{status:503}))
    await issue()
    const completed = await finish(1,missing)
    expect(completed.status).toBe(200)
    expect((await completed.json()).teamsNotice).toMatch(/delivery is unconfirmed/)
    expect(store.teamsReceipt(publicDesk,packet.id).status).toBe('unconfirmed')
    await save({revision:2,ids:[packet.id],changes:[packet]})
    expect((await (await finish(3,missing)).json()).teamsNotice).toMatch(/delivery is unconfirmed/)
    expect(webhook).toHaveBeenCalledTimes(1)
  })

  it('keeps the successful finish and original reservation if the post-send receipt write fails', async () => {
    env.RESTOCKULATOR_TEAMS_WEBHOOK_URL = 'https://workflow.example.invalid'
    await issue()
    vi.spyOn(store,'saveTeamsReceipt').mockImplementationOnce(() => { throw new Error('offline') })
    const completed = await finish(1,missing)
    expect(completed.status).toBe(200)
    expect((await completed.json()).teamsNotice).toMatch(/receipt could not be saved/)
    expect(store.teamsReceipt(publicDesk,packet.id).status).toBe('reserved')
    expect((await read('?run=morning&version=2')).closed).toBe(true)
    expect(webhook).toHaveBeenCalledTimes(1)
  })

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

  it('persists a bulk Confirmed out edit without notifying Teams until Finish, reporting only outstanding units', async () => {
    env.RESTOCKULATOR_TEAMS_WEBHOOK_URL = 'https://workflow.example.invalid'
    const rows = [ {...packet.rows[0],id:'zero',item:'Zero',key:'zero',section:'verify',qtyToPull:0},
      {...packet.rows[0],id:'remainder',item:'Remainder',key:'remainder',section:'verify',qtyToPull:3} ]
    const before = {...packet,rows}
    const marked = {...before,lastBulkConfirmedOut:'verify-batch',results:Object.fromEntries(rows.map(row =>
      [row.id,{status:'out',count:0,note:'',bulkConfirmedOutId:'verify-batch'}]))}
    expect((await issue(before)).status).toBe(200)
    expect((await save({revision:1,ids:[packet.id],changes:[marked]})).status).toBe(200)
    expect(await read('?run=morning&version=2')).toEqual(marked)
    expect(webhook).not.toHaveBeenCalled()
    for (const invalid of [{...marked,lastBulkConfirmedOut:[]}, {...marked,results:{zero:{...marked.results.zero,bulkConfirmedOutId:0}}}]) {
      expect((await save({revision:2,ids:[packet.id],changes:[invalid]})).status).toBe(400)
    }
    expect((await finish(2,{...marked,closed:true})).status).toBe(200)
    expect(webhook).toHaveBeenCalledTimes(1)
    const body = JSON.parse(webhook.mock.calls[0][1].body).attachments[0].content.body
    expect(body[1].text).toBe('Confirmed shortages')
    expect(body.flatMap(block => block.inlines ?? []).filter(line => typeof line === 'string')).toEqual(['Remainder - 3 missing · Confirmed out'])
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
