import type { GameView, PeerInfo, RoundTranscript, VoiceReadings } from './protocol.ts'
import { RANK_NAMES } from './protocol.ts'
import { voiceChart, type ChartPoint } from './voiceChart.ts'
import { CUES, describeReading, formatChange, voiceCues } from './voiceCues.ts'

export const TALK_HTML = `
<aside id="talk" class="talk-panel" aria-label="Table talk" hidden>
  <div class="talk-tabs" role="tablist">
    <button type="button" role="tab" id="talk-tab-transcript" aria-selected="true">Transcript</button>
    <button type="button" role="tab" id="talk-tab-voice" aria-selected="false">Voice</button>
    <button type="button" role="tab" id="talk-tab-round" aria-selected="false" hidden>Last round</button>
  </div>
  <div id="talk-transcript" class="talk-body" role="tabpanel" aria-labelledby="talk-tab-transcript">
    <ol id="talk-log" aria-live="polite"></ol>
    <p id="talk-empty" class="talk-note">What people say at the table shows up here.</p>
    <button type="button" id="talk-jump" hidden>New lines ↓</button>
  </div>
  <div id="talk-voice" class="talk-body" role="tabpanel" aria-labelledby="talk-tab-voice" hidden>
    <div id="talk-players" class="talk-players"></div>
    <p class="talk-key">
      <span class="key-line"></span>what they said
      <span class="key-usual"></span>their usual
      <span class="key-band"></span>normal range
    </p>
    <div id="talk-charts"></div>
    <p class="talk-note">Each point is one thing they said. Points outside the
    shaded range are a noticeable change from how they usually speak. A change
    is a hint, not proof of a lie.</p>
  </div>
  <div id="talk-round" class="talk-body" role="tabpanel" aria-labelledby="talk-tab-round" hidden>
    <p class="round-heading"><strong id="round-log-title"></strong>
      <span id="round-log-rank" class="rank-chip"></span></p>
    <ol id="round-log-lines"></ol>
    <p class="talk-note">Only plays the table saw. Words only appear for players
    who chose to save their transcript.</p>
  </div>
  <div id="talk-tooltip" role="tooltip" hidden></div>
</aside>
`

/** Categorical slots, validated together on the panel's dark surface. */
const PLAYER_COLORS = ['#3987e5', '#d95926', '#199e70', '#c98500']
/** Only the latest utterances are charted, so the points stay readable. */
const MAX_CHART_POINTS = 24
/** How close to the bottom still counts as following the conversation. */
const FOLLOW_PIXELS = 48
const OPEN_KEY = 'talk-open'

type Tab = 'transcript' | 'voice' | 'round'

interface Utterance {
  id: number
  playerId: string
  text: string
  voice: VoiceReadings
}

function element<T extends HTMLElement>(id: string): T {
  return document.getElementById(id) as T
}

function storedOpen(): boolean | null {
  try {
    const value = localStorage.getItem(OPEN_KEY)
    return value === null ? null : value === '1'
  } catch {
    return null
  }
}

/**
 * The side panel: a transcript of the table you can scroll back through, and
 * charts of how each player's voice has changed over the game.
 */
export class TalkPanel {
  private readonly panel = element<HTMLElement>('talk')
  private readonly toggleButton: HTMLButtonElement
  private readonly log = element<HTMLOListElement>('talk-log')
  private readonly transcript = element<HTMLDivElement>('talk-transcript')
  private readonly empty = element<HTMLParagraphElement>('talk-empty')
  private readonly jump = element<HTMLButtonElement>('talk-jump')
  private readonly voiceTab = element<HTMLDivElement>('talk-voice')
  private readonly players = element<HTMLDivElement>('talk-players')
  private readonly charts = element<HTMLDivElement>('talk-charts')
  private readonly tooltip = element<HTMLDivElement>('talk-tooltip')
  private readonly tabs = {
    transcript: element<HTMLButtonElement>('talk-tab-transcript'),
    voice: element<HTMLButtonElement>('talk-tab-voice'),
    round: element<HTMLButtonElement>('talk-tab-round'),
  }
  private readonly roundTab = element<HTMLDivElement>('talk-round')
  private shownRoundKey = ''

  private open = storedOpen() ?? matchMedia('(min-width: 1000px)').matches
  private active = false
  private tab: Tab = 'transcript'
  private readonly names = new Map<string, string>()
  private readonly colors = new Map<string, string>()
  private readonly utterances: Utterance[] = []
  private nextId = 1
  private chartPlayerId: string | null = null
  private selectedId: number | null = null
  /** Play lines waiting to learn whether they were a lie, by play number. */
  private readonly playLines = new Map<number, HTMLLIElement>()
  private previous: GameView | null = null
  private selfId = ''

