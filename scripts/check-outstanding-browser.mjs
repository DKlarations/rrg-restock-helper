// Synthetic only. Run from the repository root after npm run build.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { chromium } from 'playwright-core'
import { createServer, preview } from 'vite'

const temp = await mkdtemp(join(tmpdir(),'restock-browser-'))
Object.assign(process.env,{
  RESTOCKULATOR_DATA_DIR:temp, RESTOCKULATOR_TEAMS_SECRET:randomUUID(),
  RESTOCKULATOR_TEAMS_TEAM_ID:'local-team', RESTOCKULATOR_TEAMS_CHANNEL_ID:'local-channel',
  RESTOCKULATOR_TEAMS_WEBHOOK_URL:'',
})
const endpoint = {host:'127.0.0.1',port:0}
const server = process.argv.includes('--preview') ? await preview({preview:endpoint}) :
  await (await createServer({server:endpoint})).listen()
const origin = 'http://127.0.0.1:' + server.httpServer.address().port
const executablePath = [process.env.CHROME_PATH, 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe','/usr/bin/chromium'].find(path => path && existsSync(path))
const browser = await chromium.launch({executablePath})
const page = await browser.newPage({viewport:{width:1280,height:960},reducedMotion:'reduce'})
const errors = []
page.on('pageerror',error => errors.push(error.message))
page.on('response',response => {if (response.status() >= 400 && response.url().includes('/api/')) errors.push(response.url() + ' ' + response.status())})
page.setDefaultTimeout(7000)
await page.addInitScript(() => {
  window.print = () => {
    window.dispatchEvent(new Event('beforeprint'))
    window.lastSheet = (document.querySelector('.oi-paper') ?? document.querySelector('.checklist-print-only'))?.textContent
    setTimeout(() => window.dispatchEvent(new Event('afterprint')),25)
  }
})
const click = (name) => page.getByRole('button',{name,exact:typeof name === 'string'}).click()
const read = async () => (await (await page.request.get(origin+'/api/checklists',{headers:{'x-restock-outstanding':'1'}})).json()).outstanding
async function upload(sales) {
  await page.goto(origin)
  await page.locator('#soft-panel input[type=file]:not([multiple])').setInputFiles({
    name:'inventory.csv',mimeType:'text/csv',buffer:Buffer.from('Product,Balance\nBoard Games >>Wingspan,9\nBoard Games >>Azul,8\nBoard Games >>Root,4')})
  await page.locator('#soft-panel input[type=file][multiple]').first().setInputFiles({
    name:'sales.csv',mimeType:'text/csv',buffer:Buffer.from('Products and Categories,Quantity\n'+sales)})
  await click('Process Reports')
  await click('Print Restock List')
  await page.waitForFunction(() => window.lastSheet?.includes('VERIFY STOCK'))
}
async function shot(name) {
  if (process.env.CAPTURE_DIR) await page.screenshot({path:join(process.env.CAPTURE_DIR,name+'.png')})
}
try {
  await upload('Wingspan,3\nAzul,2')
  await click('Mark Wingspan not found')
  await click('Mark Azul not found')
  await click('Finish checklist')
  await page.getByText('Checklist finished',{exact:true}).waitFor()
  await page.getByRole('link',{name:'Outstanding Items (2)'}).click()
  await page.getByRole('article',{name:'Azul'}).waitFor()
  assert.equal((await read()).items.length,2)
  await shot('workspace')
  await click('Print Outstanding Items')
  await click(/All open items/)
  assert.match(await page.evaluate(() => window.lastSheet),/Outstanding Items/)
  assert.equal((await read()).deliveries.length,1)
  await upload('Root,1')
  await click(/Mark remaining found/)
  await click('Finish checklist')
  await page.getByRole('heading',{name:'Previously Missing Items'}).waitFor()
  await page.getByLabel('Outcome for Wingspan').selectOption('received')
  await page.getByLabel('Teams note for Azul').fill('Upstairs')
  await page.getByText('Preview Teams Replies',{exact:false}).first().click()
  await shot('confirm')
  await click('Confirm & Finish')
  await page.getByText('Checklist finished',{exact:true}).waitFor()
  const recovered = await read()
  assert.deepEqual(recovered.items.filter(i=>i.quantity).map(i=>[i.item,i.quantity,i.pull]),[['Wingspan',3,0]])
  assert.equal(recovered.deliveries.length,2)
  assert.equal(recovered.deliveries[1].reportId,recovered.deliveries[0].id)
  await upload('Root,1')
  assert.match(await page.evaluate(() => window.lastSheet),/Inventory Check Needed/i)
  await click('Found Wingspan')
  await page.getByRole('dialog').getByLabel('Copies for Found').fill('2')
  await click('Add')
  await click(/Submit Updates/)
  await click('Confirm Updates')
  await page.getByText('Update saved.',{exact:true}).first().waitFor()
  assert.equal((await read()).items.find(i=>i.item==='Wingspan').quantity,1)
  await click(/Mark remaining found/)
  await click('Finish checklist')
  await page.getByText('Checklist finished',{exact:true}).waitFor()
  await page.reload()
  await page.getByRole('link',{name:'Outstanding Items (1)'}).click()
  await page.setViewportSize({width:360,height:810})
  await page.locator('.oi-workspace').scrollIntoViewIfNeeded()
  await shot('mobile')
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false)
  assert.deepEqual(errors,[])
  console.log('Verified daily print, missed products, grouped finish, shipment, optional Found, standalone print and mobile reload.')
} catch (error) {
  console.error(errors, (await page.locator('body').innerText()).slice(-1800))
  throw error
} finally {
  await browser.close()
  await server.close()
  if (dirname(temp)===tmpdir()) await rm(temp,{recursive:true,force:true})
}
