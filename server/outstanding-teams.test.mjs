import { describe, expect, it, vi } from 'vitest'
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate'
import { buildWorker, buildWorkerZip } from '../scripts/build-outstanding-teams-worker.mjs'
import { teamsAction, teamsEnabled } from './outstanding-teams.mjs'

const at = '2026-12-22T10:00:00.000Z'
const worker = 'a'.repeat(40)
const operator = 'b'.repeat(40)
const team = {teamId:'team', channelId:'19:channel@thread.tacv2'}
const card = {type:'AdaptiveCard', body:[{type:'TextBlock',text:'Wingspan - 3 missing'}]}
const payload = {type:'message',attachments:[{contentType:'application/vnd.microsoft.card.adaptive',content:card}]}
const report = {id:'a',at,kind:'report',status:'pending',payload}
const posted = {...report,...team,status:'posted',messageId:'101'}
const reply = {id:'b',at,kind:'reply',reportId:'a',status:'pending',text:'A & B\n<at>staff</at>',eventIds:['find-1']}
const standalone = {id:'c',at,kind:'standalone',status:'pending',text:'Follow-up'}
const reviewed = {reviewed:true, evidence:'Verified original workflow and channel.'}

function desk(...rows) {
  const data = structuredClone(rows)
  let now = Date.parse(at)
  const context = {
    env:{RESTOCKULATOR_TEAMS_SECRET:worker,RESTOCKULATOR_TEAMS_RECOVERY_SECRET:operator,
      RESTOCKULATOR_TEAMS_TEAM_ID:team.teamId, RESTOCKULATOR_TEAMS_CHANNEL_ID:team.channelId},
    read:async () => structuredClone(data),
    update:vi.fn(async mutate => {
      const snapshot = structuredClone(data)
      const result = mutate(snapshot)
      data.splice(0, data.length, ...snapshot)
      return result
    }),
    now:() => now,
  }
  const call = (action,body = {},key = worker) => teamsAction(context,action,{...team,...body},{'x-restock-teams-secret':key})
  return {context, data, call, tick:minutes => { now += minutes * 60_000 },
    review:(action,body) => call(action,body,operator), reserve:async () => (await call('reserve')).jobs}
}

