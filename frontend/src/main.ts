import './style.css'
import { resumeAudio, setEffectsVolume } from './audio.ts'
import { SpeechCapture } from './captions.ts'
import { RoomConnection } from './connection.ts'
import { HUD_HTML, Hud } from './hud.ts'
import type { RoomState, ServerMessage, SpeechAlert } from './protocol.ts'
import { BarScene } from './scene/scene.ts'
import { loadSettings, saveSettings, type Settings } from './settings.ts'
import { TALK_HTML, TalkPanel } from './talk.ts'
import { VoiceChat } from './voice.ts'

document.querySelector<HTMLDivElement>('#app')!.innerHTML = HUD_HTML + TALK_HTML

const SPEAKING_LEVEL = 0.12

let connection: RoomConnection | null = null
let selfId = ''
let roomName = ''
let latest: RoomState | null = null
let muted = false
let hasMicrophone = false
let settings = loadSettings()
let captionsEnabled = settings.captions
let geminiAnalysis = false

const voice = new VoiceChat({
  onConnectionsChanged: render,
  onPlaybackBlocked() {
    hud.showToast('Click anywhere to hear the other players.', 8000)
    document.addEventListener('click', () => voice.resumePlayback(), { once: true })
  },
})

const speech = new SpeechCapture({
  onSpeechStart() {
    const game = latest?.game
    if (!geminiAnalysis || !latest?.gameId || game?.currentPlayerId !== selfId) return
    connection?.send({
      type: 'speech-start',
      gameId: latest.gameId,
      round: game.round,
      previousPlaySeq: game.lastPlay?.seq ?? null,
    })
  },
  onAudio: (pcm) => connection?.sendBinary(pcm),
  onSpeechEnd: (volume) => connection?.send({ type: 'speech-end', volume }),
})

setEffectsVolume(settings.effectsVolume)
voice.setVolume(settings.voiceVolume)

const hud = new Hud({
  onJoin: join,
  onSettingsChanged: applySettings,
  onStart: () => connection?.send({ type: 'start' }),
  onRules: (rules) => connection?.send({ type: 'rules', rules }),
  onPlay: playSelected,
  onCall: () => connection?.send({ type: 'call' }),
  onToggleMute: toggleMute,
  onToggleCaptions: toggleCaptions,
  onLeave: () => leave(),
}, settings)

const talk = new TalkPanel(document.querySelector<HTMLButtonElement>('#talk-toggle')!)

const scene = new BarScene(document.querySelector<HTMLCanvasElement>('#scene')!, {
  onSelectionChanged: () => hud.setSelectedCount(scene.selectedCardIds().length),
  voiceLevel: (playerId) => voice.level(playerId),
})

function render(): void {
  if (!latest) return
  if (latest.game) {
    hud.showGame(selfId, latest.game, latest.secondsLeft ?? 0)
  } else {
    hud.showLobby(
      roomName, selfId, latest.players, (id) => voice.connectionState(id), latest.hostId, latest.rules,
    )
  }
  showAlert()
  hud.showRecap(latest.recap, selfId, (id) => talk.colorOf(id))
  talk.showRoundTranscript(latest.roundTranscript ?? null)
}

// The latest speech alert stays up this long, then the box goes back to waiting.
const ALERT_SECONDS = 20
let speechAlert: SpeechAlert | null = null
let alertTimer: number | undefined

function showAlert(): void {
  hud.showSpeechAlert(geminiAnalysis && !!latest?.game, speechAlert)
}

function receiveAlert(alert: SpeechAlert): void {
  // A Gemini update for an older alert must not replace a newer one.
  if (speechAlert && alert.id < speechAlert.id) return
  speechAlert = alert
  window.clearTimeout(alertTimer)
  alertTimer = window.setTimeout(() => {
    speechAlert = null
    showAlert()
  }, ALERT_SECONDS * 1000)
  showAlert()
}

