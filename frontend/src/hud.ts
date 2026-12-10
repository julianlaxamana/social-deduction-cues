import type {
  AiSummary, GameView, PeerInfo, PlayerRecap, SpeechAlert, Recap, Rules,
} from './protocol.ts'
import { RANK_NAMES, REVOLVER_CHAMBERS } from './protocol.ts'
import { GameReview, REVIEW_HTML } from './review.ts'
import { listMicrophones, type Settings } from './settings.ts'

export interface HudActions {
  onJoin: () => void
  /** Any setting changed. Settings are saved and applied by the caller. */
  onSettingsChanged: (settings: Settings) => void
  onStart: () => void
  /** The host changed a table rule. */
  onRules: (rules: Partial<Rules>) => void
  onPlay: () => void
  onCall: () => void
  onToggleMute: () => void
  onToggleCaptions: () => void
  onLeave: () => void
}

export const HUD_HTML = `
<form id="join-form" class="panel">
  <header class="panel-header">
    <h1>Liar's Table</h1>
    <p class="tagline">Bluff with your voice. Pay with your head.</p>
  </header>

  <div class="field-row">
    <label class="field">
      <span>Your name</span>
      <input id="name" required maxlength="32" autocomplete="nickname" placeholder="e.g. Jeff" />
    </label>
    <label class="field">
      <span>Table</span>
      <input id="room" required maxlength="64" pattern="[A-Za-z0-9_\\-]+"
        title="Letters, numbers, hyphens and underscores" />
    </label>
  </div>
  <p class="field-hint">Friends join by typing the same table name.</p>

  <div class="menu-buttons">
    <button type="submit" id="join" class="primary">Play</button>
    <button type="button" id="open-settings" class="secondary">Settings</button>
  </div>
  <p id="settings-summary" class="settings-summary"></p>
  <p id="join-status" role="status"></p>

  <p class="notice">
    Your microphone is live for the whole table. Speech goes to the game server
    for captions when they're on, and for speech alerts on your turns if you opt in.
    Plays and hands are logged on the server after each game.
  </p>

  <details class="rules">
    <summary>How to play</summary>
    <ul>
      <li>Each round has a table card: Queen, King or Ace.</li>
      <li>On your turn, play 1–3 cards face down and claim they all match it,
        or call the last player a liar.</li>
      <li>Jokers always count as honest.</li>
      <li>Whoever is wrong pulls the trigger. Last one alive wins.</li>
    </ul>
  </details>
</form>

<div id="settings-layer" hidden>
  <section id="settings" class="panel" role="dialog" aria-modal="true" aria-labelledby="settings-title" tabindex="-1">
    <header class="panel-header">
      <h2 id="settings-title">Settings</h2>
    </header>

    <h3 class="section-title">Audio</h3>
    <label class="field">
      <span>Microphone</span>
      <select id="microphone"></select>
    </label>
    <p id="microphone-hint" class="field-hint" hidden></p>
    <label class="field slider">
      <span>Player voices <output id="voice-volume-value"></output></span>
      <input id="voice-volume" type="range" min="0" max="100" step="5" />
    </label>
    <label class="field slider">
      <span>Game sounds <output id="effects-volume-value"></output></span>
      <input id="effects-volume" type="range" min="0" max="100" step="5" />
    </label>
    <div class="options two-up">
      <label class="option">
        <input id="join-muted" type="checkbox" />
        <span>
          <strong>Start muted</strong>
          <small>Mic off when you sit down. M to unmute.</small>
        </span>
      </label>
      <label class="option">
        <input id="captions-setting" type="checkbox" />
        <span>
          <strong>Captions</strong>
          <small>Your speech goes to the game server to be shown as text. C to switch.</small>
        </span>
      </label>
    </div>

    <h3 class="section-title">Privacy &amp; AI <span>all off by default</span></h3>
    <fieldset id="privacy-options" class="options">
      <legend class="visually-hidden">Privacy and AI</legend>
      <label class="option">
        <input id="save-speech" type="checkbox" />
        <span>
          <strong>Save my transcript</strong>
          <small>The text of what I say is kept for post-game stats and shown to the
          table in each round's transcript. Audio is never saved.</small>
        </span>
      </label>
      <label class="option">
        <input id="gemini-analysis" type="checkbox" />
        <span>
          <strong>Speech alerts <em>possible reasons by Google Gemini</em></strong>
          <small>Tells the table when my pitch, pace, volume or pauses are
          more than 25% above or below my usual. Only then do those words and voice
          measurements go to Gemini, for possible reasons. It never says whether anyone
          is lying. Also shows me other players' alerts. Raw audio isn't saved.</small>
        </span>
      </label>
      <label class="option">
        <input id="ai-recap" type="checkbox" />
        <span>
          <strong>Claude recap <em>Anthropic</em></strong>
          <small>The finished game, my saved transcript and how my voice changed go to
          Claude for a summary. Only if everyone at the table ticks this.</small>
        </span>
      </label>
    </fieldset>
    <p id="privacy-locked" class="field-hint" hidden>
      These apply from when you sit down. Leave the table to change them.
    </p>

    <button type="button" id="settings-done" class="primary">Done</button>
  </section>
</div>

<section id="lobby" class="panel" hidden>
  <header class="panel-header">
    <p class="eyebrow">Table</p>
    <h2 id="lobby-room"></h2>
    <p id="lobby-count" class="tagline"></p>
  </header>
  <ul id="lobby-players"></ul>
  <section class="lobby-rules" aria-labelledby="rules-title">
    <h3 class="section-title" id="rules-title">Table rules <span id="rules-owner"></span></h3>
    <div class="rule-row">
      <span class="rule-label" id="bullets-label">Bullets in the gun</span>
      <div class="stepper" id="rule-bullets" role="radiogroup" aria-labelledby="bullets-label">
        ${[1, 2, 3, 4, 5].map((n) =>
          `<button type="button" role="radio" data-bullets="${n}" aria-checked="false">${n}</button>`).join('')}
      </div>
    </div>
    <label class="option compact">
      <input id="rule-spin" type="checkbox" />
      <span>
        <strong>Spin before every pull</strong>
        <small>The odds stay the same, instead of getting worse with each pull.</small>
      </span>
    </label>
    <div class="rule-grid">
      <label class="field">
        <span>Turn time</span>
        <select id="rule-turn">
          ${[15, 20, 30, 45, 60, 90, 120].map((s) => `<option value="${s}">${s} seconds</option>`).join('')}
        </select>
      </label>
      <label class="field">
        <span>Cards each</span>
        <select id="rule-hand">
          ${[2, 3, 4, 5, 6].map((n) => `<option value="${n}">${n}</option>`).join('')}
        </select>
      </label>
      <label class="field">
        <span>Jokers</span>
        <select id="rule-jokers">
          ${[0, 1, 2, 3, 4].map((n) => `<option value="${n}">${n}</option>`).join('')}
        </select>
      </label>
    </div>
    <p id="rules-odds" class="field-hint"></p>
  </section>
  <p id="lobby-hint"></p>
  <button type="button" id="start" class="primary">Deal</button>
</section>

<section id="recap" class="panel" hidden aria-labelledby="recap-title">
  <header class="review-header">
    <div>
      <h2 id="recap-title"></h2>
      <p id="recap-summary"></p>
    </div>
    <button type="button" id="recap-close">Close</button>
  </header>
  ${REVIEW_HTML}
  <div id="review-summary" class="review-body" role="tabpanel">
    <div class="recap-table">
      <table>
        <thead>
          <tr>
            <th scope="col">Player</th>
            <th scope="col">Lies</th>
            <th scope="col">Caught</th>
            <th scope="col">Calls right</th>
            <th scope="col">Trigger pulls</th>
            <th scope="col">Result</th>
          </tr>
        </thead>
        <tbody id="recap-players"></tbody>
      </table>
    </div>
    <ul id="recap-highlights"></ul>
    <ul id="recap-tells"></ul>
    <div id="recap-ai" hidden>
      <h3>Claude's take</h3>
      <p id="recap-ai-text"></p>
    </div>
  </div>
  <div id="review-transcript" class="review-body" role="tabpanel" hidden></div>
  <div id="review-voice" class="review-body" role="tabpanel" hidden></div>
  <div id="review-moments" class="review-body" role="tabpanel" hidden></div>
  <div id="review-tooltip" role="tooltip" hidden></div>
</section>

<div id="top-bar" hidden>
  <div id="table-chip"></div>
  <div class="turn-panel">
    <div id="prompt" role="status"></div>
  </div>
  <div class="top-controls">
    <button type="button" id="mute" aria-pressed="false" title="Toggle microphone (M)">Mute</button>
    <button type="button" id="talk-toggle" aria-pressed="false" title="Show or hide the transcript and voice charts (T)">Talk</button>
    <button type="button" id="captions-toggle" aria-pressed="true" title="Toggle captions and stop sending your speech for them (C)">Captions on</button>
    <button type="button" id="settings-toggle" title="Audio and privacy settings">Settings</button>
    <button type="button" id="leave">Leave</button>
  </div>
</div>

<div id="banner" role="alert"></div>
<div id="flash"></div>
<div class="speech-overlay">
  <aside id="play-reference" role="status" aria-atomic="true" hidden>
    <strong id="reference-title">Speech alerts</strong>
    <ul id="reference-changes"></ul>
    <p id="reference-reason"></p>
    <p class="reference-note">A change in someone's voice isn't proof of a lie.</p>
  </aside>
</div>

<div id="actions" hidden>
  <p id="hand-hint">Click cards or press 1–5 · Enter plays · L calls · T talk</p>
  <button type="button" id="play" class="primary">Play</button>
  <button type="button" id="call" class="danger">Liar!</button>
</div>

<p id="toast" role="alert"></p>
`

