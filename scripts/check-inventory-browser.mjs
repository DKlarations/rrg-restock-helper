// Run from the checkout with node scripts/check-inventory-browser.mjs.
// No live target, user profile, exports or configured store credentials are used.
import assert from 'node:assert/strict'
import { randomInt } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { buffer } from 'node:stream/consumers'
import { fileURLToPath } from 'node:url'
import ExcelJS from 'exceljs'
import Papa from 'papaparse'
import { chromium } from 'playwright-core'
import { createServer, preview } from 'vite'

const root = fileURLToPath(new URL('../', import.meta.url))
const built = process.argv.includes('--preview')
const pin = String(randomInt(100000, 1000000))
const managerLogin = 'DK' + pin + 'DK'
const inventory = [
  'Product,Balance,Price,Cost Per Item',
  'Games >> Older >> Red Expedition,4,22.00,10',
  'Games >> Strategy >> Lantern Road,2,19.00,8',
  'Games >> Party >> Lost Crown,1,10.00,6',
  'Games >> Party >> Blue Box,0,20.00,12',
  'Hidey Hole >> Small Token,1,4.00,3',
  'Club Memberships >> Employee,1,0,0',
]
const reorder = [
  'ProductID,Category,Product Name,In Stock,Price,Cost,Reserved,SKU,UPCCodes',
  '00101,Games >> Strategy,Red Expedition,4,22,10,0,RED,010101 SHARED',
  '00102,Games >> Strategy,Lantern Road,3,19,8,1,LANTERN,010102 SHARED',
  '00103,Games >> Party,Lost Crown,1,10,6,0,CROWN,010103',
  '00104,Games >> Party,Blue Box,0,20,12,0,BLUE,',
  '00105,Hidey Hole,Small Token,1,4,3,0,TOKEN,010105',
  '00106,Club Memberships,Employee,1,0,0,0,,',
]
const button = (page, name) => page.getByRole('button', { name, exact: typeof name === 'string' })
const click = (page, name) => button(page, name).click()
const visible = (locator) => locator.waitFor({ state: 'visible' })
const step = (page, name) => visible(page.locator('[aria-current="step"]').getByText(name, { exact: true }))
const connected = (page) => visible(button(page, /Connected · 0 pending/))
const outstanding = (page, count) => visible(page.getByText(new RegExp(count + ' counting devices open')))
const latest = (page, total) =>
  visible(
    page
      .locator('.scan-totals dd')
      .first()
      .and(page.getByText(String(total), { exact: true })),
  )

const sessionControls = (page) => page.getByRole('group', { name: 'Inventory session' })

async function submitLogin(page, code) {
  const login = page.getByPlaceholder('Enter login')
  await visible(login)
  assert.equal(await sessionControls(page).count(), 0)
  assert.equal(await button(page, /^(Practice|Official inventory)$/).count(), 0)
  await login.fill(code)
  await click(page, 'Sign in')
}

async function checkSession(page, session) {
  const practice = session === 'Practice'
  const badge = page.locator(practice ? '.inv-identity .inv-sandbox' : '.inv-identity .inv-live')
  await visible(badge)
  assert.equal((await badge.innerText()).trim(), practice ? 'Practice' : 'Official')
  await connected(page)
}

async function signIn(page, code) {
  await submitLogin(page, code)
  await checkSession(page, 'Official inventory')
}

async function switchSession(page, target, blocked = false) {
  const current = target === 'Practice' ? 'Official inventory' : 'Practice'
  const management = await button(page, 'Management').count()
  await click(page, 'Settings')
  const controls = sessionControls(page)
  await visible(controls)
  assert.equal(await button(controls, current).getAttribute('aria-pressed'), 'true')
  assert.equal(await button(controls, target).getAttribute('aria-pressed'), 'false')
  if (blocked) {
    assert(await button(controls, target).isDisabled(), 'Finish and sync this device before switching sessions')
    await click(page, 'Scan inventory')
    return
  }
  await click(controls, target)
  await checkSession(page, target)
  assert.equal(await button(page, 'Management').count(), management, 'Changing sessions must preserve permissions')
}

async function checkSingleWriter(page) {
  const duplicate = await page.context().newPage()
  try {
    await duplicate.goto(page.url())
    await submitLogin(duplicate, 'AB' + pin)
    await visible(duplicate.getByRole('alert').filter({ hasText: /already open/ }))
    await connected(page)
  } finally {
    await duplicate.close()
  }
}

