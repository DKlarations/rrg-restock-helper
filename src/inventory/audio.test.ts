// @vitest-environment jsdom
import { beforeEach, expect, it } from 'vitest'
import { cueKeys, saveScannerPreferences, scannerPreferences } from './audio'

const key = 'rrg-inventory-scanner-v1'
beforeEach(() => localStorage.removeItem(key))

it('starts every cue at 90% and the master at 100% without changing the duplicate window', () => {
  const prefs = scannerPreferences()
  expect(prefs.masterVolume).toBe(100)
  expect(prefs.duplicateMs).toBe(50)
  expect(cueKeys).toHaveLength(6)
  for (const cue of cueKeys) expect(prefs.sounds[cue]).toEqual({ enabled: true, volume: 90 })
})

it('upgrades each old default independently and preserves custom levels, disabled cues and device timing', () => {
  const old = scannerPreferences()
  for (const cue of cueKeys) old.sounds[cue].volume = 65
  old.duplicateMs = 0
  old.masterVolume = 65
  old.sounds.over.volume = 100
  old.sounds.offline.enabled = false
  old.sounds.shared = { enabled: false, volume: 34 }
  old.sounds.unknown.volume = 0
  localStorage.setItem(key, JSON.stringify(old))

  const prefs = scannerPreferences()
  expect(prefs).toEqual({
    ...old,
    sounds: {
      ...old.sounds,
      added: { enabled: true, volume: 90 },
      reached: { enabled: true, volume: 90 },
      offline: { enabled: false, volume: 90 },
    },
  })
  expect(saveScannerPreferences(prefs)).toBe(true)
  expect(scannerPreferences()).toEqual(prefs)
})

it('retains intentional 65% settings, zero master volume and muted cues after saving and reloading', () => {
  const prefs = scannerPreferences()
  for (const cue of cueKeys) prefs.sounds[cue].volume = 65
  prefs.masterVolume = 0
  prefs.sounds.added.enabled = false
  expect(saveScannerPreferences(prefs)).toBe(true)
  expect(scannerPreferences()).toEqual(prefs)
  expect(scannerPreferences()).toEqual(prefs)
})

it('falls back to safe defaults for malformed storage, invalid levels and missing cues', () => {
  localStorage.setItem(key, 'broken')
  const defaults = scannerPreferences()
  localStorage.setItem(key, JSON.stringify({
    masterVolume: -1,
    sounds: { added: { volume: 101 }, reached: { volume: 1.5 }, over: { volume: '100' } },
  }))
  expect(scannerPreferences()).toEqual(defaults)
})