const TURN_WARNING_SECONDS = 10
// The server seats at most this many players at a table.
const MAX_SEATS = 4
const OUTCOME_LABELS: Record<PlayerRecap['outcome'], string> = {
  won: 'Won',
  shot: 'Shot',
  left: 'Left',
  survived: 'Survived',
}

function element<T extends HTMLElement>(id: string): T {
  return document.getElementById(id) as T
}

/** The 2D overlay on top of the 3D scene. */
export class Hud {
  readonly nameInput = element<HTMLInputElement>('name')
  readonly roomInput = element<HTMLInputElement>('room')
  private readonly joinForm = element<HTMLFormElement>('join-form')
  private readonly joinButton = element<HTMLButtonElement>('join')
  private readonly joinStatus = element<HTMLParagraphElement>('join-status')
  private readonly lobby = element<HTMLElement>('lobby')
  private readonly lobbyRoom = element<HTMLHeadingElement>('lobby-room')
  private readonly lobbyCount = element<HTMLParagraphElement>('lobby-count')
  private readonly lobbyPlayers = element<HTMLUListElement>('lobby-players')
  private readonly lobbyHint = element<HTMLParagraphElement>('lobby-hint')
  private readonly startButton = element<HTMLButtonElement>('start')
  private readonly topBar = element<HTMLDivElement>('top-bar')
  private readonly tableChip = element<HTMLDivElement>('table-chip')
  private readonly prompt = element<HTMLDivElement>('prompt')
  private readonly muteButton = element<HTMLButtonElement>('mute')
  private readonly banner = element<HTMLDivElement>('banner')
  private readonly flash = element<HTMLDivElement>('flash')
  private readonly actions = element<HTMLDivElement>('actions')
  private readonly playButton = element<HTMLButtonElement>('play')
  private readonly callButton = element<HTMLButtonElement>('call')
  private readonly toast = element<HTMLParagraphElement>('toast')
  private readonly recap = element<HTMLElement>('recap')
  private readonly review = new GameReview(element('recap'))
  private closedRecapId = ''
  private shownRecapId = ''
  private readonly captionsButton = element<HTMLButtonElement>('captions-toggle')
  private readonly settingsLayer = element<HTMLDivElement>('settings-layer')
  private readonly settingsSummary = element<HTMLParagraphElement>('settings-summary')
  private readonly microphoneSelect = element<HTMLSelectElement>('microphone')
  private readonly microphoneHint = element<HTMLParagraphElement>('microphone-hint')
  private readonly settingsInputs = {
    voiceVolume: element<HTMLInputElement>('voice-volume'),
    effectsVolume: element<HTMLInputElement>('effects-volume'),
    joinMuted: element<HTMLInputElement>('join-muted'),
    captions: element<HTMLInputElement>('captions-setting'),
    saveSpeech: element<HTMLInputElement>('save-speech'),
    geminiAnalysis: element<HTMLInputElement>('gemini-analysis'),
    aiRecap: element<HTMLInputElement>('ai-recap'),
  }
  private settings: Settings
  /** True from sitting down until leaving: some settings only apply when joining. */
  private seated = false
  private settingsOpener: HTMLElement | null = null
  /** Only the host may change the table rules. */
  private rulesLocked = true