describe('Outstanding Items worker', () => {
  it('requires an explicit destination and separate operator credential', async () => {
    const {context,call,review} = desk(report)
    expect(teamsEnabled({})).toBe(false)
    expect(teamsEnabled(context.env)).toBe(true)
    await expect(call('reserve',{},'bad')).rejects.toMatchObject({status:404})
    await expect(call('reserve',{teamId:'wrong'})).rejects.toMatchObject({status:409})
    await expect(review('reserve')).rejects.toMatchObject({status:404})
    for (const action of ['inspect','register','unrecoverable','retry','list']) {
      await expect(call(action)).rejects.toMatchObject({status:404})
    }
    context.env.RESTOCKULATOR_TEAMS_RECOVERY_SECRET = worker
    await expect(call('list')).rejects.toMatchObject({status:404})
    expect(context.update).not.toHaveBeenCalled()
  })

  it('registers the actual original ID and later permits one reply to that parent only', async () => {
    const {data,context,call,reserve} = desk(report,reply)
    const reservations = (await Promise.all([reserve(),reserve()])).flat()
    expect(reservations).toHaveLength(1)
    const [root] = reservations
    expect(root).toMatchObject({id:'a',kind:'report',parentMessageId:''})
    const permission = await call('begin',root)
    expect(permission).toMatchObject({shouldSend:true,...root,...team,card})
    expect(data[0].status).toBe('review')
    await expect(call('begin',root)).rejects.toMatchObject({status:409})
    const receipt = {...root,messageId:'101',link:'https://teams.microsoft.com/l/message/19%3Achannel%40thread.tacv2/101'}
    await expect(call('complete',{...receipt,attemptToken:'wrong'})).rejects.toMatchObject({status:409})
    expect(await call('complete',receipt)).toEqual({id:'a',registered:true,messageId:'101'})
    await call('complete',receipt)
    expect(data[0]).toMatchObject({status:'posted',link:receipt.link})
    await expect(call('complete',{...receipt,messageId:'102'})).rejects.toMatchObject({status:409})
    const [follow] = await reserve()
    expect(follow).toMatchObject({id:'b',kind:'reply',parentMessageId:'101'})
    await expect(call('begin',{...follow,parentMessageId:'other'})).rejects.toMatchObject({status:409})
    expect(await call('begin',follow)).toMatchObject({shouldSend:true,...follow,html:'A &amp; B<br>&lt;at&gt;staff&lt;/at&gt;'})
    await expect(call('complete',{...follow,messageId:'101'})).rejects.toMatchObject({status:400})
    await expect(call('complete',{...follow,parentMessageId:'102',messageId:'103'})).rejects.toMatchObject({status:409})
    await call('complete',{...follow,messageId:'103',link:'javascript:alert(1)'})
    expect(data[1].status).toBe('posted')
    expect(data[1].link).toBeUndefined()
    context.update.mockClear()
    expect(await reserve()).toEqual([])
    expect(context.update).not.toHaveBeenCalled()
  })

  it('keeps a waiting reply safe and independently delivers an approved standalone message', async () => {
    const {data,call,reserve,tick} = desk(report,reply,standalone)
    const [first,second] = await reserve()
    await call('begin',first)
    expect(await call('begin',second)).toMatchObject({kind:'standalone',html:'Follow-up',parentMessageId:''})
    await call('complete',{...second,messageId:'900'})
    tick(15)
    expect(await reserve()).toEqual([])
    expect(data.map(row => row.status)).toEqual(['review','pending','posted'])
    // A late registration is safe and does not cause another original post.
    await call('complete',{...first,messageId:'101'})
    expect(await reserve()).toEqual([expect.objectContaining({id:'b',parentMessageId:'101'})])
  })

  it('expires unused pre-send permits with bounded retries and never resends on an uncertain result', async () => {
    const {data,call,reserve,tick} = desk(standalone)
    for (const delay of [5,10,20]) {
      const [job] = await reserve()
      expect(job).toBeDefined()
      tick(delay - 1)
      expect(await reserve()).toEqual([])
      tick(1)
      await expect(call('begin',job)).rejects.toMatchObject({status:409})
    }
    expect(await reserve()).toEqual([])
    expect(data[0]).toMatchObject({status:'failed',attempts:3})
    tick(100)
    expect(await reserve()).toEqual([])
  })

  it('allows operator retry after proof, preserves the attempt and rejects stale retries', async () => {
    const {data,call,reserve,review,tick} = desk(standalone)
    const [job] = await reserve()
    await call('begin',job)
    tick(100)
    expect(await reserve()).toEqual([])
    const {version} = await review('inspect',{id:job.id})
    const release = {id:job.id,...reviewed,version,confirmedNotSent:true}
    await expect(review('retry',{...release,confirmedNotSent:false})).rejects.toMatchObject({status:409})
    await review('retry',release)
    expect(data[0].reviews[0]).toMatchObject({action:'retry',sendingAt:at,evidence:reviewed.evidence})
    const [fresh] = await reserve()
    expect(fresh.attemptToken).not.toEqual(job.attemptToken)
    await expect(call('begin',job)).rejects.toMatchObject({status:409})
    await call('begin',fresh)
    await expect(review('retry',release)).rejects.toMatchObject({status:409})
    await call('complete',{...fresh,messageId:'101'})
  })

  it('rejects corrected text, cancelled messages and altered parents after reservation', async () => {
    for (const change of [
      rows => { rows[1].text = 'Other text' }, rows => { rows[1].cancelled = true },
      rows => { rows[0].messageId = '999' }, rows => { rows[1].eventIds = ['new'] },
    ]) {
      const {call,data,reserve} = desk(posted,reply)
      const [job] = await reserve()
      change(data)
      await expect(call('begin',job)).rejects.toMatchObject({status:409})
      expect(data[1].sendingAt).toBeUndefined()
    }
  })

  it('holds missing or mismatched parents and records complete-size failures without truncating', async () => {
    const {data,reserve} = desk({...posted,teamId:'wrong'},reply,{...standalone,text:'&'.repeat(8000)},
      {...reply,id:'orphan',reportId:'z'}, {...standalone,id:'old',cancelled:true}, {...report,id:'bad',payload:null},
      {...report,id:'old-channel',channelId:'other-channel'})
    expect(await reserve()).toEqual([])
    expect(data.map(row => row.status)).toEqual(['posted','failed','failed','failed','pending','failed','review'])
    expect(data[2].error).toContain('28 KB')
    expect(data[2].text).toHaveLength(8000)
  })

  it('requires historical workflow evidence before registration or marking a missing parent', async () => {
    const oldReport = {...report,legacy:true,status:'review'}
    const {data,reserve,review} = desk(oldReport,reply,{...oldReport,id:'legacy-b'})
    expect(await reserve()).toEqual([])
    const body = {...reviewed,id:'a',kind:'report',source:card,sourceAt:at,parentMessageId:'',messageId:'101'}
    await expect(review('register',{...body,source:{}})).rejects.toMatchObject({status:409})
    await expect(review('register',{...body,sourceAt:'2026-12-23T10:00:00Z'})).rejects.toMatchObject({status:409})
    await expect(review('register',{...body,reviewed:false})).rejects.toMatchObject({status:400})
    await review('register',body)
    await review('register',body)
    expect(data[0].reviews).toHaveLength(1)
    await expect(review('register',{...body,id:'legacy-b'})).rejects.toMatchObject({status:409})
    const {version} = await review('inspect',{id:'legacy-b'})
    await review('unrecoverable',{id:'legacy-b',version,...reviewed})
    expect(data[2].unrecoverable).toBe(true)
    expect(await reserve()).toEqual([expect.objectContaining({id:'b',parentMessageId:'101'})])
    expect((await review('list',{offset:1})).deliveries).toHaveLength(2)
  })

  it('requires separate approval before redirecting an unsent reply to a genuinely unrecoverable report', async () => {
    const {review,reserve,call} = desk({...report,legacy:true,status:'review'},reply)
    expect(await reserve()).toEqual([])
    const original = await review('inspect',{id:'a'})
    expect((await review('inspect',{id:'b'})).standalonePreview).toBeUndefined()
    await review('unrecoverable',{id:'a',version:original.version,...reviewed})
    const {version,standalonePreview} = await review('inspect',{id:'b'})
    expect(standalonePreview).toContain('Originally reported Dec 22, 2026.')
    expect(await reserve()).toEqual([])
    await expect(review('standalone',{id:'b',version,...reviewed,approvedStandalone:reply.text})).rejects.toMatchObject({status:409})
    await review('standalone',{id:'b',version,...reviewed,approvedStandalone:standalonePreview})
    const [message] = await reserve()
    expect((await call('begin',message)).html).toContain('Originally reported Dec 22, 2026.')
    expect(message).toMatchObject({id:'b',kind:'standalone',parentMessageId:''})
  })
})

