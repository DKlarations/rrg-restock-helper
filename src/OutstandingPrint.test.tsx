// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import OutstandingPrint from './OutstandingPrint'
import type { OutstandingItem } from './lib/outstanding.mjs'
import { DEFAULT_SETTINGS } from './lib/restock'

const at = '2026-12-21T03:00:00Z'
function product(name: string, category: string, days: number): OutstandingItem {
  return {
    id:name, key:name, item:name, category, quantity:2, pull:2, verify:0, reason:'miss',
    days:Array.from({length:days}, (_,i) => '2026-12-' + (20-i)), stock:6, stockAt:at,
    firstAt:at, lastAt:at, version:1,
    history:[{id:'note',at,label:'Not found',note:'Check receiving.'}],
  }
}

beforeEach(() => {
  vi.stubGlobal('matchMedia', vi.fn(() => ({matches:true, addEventListener() {}, removeEventListener() {}})))
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
  HTMLDialogElement.prototype.showModal ??= function () { this.open = true }
  HTMLDialogElement.prototype.close ??= function () { this.open = false }
})
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

it('prints a daily-style sheet with compact header, grouped numbered rows, dated notes and writing space', () => {
  const items = [product('Sleeves','Card Supplies',4), {...product('Root','Games',2),reason:'shortage' as const,pull:0},
    {...product('Azul','Games',1),stock:null}, {...product('Dice','Accessories',3),stock:-1}]
  const sheets: HTMLElement[] = []
  vi.stubGlobal('print', () => {
    const sheet = screen.getByLabelText('Outstanding Items printout')
    sheets.push(sheet.cloneNode(true) as HTMLElement)
  })
  render(<OutstandingPrint items={items} selected={new Set()} settings={{...DEFAULT_SETTINGS, printFontSize:11, rowDensity:'roomy'}} />)
  for (const name of [/All open items/, /Action needed only/]) {
    fireEvent.click(screen.getByRole('button', {name:'Print Outstanding Items'}))
    fireEvent.click(screen.getByRole('button', {name}))
    expect(screen.queryByLabelText('Outstanding Items printout')).toBeNull()
  }
  const [sheet, urgent] = sheets
  expect(sheet.matches('.report-card.checklist-paper')).toBe(true)
  expect(sheet.style.getPropertyValue('--print-font-size')).toBe('11pt')
  expect(sheet.style.getPropertyValue('--report-row-min-height')).toBe('2.25rem')
  expect(sheet.querySelector('.print-report-header h2')?.textContent).toBe('Outstanding Items')
  expect(sheet.querySelector('footer,.report-summary-strip,.verify-section,button,input')).toBeNull()
  const texts = (query:string) => Array.from(sheet.querySelectorAll(query), cell => cell.textContent)
  expect(texts('.report-group h3')).toEqual(['Accessories','Card Supplies','Games'])
  expect(texts('.report-item-name')).toEqual(['Dice','Sleeves','Azul','Root'])
  expect(texts('.paper-line-number')).toEqual(['01','02','03','04'])
  expect(texts('.current-stock')).toEqual(['-1','6','Unknown','6'])
  expect(texts('.qty-to-pull')).toEqual(['2','2','2','2'])
  expect(texts('.qty-sold')).toEqual(['3','4','1','2'])
  expect(texts('.oi-print-note')[0]).toContain('Dec 20, 2026')
  expect(texts('.oi-print-note')[0]).toContain('Check receiving.')
  expect(sheet.querySelectorAll('.pull-checkbox')).toHaveLength(4)
  expect(sheet.querySelectorAll('.oi-writing-line')).toHaveLength(4)
  expect(Array.from(urgent.querySelectorAll('.report-item-name'), cell => cell.textContent)).toEqual(['Sleeves','Root'])
  expect(items.map(item => item.item)).toEqual(['Sleeves','Root','Azul','Dice'])
})