  private deadline = 0
  private promptText = ''
  private toastTimer = 0
  private previous: GameView | null = null
  private selectedCount = 0
  private selfId = ''

  constructor(actions: HudActions, settings: Settings) {
    this.settings = { ...settings }
    this.fillSettings()
    this.joinForm.addEventListener('submit', (event) => {
      event.preventDefault()
      actions.onJoin()
    })
    const changed = () => {
      this.settings = this.readSettings()
      this.renderSettingsLabels()
      actions.onSettingsChanged({ ...this.settings })
    }
    for (const input of [this.nameInput, this.roomInput, ...Object.values(this.settingsInputs)]) {
      input.addEventListener('input', changed)
    }
    this.microphoneSelect.addEventListener('change', changed)
    element('open-settings').addEventListener('click', () => this.openSettings())
    element('settings-toggle').addEventListener('click', () => this.openSettings())
    element('settings-done').addEventListener('click', () => this.closeSettings())
    this.settingsLayer.addEventListener('click', (event) => {
      if (event.target === this.settingsLayer) this.closeSettings()
    })
    addEventListener('keydown', (event) => {
      if (event.key === 'Escape' && this.settingsOpen) this.closeSettings()
    })
    this.startButton.addEventListener('click', actions.onStart)
    element('rule-bullets').addEventListener('click', (event) => {
      const button = (event.target as Element).closest<HTMLElement>('[data-bullets]')
      if (button && !this.rulesLocked) actions.onRules({ bullets: Number(button.dataset.bullets) })
    })
    element('rule-spin').addEventListener('change', (event) =>
      actions.onRules({ spin: (event.target as HTMLInputElement).checked }))
    const number = (id: string, key: 'turnSeconds' | 'handSize' | 'jokers') =>
      element(id).addEventListener('change', (event) =>
        actions.onRules({ [key]: Number((event.target as HTMLSelectElement).value) }))
    number('rule-turn', 'turnSeconds')
    number('rule-hand', 'handSize')
    number('rule-jokers', 'jokers')
    this.playButton.addEventListener('click', actions.onPlay)
    this.callButton.addEventListener('click', actions.onCall)
    this.muteButton.addEventListener('click', actions.onToggleMute)
    this.captionsButton.addEventListener('click', actions.onToggleCaptions)
    element('leave').addEventListener('click', actions.onLeave)
    element('recap-close').addEventListener('click', () => this.closeRecap())
    setInterval(() => this.renderPrompt(), 250)
  }

