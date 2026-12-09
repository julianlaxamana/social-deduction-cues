import type { VoiceReadings } from './protocol.ts'

// Same rules the server uses to count words and syllables (voice_features.py),
// so words per minute can be worked out from the speed it sends.
const WORD = /[a-z0-9']+/g

function syllables(word: string): number {
  let count = word.match(/[aeiouy]+/g)?.length ?? 0
  if (count > 1 && word.endsWith('e') && !word.endsWith('le')) count -= 1
  return Math.max(1, count)
}

/**
 * Words per minute while talking, pauses left out. The server measures speed as
 * syllables per second, so this scales it by this caption's words per syllable.
 */
function wordsPerMinute(text: string, syllablesPerSecond: number): number | null {
  const words = text.toLowerCase().match(WORD) ?? []
  const total = words.reduce((sum, word) => sum + syllables(word), 0)
  if (words.length === 0 || total === 0) return null
  return Math.round((syllablesPerSecond * 60 * words.length) / total)
}

function stat(label: string, value: string, help: string, kind = ''): HTMLSpanElement {
  const element = document.createElement('span')
  element.className = kind ? `stat stat-${kind}` : 'stat'
  element.title = help
  const name = document.createElement('span')
  name.className = 'stat-label'
  name.textContent = label
  element.append(name, ` ${value}`)
  return element
}

/**
 * The measured values for a caption, as they are rather than compared with the
 * speaker's usual voice. Anything that could not be measured is left out.
 */
export function voiceCues(text: string, voice: VoiceReadings): HTMLSpanElement | null {
  const stats: HTMLSpanElement[] = []

  if (voice.pitch) {
    stats.push(stat('Pitch', `${voice.pitch.value} Hz`, 'Typical pitch of the voice'))
  }
  if (voice.speed) {
    const wpm = wordsPerMinute(text, voice.speed.value)
    if (wpm !== null) {
      stats.push(stat('Speed', `${wpm} wpm`, 'Words per minute while talking, pauses left out'))
    }
  }
  if (voice.volume) {
    stats.push(
      stat('Volume', `${voice.volume.value} dB`, 'Loudness, where 0 dB is the loudest the microphone can record'),
    )
  }
  if (voice.pauses) {
    stats.push(stat('Pauses', `${voice.pauses.value}%`, 'Share of the time spent silent mid-sentence'))
  }
  if (voice.fillers > 0) {
    stats.push(stat('Um', `×${voice.fillers}`, 'Times "um", "uh" or similar was said', 'filler'))
  }

  if (stats.length === 0) return null
  const cues = document.createElement('span')
  cues.className = 'cues'
  cues.append(...stats)
  return cues
}