  constructor(toggleButton: HTMLButtonElement) {
    this.toggleButton = toggleButton
    toggleButton.addEventListener('click', () => this.toggle())
    this.tabs.transcript.addEventListener('click', () => this.showTab('transcript'))
    this.tabs.voice.addEventListener('click', () => this.showTab('voice'))
    this.tabs.round.addEventListener('click', () => this.showTab('round'))
    this.jump.addEventListener('click', () => this.scrollToEnd())
    this.transcript.addEventListener('scroll', () => {
      if (this.following()) this.jump.hidden = true
    })
    this.log.addEventListener('click', (event) => {
      const line = (event.target as Element).closest<HTMLElement>('[data-utterance]')
      if (line) this.showUtterance(Number(line.dataset.utterance))
    })
    this.players.addEventListener('click', (event) => {
      const chip = (event.target as Element).closest<HTMLElement>('[data-player]')
      if (!chip) return
      this.chartPlayerId = chip.dataset.player!
      this.selectedId = null
      this.renderVoice()
    })
    this.charts.addEventListener('pointermove', (event) => this.hover(event))
    this.charts.addEventListener('pointerleave', () => { this.tooltip.hidden = true })
    this.renderOpen()
  }

  /** Shown while seated at a table; hidden on the join form. */
  setActive(active: boolean): void {
    this.active = active
    this.renderOpen()
  }

  toggle(): void {
    this.open = !this.open
    try {
      localStorage.setItem(OPEN_KEY, this.open ? '1' : '0')
    } catch {
      // Remembering is a convenience; the panel works without it.
    }
    this.renderOpen()
  }

  /** Keeps names current and gives each player a color that never changes. */
  setPlayers(players: PeerInfo[]): void {
    for (const player of players) {
      this.names.set(player.id, player.name)
      if (!this.colors.has(player.id)) {
        const used = new Set(players.map((p) => this.colors.get(p.id)))
        const free = PLAYER_COLORS.find((color) => !used.has(color))
        this.colors.set(player.id, free ?? PLAYER_COLORS[this.colors.size % PLAYER_COLORS.length])
      }
    }
  }