  get canPlay(): boolean {
    return !this.playButton.disabled && !this.actions.hidden
  }

  /**
   * The speech alert box at the lower left, shown during a game to players who
   * turned speech alerts on. `alert` is the latest alert, or null for none.
   */
  showSpeechAlert(visible: boolean, alert: SpeechAlert | null): void {
    const box = element<HTMLElement>('play-reference')
    box.hidden = !visible
    if (!visible) return
    const key = JSON.stringify(alert)
    if (box.dataset.shown === key) return
    box.dataset.shown = key

    box.classList.toggle('alerting', !!alert)
    element('reference-title').textContent = alert ? `⚠ ${alert.playerName}` : 'Speech alerts'
    // Speech-derived text is only ever set as text, never as HTML.
    element('reference-changes').replaceChildren(...(alert?.anomalies ?? []).map((change) => {
      const item = document.createElement('li')
      item.className = `change-${change.direction}`
      const measured = document.createElement('small')
      measured.textContent = change.value !== null && change.usual !== null
        ? `${change.value} vs usual ${change.usual} ${change.unit}` : ''
      item.append(`${change.direction === 'up' ? '▲' : '▼'} ${change.text}`, measured)
      return item
    }))
    const reason = element('reference-reason')
    reason.classList.toggle('reason-phrase', alert?.analysisStatus === 'ready')
    if (alert?.analysisStatus === 'ready') {
      const label = document.createElement('small')
      label.textContent = 'Possible state'
      reason.replaceChildren(label, alert.analysis ?? '')
    } else {
      reason.textContent = !alert
        ? 'Watching for big voice changes (more than 25% off someone’s usual).'
        : alert.analysisStatus === 'pending' ? 'Possible state: thinking…' : 'Possible state unavailable.'
    }
  }

