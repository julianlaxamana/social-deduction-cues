/** Player preferences, remembered in this browser between visits. */
export interface Settings {
  name: string
  room: string
  /** An empty id means the browser's default microphone. */
  microphoneId: string
  /** 0–1, how loud the other players are. */
  voiceVolume: number
  /** 0–1, how loud cards, the revolver and other game sounds are. */
  effectsVolume: number
  joinMuted: boolean
  captions: boolean
  saveSpeech: boolean
  geminiAnalysis: boolean
  aiRecap: boolean
}

export const DEFAULT_SETTINGS: Settings = {
  name: '',
  room: 'lobby',
  microphoneId: '',
  voiceVolume: 1,
  effectsVolume: 0.8,
  joinMuted: false,
  captions: true,
  // Anything that shares a player's speech stays off until they choose it.
  saveSpeech: false,
  geminiAnalysis: false,
  aiRecap: false,
}

const STORAGE_KEY = 'liars-table-settings'

export function loadSettings(): Settings {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}')
    const settings = { ...DEFAULT_SETTINGS }
    for (const key of Object.keys(DEFAULT_SETTINGS) as (keyof Settings)[]) {
      if (typeof saved?.[key] === typeof DEFAULT_SETTINGS[key]) {
        ;(settings as Record<string, unknown>)[key] = saved[key]
      }
    }
    return settings
  } catch {
    return { ...DEFAULT_SETTINGS }
  }
}

export function saveSettings(settings: Settings): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(settings))
  } catch {
    // Private browsing or full storage: settings just won't be remembered.
  }
}

/** Microphones the browser can see. Names stay hidden until mic access is allowed. */
export async function listMicrophones(): Promise<MediaDeviceInfo[]> {
  try {
    const devices = await navigator.mediaDevices.enumerateDevices()
    return devices.filter((device) => device.kind === 'audioinput' && device.deviceId)
  } catch {
    return []
  }
}