async function changeStage(page, buttonName, stage) {
  await click(page, buttonName)
  await click(page, 'Confirm ' + stage)
  await step(page, stage)
}

const csvFile = (name, rows) => ({ name: name + '.csv', mimeType: 'text/csv', buffer: Buffer.from(rows.join('\r\n')) })

async function checkFilteredReorder(page) {
  const extra = Array.from({ length: 20 }, (_, i) => 'Demo ' + i)
  const full = csvFile('InventoryReport', [...inventory, ...extra.map((name) => 'Games >> ' + name + ',1,10,5')])
  const corrected = csvFile('ReorderList-full', [
    ...reorder,
    ...extra.map((name, i) => [200 + i, 'Games', name, 1, 10, 5, 0, '', ''].join(',')),
  ])
  const warning = page.getByRole('heading', { name: 'ReorderList looks filtered' })
  const review = button(page, 'Review catalog')
  for (const resume of [false, true]) {
    const report = page.getByLabel('InventoryReport', { exact: true })
    await report.setInputFiles(full)
    await page.getByLabel('ReorderList', { exact: true }).setInputFiles(csvFile('ReorderList', reorder))
    await click(page, 'Compare files')
    await visible(warning)
    await visible(page.getByRole('alert').getByText('Show All', { exact: true }))
    assert.equal(await review.count(), 0)
    assert.equal(await report.evaluate((input) => input.files[0].name), full.name)
    if (resume) {
      await click(page, 'Review anyway')
      await visible(review)
      await page.reload()
      await checkSession(page, 'Practice')
      await visible(warning)
      assert.equal(await review.count(), 0)
      await click(page, 'Resume review')
      await visible(page.getByText('4 automatic matches'))
    } else {
      const [chooser] = await Promise.all([page.waitForEvent('filechooser'), click(page, 'Replace ReorderList')])
      await chooser.setFiles(corrected)
      await visible(page.getByText('24 automatic matches'))
      await visible(page.getByText(full.name + ' · ' + corrected.name))
    }
    assert(await review.isDisabled(), 'A remaining stock difference must still block catalog approval')
    page.once('dialog', (dialog) => dialog.accept())
    await click(page, 'Replace files')
    await visible(button(page, 'Compare files'))
  }
  console.log('Filtered ReorderList warning, replacement, automatic comparison and saved review recovery passed.')
}

async function setup(page, session) {
  await checkSession(page, session)
  await step(page, 'Setup')
  const practice = session === 'Practice'
  for (const [name, rows] of [
    ['InventoryReport', practice ? inventory.filter((line) => !line.includes('Blue Box')) : inventory],
    ['ReorderList', reorder],
  ]) {
    await page.getByLabel(name, { exact: true }).setInputFiles(csvFile(name, rows))
  }
  await click(page, 'Compare files')
  await visible(page.getByText(practice ? '3 automatic matches' : '4 automatic matches'))
  assert.equal(await page.getByLabel('Match row 3').inputValue(), '00102')
  assert.equal(await page.getByLabel('Stock source').inputValue(), '')
  assert(await button(page, 'Review catalog').isDisabled(), 'Unresolved balance must block import')
  if (practice) {
    const ready = page.getByRole('button', { name: 'Review catalog', exact: true, disabled: false })
    await click(page, 'Use InventoryReport balance')
    assert(await button(page, 'Review catalog').isDisabled(), 'Reorder-only product still needs approval')
    await click(page, 'Include 1 ProductID')
    await visible(ready)
    await page.reload()
    await checkSession(page, session)
    await click(page, 'Undo bulk choice')
    await visible(button(page, 'Include 1 ProductID'))
    await click(page, 'Undo bulk choice')
    assert(await button(page, 'Review catalog').isDisabled(), 'Undo must restore the unresolved balance')
    assert.equal(await page.getByLabel('Stock source').inputValue(), '')
    await click(page, 'Use InventoryReport balance')
    await click(page, 'Include 1 ProductID')
    await visible(ready)
    await page.reload()
    await checkSession(page, 'Practice')
    await visible(ready)
  } else {
    await page.getByLabel('Stock source').selectOption('inventory')
  }
  await click(page, 'Review catalog')
  await click(page, 'Save catalog')
  await visible(page.getByText('5 products saved'))
  await visible(button(page, 'Remove Hidey Hole'))
  if (practice) {
    await click(page, 'Remove Hidey Hole')
    await visible(page.getByText(/All products can be counted at any location/))
    await page.getByPlaceholder('New location').fill('Hidey Hole')
    await click(page, 'Add location')
    await click(page, 'Rename Hidey Hole')
    await page.getByLabel('New name for Hidey Hole').fill('Stockroom')
    await click(page, 'Save name')
    await visible(button(page, 'Remove Stockroom'))
    await page.reload()
    await visible(button(page, 'Remove Stockroom'))
    assert.equal(await button(page, 'Remove Hidey Hole').count(), 0)
  }
  await changeStage(page, 'Start counting', 'Counting')
}