  get canCall(): boolean {
    return !this.callButton.disabled && !this.actions.hidden
  }

  get settingsOpen(): boolean {
    return !this.settingsLayer.hidden
  }

  async openSettings(): Promise<void> {
    this.settingsOpener = document.activeElement as HTMLElement | null
    element<HTMLFieldSetElement>('privacy-options').disabled = this.seated
    element('privacy-locked').hidden = !this.seated
    this.settingsLayer.hidden = false
    const panel = element('settings')
    panel.scrollTop = 0
    panel.focus({ preventScroll: true })
    await this.fillMicrophones()
  }

  closeSettings(): void {
    this.settingsLayer.hidden = true
    this.settingsOpener?.focus()
    this.settingsOpener = null
  }

  private async fillMicrophones(): Promise<void> {
    const microphones = await listMicrophones()
    const options = [new Option('Default microphone', '')]
    microphones.forEach((device, index) => {
      if (device.deviceId === 'default') return
      options.push(new Option(device.label || `Microphone ${index + 1}`, device.deviceId))
    })
    this.microphoneSelect.replaceChildren(...options)
    const known = microphones.some((device) => device.deviceId === this.settings.microphoneId)
    this.microphoneSelect.value = known ? this.settings.microphoneId : ''
    this.microphoneSelect.disabled = this.seated
    const unnamed = microphones.some((device) => !device.label)
    this.microphoneHint.hidden = !this.seated && !unnamed
    this.microphoneHint.textContent = this.seated
      ? 'Leave the table to switch microphones.'
      : 'Microphone names appear once you allow access, after your first game.'
  }

  private fillSettings(): void {
    const { settings, settingsInputs: inputs } = this
    this.nameInput.value = settings.name
    this.roomInput.value = settings.room
    inputs.voiceVolume.value = String(Math.round(settings.voiceVolume * 100))
    inputs.effectsVolume.value = String(Math.round(settings.effectsVolume * 100))
    inputs.joinMuted.checked = settings.joinMuted
    inputs.captions.checked = settings.captions
    inputs.saveSpeech.checked = settings.saveSpeech
    inputs.geminiAnalysis.checked = settings.geminiAnalysis
    inputs.aiRecap.checked = settings.aiRecap
    this.renderSettingsLabels()
  }

  private readSettings(): Settings {
    const inputs = this.settingsInputs
    return {
      name: this.nameInput.value,
      room: this.roomInput.value,
      microphoneId: this.selectedMicrophone(),
      voiceVolume: Number(inputs.voiceVolume.value) / 100,
      effectsVolume: Number(inputs.effectsVolume.value) / 100,
      joinMuted: inputs.joinMuted.checked,
      captions: inputs.captions.checked,
      saveSpeech: inputs.saveSpeech.checked,
      geminiAnalysis: inputs.geminiAnalysis.checked,
      aiRecap: inputs.aiRecap.checked,
    }
  }

  /** Keeps a saved microphone the browser won't name yet, rather than forgetting it. */
  private selectedMicrophone(): string {
    const chosen = this.microphoneSelect.value
    const saved = this.settings.microphoneId
    const listed = [...this.microphoneSelect.options].some((option) => option.value === saved)
    return chosen || listed ? chosen : saved
  }

  private renderSettingsLabels(): void {
    const { settings } = this
    element('voice-volume-value').textContent = `${Math.round(settings.voiceVolume * 100)}%`
    element('effects-volume-value').textContent = `${Math.round(settings.effectsVolume * 100)}%`
    const shared = [
      settings.saveSpeech && 'transcript saved',
      settings.geminiAnalysis && 'speech alerts',
      settings.aiRecap && 'Claude recap',
    ].filter(Boolean)
    this.settingsSummary.textContent = [
      settings.captions ? 'Captions on' : 'Captions off',
      settings.joinMuted ? 'start muted' : null,
      shared.length ? shared.join(', ') : 'no AI or saved speech',
    ].filter(Boolean).join(' · ')
  }