  /**
   * The last finished round, as the whole table saw it. When a new one
   * arrives the panel opens on it, so players see it as the round ends.
   */
  showRoundTranscript(transcript: RoundTranscript | null): void {
    if (!transcript) {
      this.shownRoundKey = ''
      this.tabs.round.hidden = true
      if (this.tab === 'round') this.showTab('transcript')
      return
    }
    const key = `${transcript.gameId}:${transcript.round}`
    this.tabs.round.hidden = false
    element('round-log-title').textContent = `Round ${transcript.round}`
    const rank = element('round-log-rank')
    rank.textContent = transcript.tableRank ? `${RANK_NAMES[transcript.tableRank]}s` : ''
    rank.hidden = !transcript.tableRank
    element('round-log-lines').replaceChildren(
      ...transcript.lines.map((line) => {
        const item = document.createElement('li')
        item.className = line.kind
        const time = document.createElement('time')
        const seconds = Math.floor(line.t)
        time.textContent = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`
        const body = document.createElement('span')
        if (line.kind === 'speech' && line.playerId) {
          const speaker = document.createElement('strong')
          speaker.className = 'round-speaker'
          speaker.style.setProperty('--player', this.color(line.playerId))
          speaker.textContent = line.playerId === this.selfId ? 'You' : line.name ?? 'Someone'
          body.append(speaker, ` ${line.text}`)
        } else {
          body.textContent = line.text
        }
        item.append(time, body)
        return item
      }),
    )
    if (key !== this.shownRoundKey) {
      this.shownRoundKey = key
      this.showTab('round')
      if (!this.open) this.toggle()
    }
  }

  clear(): void {
    this.showRoundTranscript(null)
    this.log.replaceChildren()
    this.utterances.length = 0
    this.playLines.clear()
    this.previous = null
    this.chartPlayerId = null
    this.selectedId = null
    this.jump.hidden = true
    this.tooltip.hidden = true
    this.renderEmpty()
    this.renderVoice()
  }

  addCaption(playerId: string, name: string, text: string, voice: VoiceReadings): void {
    this.names.set(playerId, name)
    const utterance = { id: this.nextId++, playerId, text, voice }
    this.utterances.push(utterance)

    const line = document.createElement('li')
    line.className = 'talk-line'
    line.dataset.utterance = String(utterance.id)
    line.tabIndex = 0
    line.title = 'Show on the voice charts'
    line.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault()
        this.showUtterance(utterance.id)
      }
    })
    const speaker = document.createElement('span')
    speaker.className = 'talk-speaker'
    speaker.style.setProperty('--player', this.color(playerId))
    speaker.textContent = playerId === this.selfId ? `${name} (you)` : name
    const words = document.createElement('span')
    words.className = 'talk-text'
    words.textContent = text
    line.append(speaker, words)
    const cues = voiceCues(voice)
    if (cues) line.append(cues)
    this.append(line)

    if (this.tab === 'voice' && (this.chartPlayerId ?? playerId) === playerId) this.renderVoice()
  }

  /** Adds a line to the transcript for whatever changed in the game. */
  syncGame(selfId: string, game: GameView | null): void {
    this.selfId = selfId
    const previous = this.previous
    this.previous = game
    if (!game) return
    this.setPlayers(game.players)
    const name = (id: string | null | undefined) =>
      id === selfId ? 'You' : (game.players.find((p) => p.id === id)?.name ?? 'Someone')
    const table = RANK_NAMES[game.tableRank]

    if (game.round !== previous?.round) {
      this.addMarker(`Round ${game.round} · ${table}s`)
    }
    const play = game.lastPlay
    if (play && play.seq !== previous?.lastPlay?.seq) {
      const count = play.count === 1 ? `1 as a ${table}` : `${play.count} as ${table}s`
      const line = this.addEvent(`${name(play.playerId)} played ${count}`, play.playerId)
      this.playLines.set(play.seq, line)
    }
    if (game.phase === 'reveal' && previous?.phase !== 'reveal' && game.reveal) {
      const { callerId, accusedId, ranks, lied } = game.reveal
      const cards = ranks.map((rank) => RANK_NAMES[rank]).join(', ')
      this.addEvent(
        `${name(callerId)} called Liar on ${name(accusedId)}: ${cards}. ` +
          (lied ? 'It was a lie.' : 'It was true.'),
        callerId,
      )
      const played = play && play.playerId === accusedId ? this.playLines.get(play.seq) : null
      if (played) {
        const verdict = document.createElement('span')
        verdict.className = `verdict verdict-${lied ? 'lie' : 'truth'}`
        verdict.textContent = lied ? 'lie' : 'true'
        played.append(' ', verdict)
      }
    }
    if (game.phase === 'shot' && previous?.phase !== 'shot' && game.shot) {
      const who = name(game.shot.playerId)
      this.addEvent(game.shot.fired ? `${who} pulled the trigger. Bang.` : `${who} pulled the trigger. Click.`)
    }
    if (game.phase === 'over' && previous?.phase !== 'over') {
      this.addMarker(game.winnerId === selfId ? 'You win the table' : `${name(game.winnerId)} wins the table`)
    }
  }

  private addMarker(text: string): void {
    const line = document.createElement('li')
    line.className = 'talk-marker'
    line.textContent = text
    this.append(line)
  }

  private addEvent(text: string, playerId?: string): HTMLLIElement {
    const line = document.createElement('li')
    line.className = 'talk-event'
    if (playerId) line.style.setProperty('--player', this.color(playerId))
    line.textContent = text
    this.append(line)
    return line
  }

  private append(line: HTMLLIElement): void {
    const follow = this.following()
    this.log.append(line)
    this.renderEmpty()
    if (follow) this.scrollToEnd()
    else this.jump.hidden = false
  }

  private following(): boolean {
    const { scrollTop, scrollHeight, clientHeight } = this.transcript
    return scrollHeight - scrollTop - clientHeight < FOLLOW_PIXELS
  }

  private scrollToEnd(): void {
    this.transcript.scrollTop = this.transcript.scrollHeight
    this.jump.hidden = true
  }

  /** The color this player has everywhere: transcript, charts and the review. */
  colorOf(playerId: string): string {
    return this.color(playerId)
  }

  private color(playerId: string): string {
    return this.colors.get(playerId) ?? PLAYER_COLORS[0]
  }

  private showUtterance(id: number): void {
    const utterance = this.utterances.find((u) => u.id === id)
    if (!utterance) return
    this.chartPlayerId = utterance.playerId
    this.selectedId = id
    this.showTab('voice')
  }

  private showTab(tab: Tab): void {
    this.tab = tab
    this.tabs.transcript.setAttribute('aria-selected', String(tab === 'transcript'))
    this.tabs.voice.setAttribute('aria-selected', String(tab === 'voice'))
    this.tabs.round.setAttribute('aria-selected', String(tab === 'round'))
    this.transcript.hidden = tab !== 'transcript'
    this.voiceTab.hidden = tab !== 'voice'
    this.roundTab.hidden = tab !== 'round'
    this.tooltip.hidden = true
    if (tab === 'voice') this.renderVoice()
    else if (!this.jump.hidden) this.jump.hidden = this.following()
  }

  private renderOpen(): void {
    this.panel.hidden = !this.active || !this.open
    this.toggleButton.setAttribute('aria-pressed', String(this.open))
    this.toggleButton.textContent = this.open ? 'Hide talk' : 'Talk'
  }

  private renderEmpty(): void {
    this.empty.hidden = this.log.childElementCount > 0
  }

  /** Which players have said something, and so have something to chart. */
  private speakers(): string[] {
    return [...new Set(this.utterances.map((u) => u.playerId))]
  }

  private renderVoice(): void {
    if (this.tab !== 'voice') return
    const speakers = this.speakers()
    if (!this.chartPlayerId || !speakers.includes(this.chartPlayerId)) {
      this.chartPlayerId = speakers.find((id) => id !== this.selfId) ?? speakers[0] ?? null
    }
    this.players.replaceChildren(...speakers.map((id) => {
      const chip = document.createElement('button')
      chip.type = 'button'
      chip.dataset.player = id
      chip.className = 'talk-player'
      chip.style.setProperty('--player', this.color(id))
      chip.setAttribute('aria-pressed', String(id === this.chartPlayerId))
      const name = this.names.get(id) ?? 'Someone'
      chip.textContent = id === this.selfId ? `${name} (you)` : name
      return chip
    }))

    const playerId = this.chartPlayerId
    if (!playerId) {
      const note = document.createElement('p')
      note.className = 'talk-note'
      note.textContent = 'Nobody has said anything yet.'
      this.charts.replaceChildren(note)
      return
    }
    const theirs = this.utterances.filter((u) => u.playerId === playerId)
    this.charts.replaceChildren(...CUES.map((cue) => {
      const points: ChartPoint[] = theirs
        .flatMap((u) => {
          const reading = u.voice[cue.feature]
          return reading ? [{ id: u.id, reading }] : []
        })
        .slice(-MAX_CHART_POINTS)
      const figure = document.createElement('figure')
      figure.className = 'talk-chart'
      figure.dataset.feature = cue.feature
      const caption = document.createElement('figcaption')
      const title = document.createElement('strong')
      title.textContent = cue.name
      caption.append(title)
      const shown = points.find((p) => p.id === this.selectedId) ?? points.at(-1)
      if (shown) {
        const summary = document.createElement('span')
        const { reading } = shown
        summary.textContent = reading.change === null
          ? `${reading.value}${cue.unit} · learning`
          : `${reading.value}${cue.unit} · ${formatChange(cue, reading.change)} vs usual`
        if (reading.trend === 'higher' || reading.trend === 'lower') summary.className = `cue-${reading.trend}`
        caption.append(summary)
      }
      figure.append(caption)
      if (points.length) {
        const chart = voiceChart(cue, points, this.color(playerId), this.selectedId)
        chart.setAttribute('aria-label', `${cue.name} for ${this.names.get(playerId)}, ` +
          `${points.length} readings, latest ${describeReading(cue, points.at(-1)!.reading)}`)
        figure.append(chart)
      } else {
        const note = document.createElement('p')
        note.className = 'talk-note'
        note.textContent = 'Not measured yet.'
        figure.append(note)
      }
      return figure
    }))
  }

  private hover(event: PointerEvent): void {
    const hit = (event.target as Element).closest<SVGRectElement>('rect.hit')
    const figure = hit?.closest<HTMLElement>('figure')
    const cue = CUES.find((c) => c.feature === figure?.dataset.feature)
    if (!hit || !figure || !cue) {
      this.tooltip.hidden = true
      return
    }
    const theirs = this.utterances
      .filter((u) => u.playerId === this.chartPlayerId && u.voice[cue.feature])
      .slice(-MAX_CHART_POINTS)
    const utterance = theirs[Number(hit.dataset.index)]
    if (!utterance) return
    const quote = document.createElement('q')
    quote.textContent = utterance.text
    const detail = document.createElement('span')
    detail.textContent = `${cue.name}: ${describeReading(cue, utterance.voice[cue.feature]!)}`
    this.tooltip.replaceChildren(quote, detail)
    this.tooltip.hidden = false

    const panel = this.panel.getBoundingClientRect()
    const box = hit.getBoundingClientRect()
    const width = this.tooltip.offsetWidth
    const left = Math.min(
      Math.max(box.left + box.width / 2 - panel.left - width / 2, 8),
      panel.width - width - 8,
    )
    this.tooltip.style.left = `${left}px`
    this.tooltip.style.top = `${figure.getBoundingClientRect().bottom - panel.top + 4}px`
  }
}