async function joinCount(page, location) {
  const start = button(page, 'Start scanning')
  await visible(page.getByText('Choose a location above before scanning.'))
  await visible(start)
  assert(await start.isDisabled())
  assert.equal(await button(page, location).count(), 0)
  assert.equal(await button(page, 'Areas').count(), 0)
  await page.getByLabel('Counting location').selectOption({ label: location })
  await visible(page.getByRole('heading', { name: 'Ready to scan' }))
  assert.equal(await page.getByLabel('Counting location').inputValue(), location)
  await click(page, 'Start scanning')
  await visible(page.getByLabel('Scan barcode or QR code'))
}

async function scan(page, code, suffix = 'Enter') {
  const input = page.getByLabel('Scan barcode or QR code')
  await input.fill(code)
  await input.press(suffix)
}

async function download(page, name, extension) {
  const [file] = await Promise.all([page.waitForEvent('download'), click(page, name)])
  assert(file.suggestedFilename().endsWith('.' + extension))
  assert(!file.suggestedFilename().includes('PRACTICE'))
  const data = await buffer(await file.createReadStream())
  await file.delete()
  return data
}

async function exportsCheck(manager) {
  const csv = await download(manager, 'Grindless CSV', 'csv')
  const { data, errors, meta } = Papa.parse(csv.toString(), { header: true, skipEmptyLines: true })
  assert.deepEqual(errors, [])
  assert.deepEqual(meta.fields, ['ProductID', 'Category', 'Product Name', 'Stock'])
  assert.equal(data.length, 5)
  assert.deepEqual(Object.fromEntries(data.map((p) => [p.ProductID, p.Stock])), {
    '00101': '4',
    '00102': '1',
    '00103': '0',
    '00104': '1',
    '00105': '1',
  })
  assert.equal(data.find((p) => p.ProductID === '00101').Category, 'Games ->Strategy')
  const workbook = new ExcelJS.Workbook()
  await workbook.xlsx.load(await download(manager, 'Inventory results XLSX', 'xlsx'))
  const sheet = (name) => workbook.getWorksheet(name)
  assert.equal(sheet('Full Inventory').rowCount, 7)
  assert.equal(sheet('Missing Inventory').getCell('A3').text, '00103')
  assert.equal(sheet('Barcode Corrections').getCell('A3').text, 'NEWLABEL')
  assert.equal(sheet('Discrepancies').rowCount, 5)
  for (const [name, expected] of [
    ['Upstairs', 3],
    ['Downstairs', 1],
  ]) {
    const row = sheet(name)
      .getSheetValues()
      .find((row) => row?.[1] === '00101')
    assert.equal(row[4], expected)
    assert.equal(row[5], 4)
  }
  const pdf = await download(manager, 'Summary PDF', 'pdf')
  assert.equal(pdf.subarray(0, 5).toString(), '%PDF-')
  assert(pdf.subarray(-64).includes('%%EOF'))
}

async function reset(manager) {
  await click(manager, 'Reset')
  await click(manager, /Review reset/)
  await click(manager, 'I understand the loss')
  const phrase = manager.getByLabel('Type RESET INVENTORY')
  await phrase.fill('RESET')
  assert(await button(manager, 'Verify phrase').isDisabled())
  await phrase.fill('RESET INVENTORY')
  await click(manager, 'Verify phrase')
  await manager.getByLabel('Reenter your management login').fill(managerLogin)
  const hold = button(manager, /Hold to reset/)
  await hold.focus()
  await manager.keyboard.press('Space')
  await visible(hold)
  const reload = manager.waitForEvent('load')
  await manager.keyboard.down('Space')
  try {
    await Promise.all([
      reload,
      manager.waitForResponse(
        (response) =>
          response.url().endsWith('/api/inventory') &&
          response.request().postDataJSON().action === 'reset' &&
          response.ok(),
      ),
    ])
  } finally {
    await manager.keyboard.up('Space')
  }
  await step(manager, 'Setup')
  await visible(manager.getByText('Load the full store inventory'))
}