  setJoining(joining: boolean): void {
    this.joinButton.disabled = joining
    this.joinButton.textContent = joining ? 'Allow your microphone…' : 'Play'
    if (joining) this.joinStatus.textContent = ''
  }

  showJoinForm(reason = ''): void {
    this.seated = false
    this.joinForm.hidden = false
    this.lobby.hidden = true
    this.topBar.hidden = true
    this.actions.hidden = true
    this.setJoining(false)
    this.joinStatus.textContent = reason
    this.banner.textContent = ''
    this.flash.className = ''
    this.previous = null
    this.recap.hidden = true
  }

  showMuted(muted: boolean, hasMicrophone: boolean): void {
    this.muteButton.disabled = !hasMicrophone
    this.muteButton.textContent = !hasMicrophone ? 'No mic' : muted ? 'Unmute' : 'Mute'
    this.muteButton.setAttribute('aria-pressed', String(muted))
    this.muteButton.classList.toggle('active', muted)
  }

  /** Lights the mute button while the microphone is picking up sound. */
  showMicrophoneActive(active: boolean): void {
    this.muteButton.classList.toggle('speaking', active)
  }

  showCaptionsEnabled(enabled: boolean): void {
    this.captionsButton.textContent = enabled ? 'Captions on' : 'Captions off'
    this.captionsButton.setAttribute('aria-pressed', String(enabled))
    this.settings.captions = enabled
    this.settingsInputs.captions.checked = enabled
    this.renderSettingsLabels()
  }

  showToast(message: string, duration = 3500): void {
    this.toast.textContent = message
    this.toast.classList.add('visible')
    clearTimeout(this.toastTimer)
    this.toastTimer = window.setTimeout(() => {
      this.toast.classList.remove('visible')
    }, duration)
  }

  setSelectedCount(count: number): void {
    this.selectedCount = count
    this.renderActions()
  }

  /** Shows the room before a game, including whose voice has connected. */
  showLobby(
    room: string,
    selfId: string,
    players: PeerInfo[],
    voiceState: (playerId: string) => RTCPeerConnectionState | null,
    hostId: string | null,
    rules: Rules,
  ): void {
    this.seated = true
    this.joinForm.hidden = true
    this.lobby.hidden = false
    this.topBar.hidden = false
    this.actions.hidden = true
    this.tableChip.textContent = ''
    this.promptText = ''
    this.deadline = 0
    this.banner.textContent = ''
    this.flash.className = ''
    this.previous = null
    this.renderPrompt()

    this.lobbyRoom.textContent = room
    this.lobbyCount.textContent = `${players.length} of ${MAX_SEATS} seats taken`
    const seats = players.map((player) => {
      const item = document.createElement('li')
      const avatar = document.createElement('span')
      const name = document.createElement('span')
      const state = document.createElement('span')
      avatar.className = 'avatar'
      avatar.textContent = player.name.trim().charAt(0).toUpperCase() || '?'
      avatar.setAttribute('aria-hidden', 'true')
      name.className = 'seat-name'
      name.textContent = player.name
      state.className = 'pill'
      if (player.id === selfId) {
        state.textContent = 'You'
        state.classList.add('self')
      } else {
        const voice = voiceState(player.id)
        state.textContent = voice === 'connected' ? 'Voice on' : 'Connecting…'
        state.classList.toggle('good', voice === 'connected')
      }
      item.append(avatar, name)
      if (player.id === hostId) item.append(Object.assign(document.createElement('span'), {
        className: 'pill host', textContent: 'Host',
      }))
      item.append(state)
      return item
    })
    for (let seat = players.length; seat < MAX_SEATS; seat++) {
      const item = document.createElement('li')
      item.className = 'empty'
      const avatar = document.createElement('span')
      avatar.className = 'avatar'
      avatar.setAttribute('aria-hidden', 'true')
      const name = document.createElement('span')
      name.className = 'seat-name'
      name.textContent = 'Empty seat'
      item.append(avatar, name)
      seats.push(item)
    }
    this.lobbyPlayers.replaceChildren(...seats)
    this.renderRules(rules, hostId === selfId, players.find((p) => p.id === hostId)?.name ?? '')
    const enough = players.length >= 2
    this.startButton.disabled = !enough
    this.lobbyHint.textContent = enough
      ? 'Anyone can deal once everyone has sat down.'
      : 'Waiting for at least one more player. Share the table name.'
  }

