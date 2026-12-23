import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdtemp, rmdir, unlink } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { checklistHandler } from './checklist-api.mjs'
import { desk, loadLedger, publicView, workerContext } from './outstanding-desk.mjs'
import { openLocalDesk } from './local-checklist-store.mjs'
import { teamsAction } from './outstanding-teams.mjs'
import { redisDesk } from './redis-checklist-store.mjs'
import { legacyRestockTeamsPayload } from './restock-teams-card.mjs'
import { prepareRestockTeams } from './restock-teams-delivery.mjs'
import { commitUpdates, previewUpdates } from '../src/lib/outstanding.mjs'

const at = '2026-12-22T16:05:00.000Z'
const packet = {
  id:'day-one', kind:'regular', printedAt:at, parts:1, handoffNotes:[],
  rows:[{id:'regular-1',key:'azul',item:'Azul',categories:['Board Games'],categoryLabel:'Board Games',
    currentStock:8,qtySold:2,qtyToPull:2,firstSeen:1,isMiscOrSingle:false,
    section:'regular',age:0,unchecked:false,detail:'',note:'',part:1}],
  results:{}, note:'Internal only', closed:false, consumed:false, settings:{includeMiscAndSingles:false,
    showCategoryHeadings:true,printVerifyStock:true,splitReport:false,splitCount:2,
    printFontSize:10,rowDensity:'compact',ignoreText:''}, inventoryFileName:'inventory.csv',
  salesFileNames:['sales.csv'],repeatContext:null,repeatErrors:[],
}
const missing = {...packet,closed:true,results:{'regular-1':{status:'miss',count:null,note:'Private note'}}}
const team = {teamId:'test-team', channelId:'test-channel'}
const worker = 'W'.repeat(40)
const operator = 'O'.repeat(40)
const env = {
  RESTOCKULATOR_TEAMS_SECRET:worker, RESTOCKULATOR_TEAMS_RECOVERY_SECRET:operator,
  RESTOCKULATOR_TEAMS_TEAM_ID:team.teamId, RESTOCKULATOR_TEAMS_CHANNEL_ID:team.channelId,
  RESTOCKULATOR_TEAMS_WEBHOOK_URL:'https://example.invalid/unused',
}

describe('historical Teams report reconstruction', () => {
  const offset = minutes => new Date(Date.parse(at) + minutes * 60_000).toISOString()
  const found = {'regular-1':{status:'found',count:2,note:''}}
  async function replay(runs,receipts) {
    const store = {
      outstanding:() => null,
      history:() => runs.map(run => [{version:1,run},receipts[run.id]]),
    }
    const entries = runs.map(({id}) => ({id,version:1}))
    return (await loadLedger(store,{revision:1,entries})).state
  }

  it('keeps each original day label and escalation after a subsequent find resolves the item', async () => {
    const runs = [0,1,2,3].map(age => ({...missing,id:'run-' + age,printedAt:offset(age * 1440),
      rows:[{...packet.rows[0],age,section:age ? 'follow' : 'regular'}],
      results:age === 3 ? found : missing.results}))
    const receipts = Object.fromEntries(runs.slice(0,3).map(({id},index) =>
      [id,{status:'accepted',finishedAt:offset(index * 1440 + 15)}]))
    const state = await replay(runs,receipts)
    expect(state.deliveries).toHaveLength(3)
    for (const [index,delivery] of state.deliveries.entries()) {
      const days = new Map([['azul',index + 1]])
      expect(delivery.payload).toEqual(legacyRestockTeamsPayload(runs[index],receipts[delivery.id].finishedAt,days))
    }
    expect(state.items.map(item => item.quantity)).toEqual([0])
  })

  it.each([[-1,false],[1,true]])('uses the original claim time for an overlapping Additional finish (%i min)', async (delta,recheck) => {
    const primary = {...missing,printedAt:offset(-15)}
    const extra = {...missing,id:'extra',kind:'additional',printedAt:offset(-5),
      rows:[...packet.rows,{...packet.rows[0],id:'second',key:'root',item:'Root'}],
      results:{...found,second:missing.results['regular-1']}}
    const state = await replay([primary,extra],{
      [primary.id]:{status:'accepted',finishedAt:at,recordedAt:offset(2)},
      extra:{status:'accepted',finishedAt:offset(delta)},
    })
    const days = recheck ? new Map([['azul',1]]) : new Map()
    expect(state.deliveries[0].payload).toEqual(legacyRestockTeamsPayload(primary,at,days))
  })

  it('falls back to the print time when a legacy receipt has no finish timestamp', async () => {
    const later = {...missing,id:'next',printedAt:offset(1),results:found}
    const state = await replay([missing,later],{[missing.id]:{status:'reserved'}})
    expect(state.deliveries[0]).toMatchObject({status:'review',at,
      payload:legacyRestockTeamsPayload(missing,at,new Map([['azul',1]]))})
  })
})