// Render the actual Settings buttons without playing anything on the workstation.
async function checkSounds(page, returnTo = 'Management') {
  await click(page, 'Settings')
  const peaks = await page.evaluate(async () => {
    const original = window.AudioContext
    let context, clip
    window.AudioContext = class {
      constructor() {
        context = new OfflineAudioContext(1, 48000, 48000)
        const createSource = context.createBufferSource.bind(context)
        context.createBufferSource = () => (clip = createSource())
        return context
      }
    }
    try {
      const results = {}
      const durations = new Set()
      for (const button of document.querySelectorAll('button[aria-label^="Preview "]')) {
        const label = button.getAttribute('aria-label').slice(8)
        const repeats = label === 'Over expected' ? 15 : 1
        clip = undefined
        for (let i = 0; i < repeats; i++) button.click()
        if (label !== 'Item added' && label !== 'Expected count reached') {
          const deadline = performance.now() + 4000
          while (!clip?.buffer) {
            if (performance.now() > deadline) throw Error('Missing audio clip for ' + label)
            await new Promise((resolve) => setTimeout(resolve, 10))
          }
          durations.add(clip.buffer.duration)
        }
        const rendered = await context.startRendering()
        results[label] = rendered.getChannelData(0).reduce((peak, sample) => Math.max(peak, Math.abs(sample)), 0)
      }
      if (durations.size !== 4) throw Error('Expected four distinct warning clips')
      return results
    } finally {
      window.AudioContext = original
    }
  })
  // At the default 90% volume, both confirmation sounds should peak near 0.288.
  const confirmations = [peaks['Item added'], peaks['Expected count reached']]
  for (const peak of confirmations) assert(peak > 0.28 && peak < 0.295, 'Check confirmation level')
  for (const label of ['Over expected', 'Shared code', 'Unknown code', 'Offline']) {
    assert(peaks[label] > Math.max(...confirmations) && peaks[label] < 1, 'Check alarm level for ' + label)
  }
  await click(page, returnTo)
  console.log('Both confirmations and four warning clips rendered without clipping during repeated warnings.')
}