  private renderRules(rules: Rules, isHost: boolean, hostName: string): void {
    this.rulesLocked = !isHost
    element('rules-owner').textContent = isHost ? 'you are the host' : hostName ? `set by ${hostName}` : ''
    for (const button of element('rule-bullets').querySelectorAll<HTMLButtonElement>('[data-bullets]')) {
      button.setAttribute('aria-checked', String(Number(button.dataset.bullets) === rules.bullets))
      button.disabled = !isHost
    }
    const spin = element<HTMLInputElement>('rule-spin')
    spin.checked = rules.spin
    spin.disabled = !isHost
    const selects: [string, number][] = [
      ['rule-turn', rules.turnSeconds], ['rule-hand', rules.handSize], ['rule-jokers', rules.jokers],
    ]
    for (const [id, value] of selects) {
      const select = element<HTMLSelectElement>(id)
      // A value the host typed in some other way still shows.
      if (![...select.options].some((option) => option.value === String(value))) {
        select.append(new Option(id === 'rule-turn' ? `${value} seconds` : String(value), String(value)))
      }
      select.value = String(value)
      select.disabled = !isHost
    }
    const bullets = `${rules.bullets} ${rules.bullets === 1 ? 'bullet' : 'bullets'}`
    element('rules-odds').textContent = (rules.spin
      ? `${bullets}: a ${rules.bullets} in 6 chance on every pull.`
      : `${bullets}: ${rules.bullets} in 6 on the first pull, and worse with each one after.`) +
      (isHost ? '' : ' Only the host can change these.')
  }

  showGame(selfId: string, game: GameView, secondsLeft: number): void {
    this.seated = true
    this.joinForm.hidden = true
    this.lobby.hidden = true
    this.topBar.hidden = false
    this.selfId = selfId
    this.deadline = performance.now() + secondsLeft * 1000

    const name = (id: string | null | undefined) =>
      id === selfId ? 'You' : (game.players.find((p) => p.id === id)?.name ?? 'Someone')
    const table = RANK_NAMES[game.tableRank]
    this.tableChip.textContent = `Round ${game.round} · ${table}s`

    const isNewPhase = game.phase !== this.previous?.phase
    const me = game.players.find((player) => player.id === selfId)

    switch (game.phase) {
      case 'playing':
        this.banner.textContent = ''
        if (game.mustCall) {
          this.promptText = 'Everyone else is out of cards. You must call Liar!'
        } else if (game.currentPlayerId === selfId) {
          this.promptText = game.lastPlay
            ? `${name(game.lastPlay.playerId)} played ${game.lastPlay.count} as ${table}s. Believe it?`
            : `Your turn. Play 1–3 cards as ${table}s.`
        } else {
          this.promptText = `${name(game.currentPlayerId)} is deciding…`
        }
        break
      case 'reveal': {
        const { callerId, accusedId, lied } = game.reveal!
        if (isNewPhase) {
          this.banner.textContent = `${name(callerId)} called Liar on ${name(accusedId) === 'You' ? 'you' : name(accusedId)}!`
        }
        this.promptText = lied ? `${name(accusedId)} lied.` : `${name(accusedId)} told the truth.`
        break
      }
      case 'roulette': {
        const loser = game.players.find((p) => p.id === game.reveal!.loserId)
        const { loaded, spin } = game.revolver ?? { loaded: 1, spin: false }
        // Without a spin, every empty chamber already pulled is one fewer left.
        const left = spin ? REVOLVER_CHAMBERS : REVOLVER_CHAMBERS - (loser?.shots ?? 0)
        this.banner.textContent = loaded >= left
          ? `${name(loser?.id)} — no empty chambers left`
          : `${name(loser?.id)} — ${loaded} in ${left}`
        this.promptText = `${name(loser?.id)} must pull the trigger.`
        break
      }
      case 'shot': {
        const { playerId, fired } = game.shot!
        const who = name(playerId)
        this.banner.textContent = fired
          ? playerId === selfId ? 'You are dead.' : `${who} is dead.`
          : '*click*'
        this.promptText = fired ? '' : `${who} survived.`
        if (isNewPhase && fired) {
          this.flash.className = playerId === selfId ? 'flash-self' : 'flash-other'
        }
        break
      }
      case 'over':
        this.banner.textContent =
          game.winnerId === selfId ? 'You win the table!' : `${name(game.winnerId)} wins the table.`
        this.promptText = 'Back to the lobby shortly…'
        break
    }

    if (game.phase !== 'shot') {
      this.flash.className = me && !me.alive ? 'ghost' : ''
    }
    if (me && !me.alive && game.phase === 'playing') {
      this.promptText = `You're dead, but you can still talk. ${this.promptText}`
    }
    this.previous = game
    this.renderActions()
    this.renderPrompt()
  }