describe('historical Teams links in Redis', () => {
  const receipt = {status:'accepted',finishedAt:at,httpStatus:202}
  const proof = {
    version:1,verifiedAt:'2026-12-22T17:00:00.000Z',id:missing.id,kind:'report',...team,
    parentMessageId:'',messageId:'12345',link:'https://teams.microsoft.com/l/message/test-channel/12345',
    sourceAt:'2026-12-22T16:05:05.000Z',
    source:legacyRestockTeamsPayload(missing,at,new Map([['azul',1]])).attachments[0].content,
    reviewed:true,evidence:'Verified the original output',workflowId:'original-flow',runId:'original-run',
  }
  function fixture(link = proof, saved = receipt, destination = {}) {
    const manifest = {revision:1,entries:[{id:missing.id,version:1}]}
    const fields = {
      manifest, ['run:'+missing.id]:{version:1,run:missing}, ['teams:'+missing.id]:saved,
      ['teamsLink:'+missing.id]:link,
    }
    const read = name => typeof fields[name] === 'string' ? fields[name] : JSON.stringify(fields[name] ?? null)
    const request = vi.fn(async (_,init) => {
      const [command,key,...names] = JSON.parse(init.body)
      expect(key).toBe('restockulator:checklist:v1:'+desk)
      expect(['HGET','HMGET']).toContain(command)
      return Response.json({result:command === 'HGET' ? read(names[0]) : names.map(read)})
    })
    const store = redisDesk({UPSTASH_REDIS_REST_URL:'https://example.invalid',
      UPSTASH_REDIS_REST_TOKEN:'test-only',...destination},request)
    return {manifest,fields,request,store,load:() => loadLedger(store,manifest)}
  }

  it('replays the registered original without writing or sending, retaining subsequent legacy work', async () => {
    const {manifest,fields,store,load} = fixture()
    const first = await load()
    expect(first.revision).toBe(0)
    expect(first.state.deliveries).toMatchObject([{legacy:true,status:'posted',...team,
      messageId:proof.messageId,link:proof.link,postedAt:proof.sourceAt,
      reviews:[{action:'register',at:proof.verifiedAt,evidence:proof.evidence}]}])
    expect(JSON.stringify(publicView(first.state))).not.toMatch(/payload|messageId|workflowId|runId":"original-run|Verified the original output/)
    expect(await load()).toEqual(first)
    expect(await teamsAction(workerContext(store,env),'reserve',team,{'x-restock-teams-secret':worker})).toEqual({jobs:[]})

    manifest.revision++
    manifest.entries.push({id:'later',version:2})
    fields['run:later'] = {version:2,run:{...missing,id:'later',printedAt:'2026-12-23T16:00:00.000Z',
      rows:[{...missing.rows[0],age:1,section:'follow'}],results:{'regular-1':{status:'found',count:2,note:''}}}}
    const next = await load()
    expect(next.state.deliveries).toEqual(first.state.deliveries)
    expect(next.state.items[0].quantity).toBe(0)
  })

  it('routes a newly approved find to the latest verified original, never to the earlier message', async () => {
    const {manifest,fields,load} = fixture(proof,receipt,env)
    const later = {...missing,id:'day-two',printedAt:'2026-12-23T16:05:00.000Z',
      rows:[{...missing.rows[0],age:1,section:'follow'}]}
    manifest.entries.push({id:later.id,version:1})
    fields['run:'+later.id] = {version:1,run:later}
    fields['teams:'+later.id] = {...receipt,finishedAt:later.printedAt}
    fields['teamsLink:'+later.id] = {...proof,id:later.id,messageId:'23456',runId:'second-run',
      link:'https://teams.microsoft.com/l/message/test-channel/23456',sourceAt:later.printedAt,
      verifiedAt:'2026-12-23T17:00:00.000Z',source:legacyRestockTeamsPayload(
        later,later.printedAt,new Map([['azul',2]])).attachments[0].content}
    const {state} = await load()
    expect(state.deliveries.map(d => d.messageId)).toEqual(['12345','23456'])
    const {id,version} = state.items[0]
    const changes = [{id,version,found:1}]
    const now = '2026-12-24T16:00:00.000Z'
    const previews = previewUpdates(state,changes,now)
    expect(previews).toMatchObject([{reportId:later.id,standalone:false}])
    commitUpdates(state,{id:'resolved',at:now,changes,previews})
    const context = {env,read:() => state.deliveries,update:apply => apply(state.deliveries)}
    const result = await teamsAction(context,'reserve',team,{'x-restock-teams-secret':worker})
    expect(result.jobs).toMatchObject([{kind:'reply',parentMessageId:'23456'}])
  })

  it.each([
    ['missing',null],['invalid JSON','{'],['unknown version',{...proof,version:2}],
    ['wrong run',{...proof,id:'other'}],['wrong card',{...proof,source:{...proof.source,version:'1.3'}}],
    ['late post',{...proof,sourceAt:'2026-12-22T16:21:00Z'}],['missing verification',{...proof,verifiedAt:null}],
    ['unreviewed',{...proof,reviewed:false}],['no evidence',{...proof,evidence:''}],
    ['missing flow',{...proof,workflowId:''}],['missing run',{...proof,runId:''}],
    ['reply',{...proof,parentMessageId:'99'}],['mismatched message',{...proof,messageId:'67890'}],
    ['wrong channel',{...proof,channelId:'other'}],['wrong team',{...proof,link:proof.link+'?groupId=wrong'}],
    ['wrong parent',{...proof,link:proof.link+'?parentMessageId=12'}],['unsafe URL',{...proof,link:'javascript:alert(1)'}],
    ['wrong configured team',proof,receipt,{RESTOCKULATOR_TEAMS_TEAM_ID:'another-team'}],
    ['unconfirmed send',proof,{...receipt,status:'unconfirmed'}],['no finish time',proof,{status:'accepted'}],
  ])('keeps the original under review for %s', async (_,link,saved,destination) => {
    const {state} = await fixture(link,saved,destination).load()
    expect(state.deliveries).toMatchObject([{status:'review',legacy:true}])
    expect(state.deliveries[0]).not.toHaveProperty('link')
    expect(state.deliveries[0]).not.toHaveProperty('messageId')
    expect(state.items[0].quantity).toBe(2)
  })

  it('rejects both claims for a duplicate message, even across history batches', async () => {
    const {manifest,fields,load} = fixture()
    for (let i = 1; i <= 6; i++) {
      const id = 'next-'+i
      fields['run:'+id] = {version:1,run:{...(i === 6 ? missing : packet),id}}
      manifest.entries.push({id,version:1})
    }
    fields['teams:next-6'] = receipt
    fields['teamsLink:next-6'] = {...proof,id:'next-6',runId:'duplicate'}
    const {state} = await load()
    expect(state.deliveries.map(d=>d.status)).toEqual(['review','review'])
  })

  it('never revives a cleared packet or modifies an existing ledger', async () => {
    const {fields,manifest,load,request} = fixture()
    manifest.entries = []
    expect((await load()).state.deliveries).toEqual([])
    fields.outstanding = {revision:5,state:{deliveries:[{id:missing.id,status:'review'}]}}
    request.mockClear()
    expect(await load()).toEqual(fields.outstanding)
    expect(request).toHaveBeenCalledTimes(1)
  })
})