describe('Power Automate template', () => {
  it('starts disabled, checks the canonical permit and retries the receipt alone', () => {
    const flow = buildWorker('https://restock.example.invalid').properties.definition
    expect(flow.actions.Configure.inputs.enabled).toBe(false)
    expect(flow.triggers.Recurrence.runtimeConfiguration.concurrency.runs).toBe(1)
    const {Reserve, For_each_job:loop} = flow.actions.Worker_enabled.actions
    expect(Reserve.inputs.retryPolicy.type).toBe('none')
    expect(loop.actions.Begin.inputs.retryPolicy.type).toBe('none')
    expect(loop.runtimeConfiguration.concurrency.repetitions).toBe(1)
    const gate = loop.actions.Verify_permit
    for (const field of ['teamId','channelId','attemptToken','id','kind','parentMessageId','shouldSend']) {
      expect(gate.expression.equals[0]).toContain("body('Begin')?['" + field + "']")
    }
    const {cases} = gate.actions.Send_approved_message
    for (const branch of Object.values(cases)) {
      const send = branch.actions['Send_' + branch.case]
      expect(send.inputs.retryPolicy.type).toBe('none')
      expect(branch.actions['Complete_' + branch.case].inputs.retryPolicy).toMatchObject({type:'fixed',count:2})
      expect(Object.keys(branch.actions['Receipt_' + branch.case].inputs)).not.toContain('attemptToken')
    }
    expect(cases.Reply.actions.Send_reply.inputs.parameters['body/parentMessageId']).toBe("@body('Begin')?['parentMessageId']")
    expect(() => buildWorker('http://bad.invalid')).toThrow()
  })

  it('packages a new worker with only the existing Teams connection bindings', () => {
    const file = value => strToU8(JSON.stringify(value))
    const source = buildWorker('https://source.example.invalid')
    source.properties.definition.actions.Copy_me = {inputs:'discard this action'}
    const zip = zipSync({
      'manifest.json':file({details:{},resources:{old:{type:'Microsoft.Flow/flows',dependsOn:['api','connection']},api:{},connection:{}}}),
      'Microsoft.Flow/flows/manifest.json':file({flowAssets:{assetPaths:['old']}}),
      'Microsoft.Flow/flows/old/definition.json':file(source),
      'Microsoft.Flow/flows/old/apisMap.json':file({shared_teams:'api'}),
      'Microsoft.Flow/flows/old/connectionsMap.json':file({shared_teams:'connection'}),
    })
    const result = unzipSync(buildWorkerZip('https://restock.example.invalid',zip))
    const read = path => JSON.parse(strFromU8(result[path]))
    const asset = read('Microsoft.Flow/flows/manifest.json').flowAssets.assetPaths[0]
    expect(asset).not.toBe('old')
    expect(read('manifest.json').resources[asset].suggestedCreationType).toBe('New')
    const wrapper = read('Microsoft.Flow/flows/' + asset + '/definition.json')
    expect(wrapper.properties.connectionReferences).toEqual(source.properties.connectionReferences)
    expect(wrapper.properties.definition.actions.Copy_me).toBeUndefined()
    expect(JSON.stringify(wrapper)).not.toContain('source.example.invalid')
    expect(JSON.stringify(wrapper)).toContain('https://restock.example.invalid/api/checklists?teams=reserve')
  })
})