  /** Shows the last game's stats to the people who played in it. */
  showRecap(recap: Recap | null, selfId: string, colorOf: (playerId: string) => string): void {
    const visible =
      !!recap &&
      recap.id !== this.closedRecapId &&
      recap.players.some((player) => player.id === selfId)
    this.recap.hidden = !visible
    this.banner.hidden = visible
    if (!visible) return

    // It covers the lobby, and says who won itself instead of the banner.
    this.lobby.hidden = true

    const winner = recap.players.find((player) => player.id === recap.winnerId)
    element('recap-title').textContent =
      recap.winnerId === selfId ? 'You won' : `${winner?.name ?? 'Nobody'} won`
    element('recap-summary').textContent =
      `${recap.rounds} ${recap.rounds === 1 ? 'round' : 'rounds'}`

    element('recap-players').replaceChildren(
      ...recap.players.map((player) => {
        const row = document.createElement('tr')
        row.dataset.player = player.id
        const cells = [
          player.id === selfId ? `${player.name} (you)` : player.name,
          `${player.lies} of ${player.plays}`,
          String(player.caught),
          `${player.correctCalls} of ${player.calls}`,
          String(player.pulls),
          OUTCOME_LABELS[player.outcome],
        ]
        row.append(
          ...cells.map((text) => {
            const cell = document.createElement('td')
            cell.textContent = text
            return cell
          }),
        )
        return row
      }),
    )

    element('recap-highlights').replaceChildren(
      ...recap.highlights.map(({ title, text }) => {
        const item = document.createElement('li')
        const label = document.createElement('strong')
        label.textContent = `${title}: `
        item.append(label, text)
        return item
      }),
    )
    element('recap-tells').replaceChildren(
      ...recap.tells.map((tell) => {
        const item = document.createElement('li')
        item.textContent = tell
        return item
      }),
    )
    this.renderAiSummary(recap.ai)
    if (recap.review) this.review.show(recap.id, recap.review, selfId, colorOf)
    this.shownRecapId = recap.id
  }

  private renderAiSummary(summary: AiSummary | null): void {
    const box = element('recap-ai')
    box.hidden = !summary
    if (!summary) return
    box.dataset.status = summary.status
    element('recap-ai-text').textContent = {
      pending: 'Claude is reading the game…',
      ready: summary.text ?? '',
      failed: `No summary: ${summary.text ?? 'something went wrong'}.`,
      off: 'No summary: not everyone at the table opted in.',
    }[summary.status]
  }

  private closeRecap(): void {
    this.closedRecapId = this.shownRecapId
    this.recap.hidden = true
    this.banner.hidden = false
    this.lobby.hidden = this.previous !== null
  }

  private renderActions(): void {
    const game = this.previous
    const myTurn = game?.currentPlayerId === this.selfId
    this.actions.hidden = !myTurn
    if (!game) return
    const count = this.selectedCount
    this.playButton.textContent = count ? `Play ${count} as ${RANK_NAMES[game.tableRank]}${count > 1 ? 's' : ''}` : 'Pick cards'
    this.playButton.disabled = game.mustCall || count < 1 || count > 3
    this.playButton.hidden = game.mustCall
    this.callButton.disabled = !game.canCall
    this.callButton.hidden = !game.canCall
  }

  private renderPrompt(): void {
    let text = this.promptText
    let urgent = false
    if (this.previous?.phase === 'playing') {
      const seconds = Math.max(0, Math.ceil((this.deadline - performance.now()) / 1000))
      text = `${text} ${seconds}s`
      urgent = seconds <= TURN_WARNING_SECONDS
    }
    if (this.prompt.textContent !== text) this.prompt.textContent = text
    this.prompt.classList.toggle('urgent', urgent)
  }
}
