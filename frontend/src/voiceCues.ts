import type { VoiceFeature, VoiceReading, VoiceReadings } from './protocol.ts'

export interface Cue {
  feature: VoiceFeature
  name: string
  /** What a change is called when it is above or below usual. */
  higher: string
  lower: string
  /** Follows the measured value. */
  unit: string
  /** Follows the change from usual, short enough for a chip. */
  changeUnit: string
  /**
   * The smallest change the server counts as noticeable, in `changeUnit`.
   * Must match `FEATURES` in backend/voice_features.py.
   */
  noticeable: number
  /** The value that is `change` away from `usual`, inverting the server's comparison. */
  shift: (usual: number, change: number) => number
  /** The usual value, recovered from a reading and its change. */
  usual: (value: number, change: number) => number
}

export const CUES: Cue[] = [
  {
    feature: 'pitch',
    name: 'Pitch',
    higher: 'Higher pitch',
    lower: 'Lower pitch',
    unit: ' Hz',
    changeUnit: ' st',
    noticeable: 1.5,
    // Compared in semitones.
    shift: (usual, change) => usual * 2 ** (change / 12),
    usual: (value, change) => value / 2 ** (change / 12),
  },
  {
    feature: 'speed',
    name: 'Pace',
    higher: 'Faster',
    lower: 'Slower',
    unit: ' syl/s',
    changeUnit: '%',
    noticeable: 15,
    // Compared in percent.
    shift: (usual, change) => usual * (1 + change / 100),
    usual: (value, change) => value / (1 + change / 100),
  },
  {
    feature: 'volume',
    name: 'Volume',
    higher: 'Louder',
    lower: 'Quieter',
    unit: ' dB',
    changeUnit: ' dB',
    noticeable: 3,
    shift: (usual, change) => usual + change,
    usual: (value, change) => value - change,
  },
  {
    feature: 'pauses',
    name: 'Pauses',
    higher: 'More pauses',
    lower: 'Fewer pauses',
    unit: '%',
    changeUnit: ' pts',
    noticeable: 15,
    shift: (usual, change) => usual + change,
    usual: (value, change) => value - change,
  },
]

export function formatChange(cue: Cue, change: number): string {
  const sign = change > 0 ? '+' : change < 0 ? '−' : '±'
  return `${sign}${Math.abs(change)}${cue.changeUnit}`
}

/** A one-line description of a reading, for tooltips. */
export function describeReading(cue: Cue, reading: VoiceReading): string {
  const value = `${reading.value}${cue.unit}`
  if (reading.change === null) return `${value}, still learning their usual voice`
  const usual = cue.usual(reading.value, reading.change)
  const rounded = Math.round(usual * 10) / 10
  return `${value}, ${formatChange(cue, reading.change)} vs usual (${rounded}${cue.unit})`
}

function chip(text: string, kind: string, title?: string): HTMLSpanElement {
  const element = document.createElement('span')
  element.className = `cue cue-${kind}`
  element.textContent = text
  if (title) element.title = title
  return element
}

/**
 * Chips saying how a caption was spoken, compared with the speaker's usual voice.
 * Only what changed noticeably gets a chip, with how much it changed by.
 */
export function voiceCues(voice: VoiceReadings): HTMLSpanElement | null {
  const chips: HTMLSpanElement[] = []
  let measured = false
  let compared = false

  for (const cue of CUES) {
    const reading = voice[cue.feature]
    if (!reading) continue
    measured = true
    if (reading.change === null) continue
    compared = true
    if (reading.trend !== 'higher' && reading.trend !== 'lower') continue
    const label = reading.trend === 'higher' ? cue.higher : cue.lower
    chips.push(chip(
      `${reading.trend === 'higher' ? '▲' : '▼'} ${label} ${formatChange(cue, reading.change)}`,
      reading.trend,
      `${cue.name}: ${describeReading(cue, reading)}`,
    ))
  }

  if (voice.fillers > 0) {
    chips.push(chip(voice.fillers > 1 ? `“um” ×${voice.fillers}` : '“um”', 'filler'))
  }
  if (!measured && chips.length === 0) return null
  if (chips.length === 0) {
    chips.push(compared ? chip('steady', 'steady') : chip('learning voice…', 'calibrating'))
  }

  const cues = document.createElement('span')
  cues.className = 'cues'
  cues.append(...chips)
  return cues
}
