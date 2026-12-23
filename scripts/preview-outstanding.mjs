// A local walkthrough of the built app. Never load the normal Vite plugins,
// project environment, checklist folder, Redis or real Teams transports.
import { randomUUID } from 'node:crypto'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { preview } from 'vite'
import { checklistHandler } from '../server/checklist-api.mjs'
import { openLocalDesk } from '../server/local-checklist-store.mjs'
import { seedPreview } from './outstanding-preview-data.mjs'

const port = Number(process.argv[2] ?? 4389)
if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error('Choose an available local port.')
const origin = 'http://127.0.0.1:' + port
const banner = `<style>
  #sample-bar { background:#ffdc88;color:#192939;text-align:center;padding:7px 12px;font:600 14px/1.5 system-ui;position:sticky;top:0;z-index:99 }
  #sample-bar button { appearance:none;padding:0 6px;min-height:0;border:none;color:inherit;background:none;text-decoration:underline;cursor:pointer;font:inherit }
  #outstanding-items,#paper-checklists {scroll-margin-top:75px}
  @media print { #sample-bar {display:none} }
</style>
<div id="sample-bar" class="no-print">Local preview · Sample data only · Teams off
  <button type="button" id="reset-sample">Reset samples</button>
</div>
<script>
  document.getElementById("reset-sample").onclick = async function () {
    if (!confirm("Reset just this preview to its original sample items?")) return
    this.disabled = true
    const response = await fetch("/api/reset-preview", {method:"POST",headers:{"X-Reset-Samples":"1"}})
    if (response.ok) location.reload()
    else this.disabled = false
  }
</script>`
const html = (await readFile('dist/index.html','utf8')).replace('<body>','<body>' + banner)
  .replace('<title>The Restockulator', '<title>Preview · The Restockulator')
const folder = await mkdtemp(join(tmpdir(),'restock-layout-'))
async function openSamples() {
  const local = await openLocalDesk(join(folder,randomUUID()))
  seedPreview(local)
  return local
}
let store = await openSamples()
// Exercise preview, confirmation and pending status with an inert queue. No
// worker route or credentials are available and no request can leave this desk.
const handler = checklistHandler(() => store, {
  env:{RESTOCKULATOR_TEAMS_SECRET:randomUUID(),RESTOCKULATOR_TEAMS_TEAM_ID:'preview-team',
    RESTOCKULATOR_TEAMS_CHANNEL_ID:'preview-channel'},
  request:async () => { throw new Error('External delivery is disabled in this preview.') },
})
const server = await preview({
  configFile:false,envDir:false,preview:{host:'127.0.0.1',port,strictPort:true,open:false,cors:false},
  plugins:[{
    name:'isolated-restock-samples',
    configurePreviewServer(local) {
      local.middlewares.use(async (req,res,next) => {
        const path = new URL(req.url,origin).pathname
        if (req.headers.host !== '127.0.0.1:' + port || (req.headers.origin && req.headers.origin !== origin)) {
          res.writeHead(403).end()
          return
        }
        if (path === '/' || path === '/index.html') {
          res.writeHead(200,{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store'}).end(html)
        } else if (path === '/api/checklists' && ['GET','PUT'].includes(req.method)) {
          await handler(req,res)
        } else if (path === '/api/reset-preview' && req.method === 'POST' && req.headers['x-reset-samples'] === '1') {
          const before = store
          store = await openSamples()
          before.close()
          res.writeHead(204).end()
        } else if (path.startsWith('/api/') || path.startsWith('/inventory')) res.writeHead(404).end()
        else next()
      })
    },
  }],
})
console.log('Sample desk ready at ' + origin + '/#outstanding-items')
async function close() {
  await server.close()
  store.close()
  if (dirname(folder) === tmpdir()) await rm(folder,{recursive:true,force:true})
}
process.once('SIGINT',close)
process.once('SIGTERM',close)