function handleMessage(message: ServerMessage): void {
  voice.handleMessage(message)
  switch (message.type) {
    case 'welcome':
      selfId = message.id
      break
    case 'error':
      hud.showToast(message.message)
      break
    case 'speech-alert':
      receiveAlert(message)
      break
    case 'caption':
      if (captionsEnabled) talk.addCaption(message.playerId, message.name, message.text, message.voice)
      break
    case 'state':
      // A newer state may already have arrived; never step backwards.
      if (latest && message.version < latest.version) return
      latest = message
      talk.setPlayers(message.players)
      talk.syncGame(selfId, message.game)
      updateSpeechCapture()
      scene.sync(selfId, message.players, message.game)
      render()
      break
  }
}

function applySettings(next: Settings): void {
  const captionsChanged = next.captions !== captionsEnabled
  settings = next
  saveSettings(settings)
  setEffectsVolume(settings.effectsVolume)
  voice.setVolume(settings.voiceVolume)
  if (captionsChanged) {
    if (connection) toggleCaptions()
    else captionsEnabled = settings.captions
  }
}

async function join(): Promise<void> {
  resumeAudio()
  hud.setJoining(true)
  hasMicrophone = await voice.startMicrophone(settings.microphoneId)
  muted = hasMicrophone && settings.joinMuted
  voice.setMuted(muted)
  hud.showMuted(muted, hasMicrophone)
  if (!hasMicrophone) {
    hud.showToast("No microphone: you can listen, but nobody will hear you.", 6000)
  } else if (muted) {
    hud.showToast('You start muted. Press M to talk.', 4000)
  }
  roomName = settings.room
  geminiAnalysis = settings.geminiAnalysis
  captionsEnabled = settings.captions
  connection = new RoomConnection(
    settings.room, settings.name, settings.saveSpeech, settings.aiRecap, geminiAnalysis,
    captionsEnabled,
    {
      onMessage: handleMessage,
      onClosed: (reason) => leave(reason),
    },
  )
  voice.setSender((message) => connection?.send(message))
  hud.showCaptionsEnabled(captionsEnabled)
  talk.clear()
  talk.setActive(true)
  updateSpeechCapture()
  const stream = voice.microphoneStream
  // Captions are a bonus: the game and voice chat carry on without them.
  if (stream) speech.start(stream, voice.unleveledStream).catch(console.error)
}

function leave(reason = ''): void {
  connection?.close()
  connection = null
  latest = null
  window.clearTimeout(alertTimer)
  speechAlert = null
  hud.showSpeechAlert(false, null)
  selfId = ''
  speech.stop()
  voice.stop()
  scene.clear()
  talk.setActive(false)
  talk.clear()
  hud.showJoinForm(reason)
}

function playSelected(): void {
  if (!hud.canPlay) return
  if (geminiAnalysis) speech.finishForPlay()
  connection?.send({ type: 'play', cards: scene.selectedCardIds() })
}

function toggleMute(): void {
  if (!hasMicrophone) return
  muted = !muted
  voice.setMuted(muted)
  updateSpeechCapture()
  hud.showMuted(muted, hasMicrophone)
}

setInterval(() => {
  hud.showMicrophoneActive(!muted && voice.level(null) > SPEAKING_LEVEL)
}, 100)

function toggleCaptions(): void {
  speech.finishForPlay()
  captionsEnabled = !captionsEnabled
  connection?.send({ type: 'caption-preference', enabled: captionsEnabled })
  updateSpeechCapture()
  hud.showCaptionsEnabled(captionsEnabled)
  settings = { ...settings, captions: captionsEnabled }
  saveSettings(settings)
}

function updateSpeechCapture(): void {
  const myTurn = latest?.game?.currentPlayerId === selfId
  speech.enabled = !muted && (captionsEnabled || (geminiAnalysis && myTurn))
}

addEventListener('keydown', (event) => {
  if (
    !connection || event.repeat || hud.settingsOpen ||
    event.target instanceof HTMLInputElement || event.target instanceof HTMLSelectElement
  ) return
  const key = event.key.toLowerCase()
  if (key >= '1' && key <= '5') scene.toggleCard(Number(key) - 1)
  else if (key === 'enter') {
    // A focused button would otherwise also treat Enter as a click on itself.
    event.preventDefault()
    playSelected()
  }
  else if (key === 'l' && hud.canCall) connection.send({ type: 'call' })
  else if (key === 'm') toggleMute()
  else if (key === 'c') toggleCaptions()
  else if (key === 't') talk.toggle()
})
