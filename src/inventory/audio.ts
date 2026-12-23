import doubleBuzzer from './sounds/double-buzzer.wav'
import shared from './sounds/shared.wav'
import singleBuzzer from './sounds/single-buzzer.wav'
import offline from './sounds/offline.wav'

// Vite includes the local clips in the inventory worker's offline cache.
const cues = {
  added: { label: 'Item added', notes: [880] },
  reached: { label: 'Expected count reached', notes: [784, 1175] },
  over: { label: 'Over expected', clip: doubleBuzzer, peak: 0.86 },
  shared: { label: 'Shared code', clip: shared, peak: 0.84 },
  unknown: { label: 'Unknown code', clip: singleBuzzer, peak: 0.68 },
  offline: { label: 'Offline', clip: offline, peak: 0.62 },
} as const
export type Cue = keyof typeof cues
export const cueKeys = Object.keys(cues) as Cue[]
export const cueLabel = (cue: Cue) => cues[cue].label

type Sound = { enabled: boolean; volume: number }
export type ScannerPreferences = { duplicateMs: number; masterVolume: number; sounds: Record<Cue, Sound> }
const key = 'rrg-inventory-scanner-v1'
const defaultCueVolume = 90
const previousCueVolume = 65
export const maxDuplicateMs = 2000

function percentage(value: number | undefined, fallback: number) {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 100 ? value : fallback
}

export function scannerPreferences(): ScannerPreferences {
  let saved: Partial<ScannerPreferences> & { volumeVersion?: number } = {}
  try {
    saved = JSON.parse(localStorage.getItem(key) ?? '{}') ?? {}
  } catch {
    /* Use the defaults when device storage is unavailable. */
  }
  const duplicateMs = saved.duplicateMs ?? 50
  const sounds = {} as Record<Cue, Sound>
  for (const cue of cueKeys) {
    const sound = saved.sounds?.[cue]
    // Old saves included every default slider, even when only the duplicate window changed.
    // Mark new saves so a deliberate choice of 65% stays at 65% on later reads.
    const legacyDefault = saved.volumeVersion === undefined && sound?.volume === previousCueVolume
    sounds[cue] = {
      enabled: sound?.enabled !== false,
      volume: legacyDefault ? defaultCueVolume : percentage(sound?.volume, defaultCueVolume),
    }
  }
  return {
    masterVolume: percentage(saved.masterVolume, 100),
    duplicateMs:
      Number.isInteger(duplicateMs) && duplicateMs >= 0 && duplicateMs <= maxDuplicateMs ? duplicateMs : 50,
    sounds,
  }
}

export function saveScannerPreferences(value: ScannerPreferences) {
  try {
    localStorage.setItem(key, JSON.stringify({ ...value, volumeVersion: 2 }))
    return true
  } catch {
    return false
  }
}

let output: AudioContext | undefined
const clips = new Map<string, Promise<AudioBuffer | undefined>>()
let latestWarning = 0
let activeWarning: { gain: GainNode; start: number } | undefined

function audioContext() {
  if (typeof AudioContext === 'undefined') return
  try {
    if (!output || output.state === 'closed') output = new AudioContext()
    if (output.state !== 'running') void output.resume().catch(() => {})
    return output
  } catch {
    // Audio may be blocked by the device. Scanning must still work.
    return undefined
  }
}

function loadClip(context: AudioContext, url: string) {
  const cached = clips.get(url)
  if (cached) return cached
  const clip = fetch(url)
    .then((response) => {
      if (!response.ok) throw Error('Could not load scanner sound')
      return response.arrayBuffer()
    })
    .then((data) => context.decodeAudioData(data))
    .catch(() => {
      clips.delete(url) // Allow a retry after a temporary connection failure.
      return undefined
    })
  clips.set(url, clip)
  return clip
}

// Unlock playback during the user gesture, before the first asynchronous save.
export function prepareScannerAudio() {
  if (output?.state === 'running' && clips.size === 4) return
  const context = audioContext()
  if (!context) return
  for (const cue of Object.values(cues)) {
    if ('clip' in cue) void loadClip(context, cue.clip)
  }
}

export async function playCue(prefs: ScannerPreferences, cue: Cue, preview = false) {
  const { enabled, volume } = prefs.sounds[cue]
  if ((!enabled && !preview) || !volume || !prefs.masterVolume) return
  const context = audioContext()
  if (!context) return
  const sound = cues[cue]
  const level = (prefs.masterVolume / 100) * (volume / 100)
  try {
    if ('clip' in sound) {
      const request = ++latestWarning
      const buffer = await loadClip(context, sound.clip)
      if (!buffer || request !== latestWarning || context.state === 'closed') return
      const start = context.currentTime
      // Fade out the previous warning so rapid over-counts don't stack.
      if (activeWarning?.gain.context === context) {
        const previous = activeWarning.gain
        if (activeWarning.start === start) previous.disconnect()
        else {
          previous.gain.setValueAtTime(previous.gain.value, start)
          previous.gain.linearRampToValueAtTime(0, start + 0.005)
        }
      }
      const source = context.createBufferSource()
      source.buffer = buffer
      const gain = context.createGain()
      gain.gain.setValueAtTime(0, start)
      gain.gain.linearRampToValueAtTime(level * sound.peak, start + 0.005)
      source.connect(gain).connect(context.destination)
      source.start(start)
      activeWarning = { gain, start }
      return
    }

    const start = context.currentTime
    sound.notes.forEach((pitch, i) => {
      const at = start + i * 0.097
      const note = context.createOscillator()
      const gain = context.createGain()
      note.frequency.value = pitch
      gain.gain.setValueAtTime(0, at)
      gain.gain.linearRampToValueAtTime(level * 0.32, at + 0.005)
      gain.gain.setValueAtTime(level * 0.32, at + 0.02)
      gain.gain.exponentialRampToValueAtTime(0.0001, at + 0.075)
      note.connect(gain).connect(context.destination)
      note.start(at)
      note.stop(at + 0.075)
    })
  } catch {
    // Losing the audio device must never prevent a count from being recorded.
  }
}