async function exercise(manager, floor, back) {
  await signIn(manager, managerLogin)
  await checkSounds(manager)
  await switchSession(manager, 'Practice')
  await manager.reload()
  await checkSession(manager, 'Practice')
  await checkFilteredReorder(manager)
  await setup(manager, 'Practice')
  await joinCount(manager, 'Upstairs')
  const location = manager.getByLabel('Counting location')
  const code = manager.getByLabel('Scan barcode or QR code')
  await location.selectOption('')
  await visible(manager.getByText('Choose a location above before scanning.'))
  assert(await code.isDisabled())
  assert(await button(manager, 'Search').isDisabled())
  await location.selectOption({ label: 'Upstairs' })
  await manager.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === 'Scan barcode or QR code')
  await scan(manager, '010105')
  await visible(manager.locator('.scan-latest.reached').getByText('Small Token'))
  await click(manager, /Undo Last Scan/)
  await visible(manager.getByText(/Undid \+1/))
  await scan(manager, '010103')
  await latest(manager, 1)
  await connected(manager)
  await switchSession(manager, 'Official inventory', true)
  await click(manager, 'Finish device')
  await visible(button(manager, 'Start scanning'))
  await click(manager, 'Management')
  await click(manager, 'Inventory')
  await click(manager, 'Small Token')
  await visible(manager.getByLabel('Correct count for Upstairs'))
  await click(manager, 'Stockroom · 0')
  await visible(manager.getByLabel('Correct count for Stockroom'))
  assert.equal(await button(manager, /Hidey Hole ·/).count(), 0)
  await switchSession(manager, 'Official inventory')
  await setup(manager, 'Official inventory')
  console.log('Official default, Settings switch, signed-in reload, device guard and both catalog imports passed.')

  await click(manager, 'Management')
  await Promise.all([signIn(floor, 'AB' + pin), signIn(back, 'XYZ' + pin)])
  assert.equal(await button(floor, 'Management').count(), 0)
  await switchSession(floor, 'Practice')
  await visible(floor.getByRole('heading', { name: 'Location required' }))
  await switchSession(floor, 'Official inventory')
  await checkSingleWriter(floor)
  await Promise.all([joinCount(floor, 'Upstairs'), joinCount(back, 'Downstairs')])
  await switchSession(floor, 'Practice', true)
  await outstanding(manager, 2)
  assert(await button(manager, 'Start Reconciliation').isDisabled())
  await Promise.all([scan(floor, '010101'), scan(back, '010101', 'Tab')])
  await Promise.all([latest(floor, 2), latest(back, 2)])
  await visible(floor.locator('.scan-latest.added'))
  await click(floor, 'Change Quantity')
  await floor.getByLabel('New quantity for last scan').fill('3')
  await click(floor, 'Save quantity')
  await latest(back, 4)
  await visible(back.locator('.scan-latest.reached'))
  await scan(floor, '010102')
  await visible(floor.locator('.scan-latest').getByText('Lantern Road'))
  await click(floor, /Undo Last Scan/)
  await visible(floor.getByText(/Undid \+1/))
  await connected(floor)
  await click(floor, 'My activity')
  await visible(floor.locator('.inv-log').getByText('Undid 1 unit'))
  await click(floor, 'Scan inventory')
  console.log('Simultaneous scans, per-location totals, quantity change and undo passed.')

  if (built) await back.waitForFunction(() => !!navigator.serviceWorker.controller)
  await back.context().setOffline(true)
  await visible(button(back, /Offline · 0 pending/))
  await scan(back, 'SHARED')
  await click(back, /Lantern Road/)
  await visible(button(back, /Offline · 1 pending/))
  if (built) {
    await back.reload({ waitUntil: 'domcontentloaded' })
    await visible(button(back, /Offline · 1 pending/))
    await visible(back.locator('.scan-latest').getByText('Lantern Road'))
    await checkSounds(back, 'Scan inventory')
    console.log('Production shell restored an unsynchronized scan and all four alarms during a network outage.')
  }
  assert(await button(back, 'Finish device').isDisabled())
  assert(await button(back, 'Sign out').isDisabled())
  await switchSession(back, 'Practice', true)
  await back.context().setOffline(false)
  await connected(back)
  await scan(floor, 'NEWLABEL')
  await floor.getByRole('searchbox', { name: 'Search products' }).fill('Blue Box')
  await click(floor, /Blue Box/)
  await visible(floor.locator('.scan-latest.over').getByText('Blue Box'))
  await connected(floor)
  await scan(back, '010105')
  await visible(back.getByText(/Switch to Hidey Hole to count this item/))
  await back.getByLabel('Counting location').selectOption({ label: 'Hidey Hole' })
  await scan(back, '010105')
  await visible(back.locator('.scan-latest').getByText('Small Token'))
  await connected(back)
  await Promise.all([click(floor, 'Finish device'), click(back, 'Finish device')])
  await outstanding(manager, 0)
  console.log('Offline queue, shared and unknown codes, location guard and device checkout passed.')

  await changeStage(manager, 'Start Reconciliation', 'Reconciliation')
  assert(await button(manager, 'Start Final Review').isDisabled())
  await click(manager, 'Exports')
  assert(await button(manager, 'Grindless CSV').isDisabled())
  await click(manager, 'Discrepancies')
  await click(manager, /Approve · 2 filtered/)
  await click(manager, 'Confirm approval')
  await visible(manager.getByText(/1 unresolved · 1 missing/))
  assert(await button(manager, 'Start Final Review').isDisabled())
  await click(manager, /Confirm zero stock · 1 filtered/)
  await click(manager, 'Confirm zero stock')
  await changeStage(manager, 'Start Final Review', 'Final Review')
  await changeStage(manager, 'Lock and complete', 'Completed')
  await exportsCheck(manager)
  console.log('Separate discrepancy and missing-stock approvals, lock and CSV/XLSX/PDF downloads passed.')

  await reset(manager)
  await switchSession(manager, 'Practice')
  await step(manager, 'Counting')
  await click(manager, 'Sign out')
  await signIn(manager, managerLogin)
  await step(manager, 'Setup')
  await switchSession(manager, 'Practice')
  await step(manager, 'Counting')
  await click(manager, 'My activity')
  await visible(manager.locator('.inv-log').getByText('Lost Crown'))
  console.log('Three-step official reset, fresh official sign-in and retained practice count passed.')

  // Simulate losing a device while the other employees continue counting.
  await click(back, 'Sign out')
  await signIn(back, 'XYZ' + pin)
  await switchSession(back, 'Practice')
  await joinCount(back, 'Upstairs')
  assert.equal(await button(back, 'Areas').count(), 0)
  await scan(back, '010101')
  await latest(back, 1)
  await connected(back)
  await click(manager, 'Management')
  await click(manager, 'Employees')
  await outstanding(manager, 1)
  await click(manager, 'XYZ')
  await visible(manager.locator('.inv-log').getByText('Red Expedition'))
  await back.context().setOffline(true)
  await scan(back, '010102')
  await visible(button(back, /Offline · 1 pending/))
  await click(manager, 'Close')
  await click(manager, /Retire…/)
  assert(await button(manager, 'Retire device').isDisabled())
  await manager.getByLabel('What you recounted and found').fill('Checked Shelf 4. One Red Expedition.')
  await manager.getByLabel(/I reviewed the activity/).check()
  await click(manager, 'Retire device')
  await outstanding(manager, 0)
  await back.context().setOffline(false)
  await visible(button(back, 'Save pending record'))
  await changeStage(manager, 'Start Reconciliation', 'Reconciliation')
  await click(manager, 'Red Expedition')
  await manager.getByLabel(/Correct count for Upstairs/).fill('4')
  await click(manager, 'Correct count')
  await click(manager, 'Confirm 1 → 4')
  await visible(manager.getByText('Location correction', { exact: false }))
  console.log('Location selection, employee audit, device retirement, stale scan rejection and recount passed.')
}

