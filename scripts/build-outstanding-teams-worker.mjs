import { randomUUID } from 'node:crypto'
import { readFile, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate'

const title = 'Restockulator - Inventory reports and follow-ups'
const teamsApi = '/providers/Microsoft.PowerApps/apis/shared_teams'
const secure = (...properties) => ({secureData:{properties}})
const after = name => ({[name]:['Succeeded']})
const config = key => "@outputs('Configure')?['" + key + "']"
const granted = key => "@body('Begin')?['" + key + "']"
const reserved = key => "@items('For_each_job')?['" + key + "']"
const match = (key, comparison) => 'equals(' + granted(key).slice(1) + ', ' + comparison(key).slice(1) + ')'
const destination = {teamId:config('teamId'), channelId:config('channelId')}
const attempt = {...destination, id:reserved('id'), kind:reserved('kind'), attemptToken:reserved('attemptToken'),
  parentMessageId:reserved('parentMessageId')}

function originOf(input) {
  const url = URL.parse(input)
  if (!url || url.protocol !== 'https:' || url.username || url.password || url.pathname !== '/' || url.search || url.hash) {
    throw new Error('Provide the HTTPS origin of the Restockulator app.')
  }
  return url.origin
}

function http(origin, action, body, runAfter = {}) {
  return {
    type:'Http', runAfter,
    inputs:{
      method:'POST', uri:origin + '/api/checklists?teams=' + action,
      headers:{'Content-Type':'application/json', 'x-restock-teams-secret':config('secret')},
      body, retryPolicy:action === 'complete' ? {type:'fixed',count:2,interval:'PT5S'} : {type:'none'},
    },
    runtimeConfiguration:secure('inputs','outputs'),
    operationOptions:'DisableAsyncPattern', limit:{timeout:'PT30S'},
  }
}

function sendCase(origin, connectionName, kind, operationId) {
  const send = 'Send_' + kind
  const capture = 'Receipt_' + kind
  return {
    case:kind,
    actions:{
      [send]:{
        type:'OpenApiConnection', runAfter:{},
        inputs:{
          host:{apiId:teamsApi, connectionName, operationId},
          authentication:"@parameters('$authentication')", retryPolicy:{type:'none'},
          parameters:{
            poster:'Flow bot', location:'Channel',
            'body/recipient/groupId':granted('teamId'), 'body/recipient/channelId':granted('channelId'),
            ...(kind === 'reply' ? {'body/parentMessageId':granted('parentMessageId')} : {}),
            'body/messageBody':granted(kind === 'report' ? 'card' : 'html'),
          },
        },
        runtimeConfiguration:secure('inputs','outputs'),
      },
      // Keep the identifiers visible for operator recovery even if all HTTP
      // callbacks fail. Never log the credential, attempt token or message body.
      [capture]:{
        type:'Compose', runAfter:after(send),
        inputs:{id:granted('id'), kind, parentMessageId:granted('parentMessageId'),
          messageId:"@body('" + send + "')?['id']",link:"@body('" + send + "')?['messageLink']"},
      },
      ['Complete_' + kind]:http(origin, 'complete', {...attempt,
        messageId:"@outputs('" + capture + "')?['messageId']",link:"@outputs('" + capture + "')?['link']"}, after(capture)),
    },
  }
}

// Produces a disabled definition for inspection or a newly imported, single
// Teams connection. Never copy old triggers, posting actions or credentials.
export function buildWorker(input, connectionReferences = {
  shared_teams:{connectionName:'CONFIGURE_EXISTING_TEAMS_CONNECTION', source:'Embedded', id:teamsApi, apiName:'teams', tier:'NotSpecified'},
}) {
  const origin = originOf(input)
  const [key] = Object.keys(connectionReferences)
  if (Object.keys(connectionReferences).length !== 1 || connectionReferences[key]?.id !== teamsApi) {
    throw new Error('Expected one Teams connection.')
  }
  const name = randomUUID()
  const ready = [
    "equals(body('Begin')?['shouldSend'], true)", "not(empty(body('Begin')?['attemptToken']))",
    ...['id','kind','attemptToken','parentMessageId'].map(field => match(field,reserved)),
    ...['teamId','channelId'].map(field => match(field,config)),
    "if(equals(body('Begin')?['kind'], 'reply'), not(empty(body('Begin')?['parentMessageId'])), empty(body('Begin')?['parentMessageId']))",
  ]
  const loop = {
    type:'Foreach', foreach:"@body('Reserve')?['jobs']", runAfter:after('Reserve'),
    runtimeConfiguration:{concurrency:{repetitions:1}},
    actions:{
      Begin:http(origin,'begin',attempt),
      Verify_permit:{
        type:'If', expression:{equals:['@and(' + ready.join(', ') + ')',true]},
        runAfter:after('Begin'), else:{actions:{}},
        actions:{
          Send_approved_message:{
            type:'Switch', expression:granted('kind'), runAfter:{}, default:{actions:{}},
            cases:{
              Report:sendCase(origin,key,'report','PostCardToConversation'),
              Reply:sendCase(origin,key,'reply','ReplyWithMessageToConversation'),
              Standalone:sendCase(origin,key,'standalone','PostMessageToConversation'),
            },
          },
        },
      },
    },
  }
  const definition = {
    $schema:'https://schema.management.azure.com/providers/Microsoft.Logic/schemas/2016-06-01/workflowdefinition.json#',
    contentVersion:'1.0.0.0',
    parameters:{$authentication:{defaultValue:{},type:'SecureObject'},$connections:{defaultValue:{},type:'Object'}},
    triggers:{Recurrence:{type:'Recurrence',recurrence:{frequency:'Minute',interval:5},runtimeConfiguration:{concurrency:{runs:1}}}},
    actions:{
      Configure:{
        type:'Compose', inputs:{enabled:false, secret:'REPLACE_SECRET', teamId:'REPLACE_TEAM_ID', channelId:'REPLACE_CHANNEL_ID'},
        runtimeConfiguration:secure('inputs'), runAfter:{},
      },
      Configured:{
        type:'Compose', runtimeConfiguration:secure('inputs'), runAfter:after('Configure'),
        inputs:"@and(equals(outputs('Configure')?['enabled'], true), greaterOrEquals(length(outputs('Configure')?['secret']), 32), not(startsWith(outputs('Configure')?['secret'], 'REPLACE_')), not(startsWith(outputs('Configure')?['teamId'], 'REPLACE_')), not(startsWith(outputs('Configure')?['channelId'], 'REPLACE_')))",
      },
      Worker_enabled:{
        type:'If', expression:{equals:["@outputs('Configured')", true]}, runAfter:after('Configured'),
        actions:{Reserve:http(origin, 'reserve', destination), For_each_job:loop}, else:{actions:{}},
      },
    },
    outputs:{},
  }
  return {name, id:'/providers/Microsoft.Flow/flows/' + name, type:'Microsoft.Flow/flows',
    properties:{apiId:'/providers/Microsoft.PowerApps/apis/shared_logicflows', displayName:title, definition, connectionReferences,
      flowFailureAlertSubscribed:false, isManaged:false}}
}

// Preserve the tenant's connection bindings and required import dependencies.
// A new flow asset and wrapper avoid an accidental in-place webhook upgrade.
export function buildWorkerZip(input, exported) {
  const files = unzipSync(exported)
  const parse = path => JSON.parse(strFromU8(files[path]).replace(/^\uFEFF/,''))
  const manifest = parse('manifest.json')
  const index = parse('Microsoft.Flow/flows/manifest.json')
  const ids = index.flowAssets.assetPaths
  if (ids?.length !== 1) throw new Error('Expected a single-flow package.')
  const old = ids[0]
  const resource = manifest.resources[old]
  if (resource?.type !== 'Microsoft.Flow/flows' || Object.keys(manifest.resources).length !== 3 ||
      resource.dependsOn.length !== 2) throw new Error('Expected one flow with one Teams connection.')
  const from = 'Microsoft.Flow/flows/' + old + '/'
  const connections = parse(from + 'definition.json').properties.connectionReferences
  const wrapper = buildWorker(input, connections)
  const asset = randomUUID()
  const to = 'Microsoft.Flow/flows/' + asset + '/'
  index.flowAssets.assetPaths = [asset]
  delete manifest.resources[old]
  manifest.resources[asset] = {...resource, suggestedCreationType:'New',details:{displayName:title}}
  Object.assign(manifest.details, {displayName:title, description:'Configure and enable the Restockulator Teams worker after import.',
    createdTime:new Date().toISOString(), packageTelemetryId:randomUUID()})
  const json = value => strToU8(JSON.stringify(value))
  return zipSync({
    'manifest.json':json(manifest), 'Microsoft.Flow/flows/manifest.json':json(index),
    [to + 'definition.json']:json(wrapper), [to + 'apisMap.json']:json(parse(from + 'apisMap.json')),
    [to + 'connectionsMap.json']:json(parse(from + 'connectionsMap.json')),
  })
}

async function main() {
  const [origin, output, source, ...extra] = process.argv.slice(2)
  if (!origin || !output || extra.length || !output.endsWith(source ? '.zip' : '.json')) {
    throw new Error('Usage: node scripts/build-outstanding-teams-worker.mjs https://app.example output.json | output.zip existing-teams-flow.zip')
  }
  const data = source ? buildWorkerZip(origin,await readFile(source)) : JSON.stringify(buildWorker(origin), null, 2) + '\n'
  await writeFile(output,data,{flag:'wx'})
  console.log('Created a disabled Restockulator Teams template. Review docs/OUTSTANDING-TEAMS.md before use.')
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch(() => {
    console.error('Expected an HTTPS origin, a new output.json or a new output.zip followed by a single Teams flow export.')
    process.exitCode = 1
  })
}