describe('private Teams actions and shared SQLite storage', () => {
  let server, folder, store, endpoint, webhook
  beforeEach(async () => {
    folder = await mkdtemp(join(tmpdir(),'restock-teams-worker-'))
    store = await openLocalDesk(folder)
    webhook = vi.fn()
    server = createServer(checklistHandler(() => store,{env,request:webhook}))
    await new Promise(resolve => server.listen(0,'127.0.0.1',resolve))
    endpoint = 'http://127.0.0.1:' + server.address().port + '/api/checklists'
  })
  afterEach(async () => {
    if (server) await new Promise(resolve => server.close(resolve))
    store?.close()
    if (folder) { await unlink(join(folder,'checklists.sqlite')); await rmdir(folder) }
  })
  const act = (action,body = {},key = worker) => fetch(endpoint + '?teams=' + action,{
    method:'POST', headers:{'Content-Type':'application/json','x-restock-teams-secret':key},
    body:JSON.stringify({...team,...body}),
  })
  async function actionResult(action,body,key) {
    const response = await act(action,body,key)
    const result = await response.json()
    expect(response.status,JSON.stringify(result)).toBe(200)
    return result
  }
  const headers = {'Content-Type':'application/json','x-restock-outstanding':'1'}
  const read = async () => (await fetch(endpoint,{headers})).json()
  async function save(revision,changes = [],fields = {}) {
    const response = await fetch(endpoint,{headers,method:'PUT',
      body:JSON.stringify({revision,ids:[packet.id],changes,...fields})})
    const result = await response.json()
    expect(response.status,JSON.stringify(result)).toBe(200)
    return result
  }

  it('saves the miss and find once, holds a lost callback across Clear and restart, then confirms only its receipt', async () => {
    await save(0,[packet])
    const initial = await save(1,[missing],{finishRunId:packet.id})
    expect(initial.outstanding.deliveries[0]).toMatchObject({status:'pending',kind:'report'})
    expect((await act('reserve',{},'not-authorized')).status).toBe(404)
    const {jobs:[job]} = await actionResult('reserve')
    const concurrent = await Promise.all([act('begin',job),act('begin',job)])
    expect(concurrent.map(response => response.status).sort()).toEqual([200,409])
    const permit = await concurrent.find(response => response.ok).json()
    expect(JSON.stringify(permit.card)).toContain('Azul - 2 missing')
    expect(JSON.stringify(permit.card)).not.toContain('Private note')
    const receipt = {...job,messageId:'123'}
    await actionResult('complete',receipt)
    await actionResult('complete',receipt)
    const {revision,outstanding} = await read()
    expect(revision).toBe(2)
    expect(outstanding.deliveries[0]).toMatchObject({status:'posted'})
    const {id,version} = outstanding.items[0]
    const changes = [{id,version,found:2,note:'Behind display'}]
    const previews = previewUpdates(outstanding,changes,at)
    const updated = await save(revision,[],{submission:{id:'submit-1',at,changes,previews}})
    expect(updated.outstanding.items[0].quantity).toBe(0)
    const replay = await save(revision,[],{submission:{id:'submit-1',at,changes,previews}})
    expect(replay.replayed).toBe(true)
    expect(replay.revision).toBe(updated.revision)
    expect(replay.outstanding).toEqual(updated.outstanding)
    const invalid = await fetch(endpoint,{headers,method:'PUT',body:JSON.stringify({
      revision,ids:[packet.id],changes:[],submission:{id:'submit-1',at,changes:[],previews:[]},
    })})
    expect(invalid.status).toBe(409)
    const {jobs:[reply]} = await actionResult('reserve')
    const allowed = await actionResult('begin',reply)
    expect(allowed).toMatchObject({kind:'reply',parentMessageId:'123'})
    expect(allowed.html).toContain('Behind display')
    expect(allowed.html).not.toContain('Private note')
    vi.spyOn(store,'commit').mockImplementationOnce(() => { throw new Error('unavailable') })
    expect((await act('complete',{...reply,messageId:'456'})).status).toBe(503)
    await save(updated.revision,[],{ids:[]})
    store.close()
    store = await openLocalDesk(folder)
    expect(await actionResult('reserve')).toEqual({jobs:[]})
    expect((await act('begin',reply)).status).toBe(409)
    const held = await read()
    expect(held.outstanding.deliveries[1].status).toBe('review')
    expect(held.outstanding.items[0].quantity).toBe(0)
    expect(JSON.stringify(held)).not.toMatch(/attemptToken|messageId|payload|fingerprint/)
    await actionResult('complete',{...reply,messageId:'456'})
    expect((await act('complete',{...reply,messageId:'789'})).status).toBe(409)
    expect((await read()).outstanding.deliveries[1].status).toBe('posted')
    expect(await actionResult('reserve')).toEqual({jobs:[]})
    expect(webhook).not.toHaveBeenCalled()
  })

  it('preserves a handoff miss through Undo and processes both an existing and a newly marked miss once', async () => {
    const extra = {...packet.rows[0],id:'extra',key:'root',item:'Root'}
    const original = {...packet,rows:[packet.rows[0],extra],results:missing.results}
    const closed = {...original,closed:true,consumed:true,results:{...missing.results,
      extra:{status:'skip',count:null,note:'',autoUnchecked:true}}}
    const next = {...packet,id:'next'}
    await save(0,[original])
    const handoff = await save(1,[closed,next],{ids:[packet.id,next.id]})
    expect(handoff.outstanding.items.map(item=>item.quantity)).toEqual([2])
    expect(handoff.outstanding.deliveries).toEqual([])
    const restored = await save(2,[original])
    expect(restored.outstanding.processed).not.toContain(packet.id)
    const result = await save(3,[{...original,closed:true,results:{...missing.results,extra:missing.results['regular-1']}}],
      {finishRunId:packet.id})
    expect(result.outstanding.items.map(item=>item.quantity)).toEqual([2,2])
    expect(result.outstanding.items[0].days).toHaveLength(1)
    expect(result.outstanding.deliveries).toHaveLength(1)
    expect(store.outstanding(desk).state.deliveries[0]).toMatchObject(team)
    const {jobs:[job]} = await actionResult('reserve')
    const {card} = await actionResult('begin',job)
    expect(JSON.stringify(card)).toContain('Azul - 2 missing')
    expect(JSON.stringify(card)).toContain('Root - 2 missing')
  })

  it.each([1,3])('registers an exact pre-feature day %i card without sending anything', async count => {
    const runs = Array.from({length:count}, (_,index) => {
      const last = index === count - 1
      const printedAt = new Date(Date.parse(at) - (count - 1 - index) * 86_400_000).toISOString()
      return {...missing,id:last ? packet.id : 'previous-' + index,printedAt,consumed:!last,
        rows:[{...packet.rows[0],age:index,section:index ? 'follow' : 'regular'}]}
    })
    // Keep the old connector output independent of today's renderer. A changed
    // section label alone is enough to invalidate matching an existing post.
    const source = {type:'AdaptiveCard',version:'1.2',body:[
      {type:'TextBlock',text:'Inventory Not Found - 12/22/2026',weight:'Bolder',size:'Medium',wrap:true},
      ...(count === 3 ? [
        {type:'TextBlock',text:'Action needed · Not found on 3 or more days',color:'Attention',weight:'Bolder',wrap:true},
        {type:'TextBlock',text:'Check the sales floor and backstock. If no copies remain and Grindless shows a positive count, set it to 0.',wrap:true},
      ] : [{type:'TextBlock',text:'Check again · Not found on 1–2 days',color:'Accent',separator:false,weight:'Bolder',wrap:true}]),
      {type:'RichTextBlock',inlines:[{type:'TextRun',text:'Board Games',weight:'Bolder'}]},
      {type:'RichTextBlock',spacing:'none',inlines:[count === 3 ? 'Azul - 2 missing · Listed stock 8' : 'Azul - 2 missing · Day 1']},
    ]}
    const manifest = {revision:1,entries:runs.map(run => ({id:run.id,version:1}))}
    store.commit(desk,0,manifest,runs,[],{id:packet.id,receipt:{finishedAt:at,status:'accepted',httpStatus:202}})
    expect((await read()).outstanding.deliveries[0].status).toBe('review')
    expect(await actionResult('reserve')).toEqual({jobs:[]})
    expect(store.outstanding(desk)).toBeNull()
    const verified = {id:packet.id,kind:'report',parentMessageId:'',sourceAt:at,source,
      reviewed:true,evidence:'Verified original output',messageId:'12345',
      link:'https://teams.microsoft.com/l/message/test-channel/12345'}
    expect((await act('register',verified)).status).toBe(404)
    const current = prepareRestockTeams(runs.at(-1),new Date(at),undefined,new Map([['azul',count]]))
    expect((await act('register',{...verified,source:current.payload.attachments[0].content},operator)).status).toBe(409)
    await actionResult('register',verified,operator)
    const {outstanding} = await read()
    expect(outstanding.deliveries[0]).toMatchObject({status:'posted',link:verified.link})
    expect(JSON.stringify(outstanding)).not.toContain(verified.evidence)
    expect(outstanding.items[0].quantity).toBe(2)
    expect(await actionResult('reserve')).toEqual({jobs:[]})
    expect(webhook).not.toHaveBeenCalled()
  })
})