const folder = await mkdtemp(join(tmpdir(), 'rrg-inventory-browser-'))
const cacheDir = join(folder, 'vite')
const errors = []
let browser, server
try {
  process.env.RESTOCKULATOR_DATA_DIR = folder
  process.env.RESTOCKULATOR_INVENTORY_PIN = pin
  const options = {
    root,
    envDir: folder,
    cacheDir,
    logLevel: 'error',
    server: { host: '127.0.0.1', port: 0, hmr: false, watch: null, fs: { allow: [root, cacheDir] } },
    preview: { host: '127.0.0.1', port: 0, open: false },
  }
  if (built) server = await preview(options)
  else {
    server = await createServer(options)
    await server.listen()
  }
  const origin = 'http://127.0.0.1:' + server.httpServer.address().port
  const executablePath = [
    process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,
    chromium.executablePath(),
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    '/usr/bin/chromium',
    '/usr/bin/google-chrome',
  ].find((path) => path && existsSync(path))
  assert(executablePath, 'Set PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH to a local Chromium browser.')
  browser = await chromium.launch({ executablePath, headless: true })
  async function device() {
    const context = await browser.newContext({
      acceptDownloads: true,
      reducedMotion: 'reduce',
      viewport: { width: 1280, height: 850 },
    })
    context.setDefaultTimeout(15000)
    context.on('page', (page) => page.on('pageerror', (error) => errors.push(error.message)))
    await context.route('**/*', (route) => {
      const url = new URL(route.request().url())
      if (url.origin === origin && (!url.pathname.startsWith('/api/') || url.pathname === '/api/inventory')) {
        return route.continue()
      }
      return route.abort()
    })
    const page = await context.newPage()
    await page.goto(origin + '/inventory')
    return page
  }
  const pages = await Promise.all([device(), device(), device()])
  await exercise(...pages)
  assert.deepEqual(errors, [])
} catch (error) {
  for (const context of browser?.contexts() ?? [])
    for (const page of context.pages()) {
      const messages = await page
        .locator('[role="alert"], [aria-current="step"], .inv-identity button')
        .allTextContents()
      if (messages.length) console.error(messages.join(' · '))
    }
  if (errors.length) console.error(errors)
  throw error
} finally {
  await browser?.close()
  await server?.close()
  assert.equal(dirname(resolve(folder)), resolve(tmpdir()))
  await rm(folder, { recursive: true, force: true, maxRetries: 3 })
}
