import type {
  GameReviewData, ReviewLine, ReviewMoment, ReviewPlayer, ReviewTurn, ReviewVoicePoint,
} from './protocol.ts'
import { RANK_NAMES } from './protocol.ts'
import { voiceChart, type ChartPoint } from './voiceChart.ts'
import { CUES, describeReading, formatChange, voiceCues } from './voiceCues.ts'

type Tab = 'summary' | 'transcript' | 'voice' | 'moments'

/** Markup for the parts of the recap panel this class fills. */
export const REVIEW_HTML = `
  <div id="review-filter" class="review-filter" role="group" aria-label="Show players"></div>
  <div class="review-tabs" role="tablist">
    <button type="button" role="tab" data-tab="summary" aria-selected="true">Summary</button>
    <button type="button" role="tab" data-tab="transcript" aria-selected="false">Transcript</button>
    <button type="button" role="tab" data-tab="voice" aria-selected="false">Voice</button>
    <button type="button" role="tab" data-tab="moments" aria-selected="false">Suspicious moments</button>
  </div>
`

function element<T extends HTMLElement>(id: string): T {
  return document.getElementById(id) as T
}

function make<K extends keyof HTMLElementTagNameMap>(
  tag: K, className = '', text = '',
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag)
  if (className) node.className = className
  if (text) node.textContent = text
  return node
}

function clock(seconds: number): string {
  const whole = Math.floor(seconds)
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`
}

function verdict(lied: boolean): HTMLSpanElement {
  return make('span', `verdict verdict-${lied ? 'lie' : 'truth'}`, lied ? 'Lie' : 'Truth')
}

/**
 * The end-of-game review: the whole transcript, each player's voice over the
 * game, and the plays that showed warning signs, filtered by player.
 */
export class GameReview {
  private readonly filter = element<HTMLDivElement>('review-filter')
  private readonly panels: Record<Tab, HTMLElement> = {
    summary: element('review-summary'),
    transcript: element('review-transcript'),
    voice: element('review-voice'),
    moments: element('review-moments'),
  }
  private readonly tooltip = element<HTMLDivElement>('review-tooltip')
  private readonly container: HTMLElement
  /** Null shows everyone. */
  private playerId: string | null = null
  private data: GameReviewData | null = null
  private rendered = ''
  private selfId = ''
  private colorOf: (playerId: string) => string = () => 'var(--gold)'
  /** The utterance whose measurements are shown, on the charts and in detail. */
  private selectedId: number | null = null
  /** A suspicious moment being looked at: its turn and everything said in it. */
  private focus: ReviewMoment | null = null

  constructor(container: HTMLElement) {
    this.container = container
    container.querySelector('.review-tabs')!.addEventListener('click', (event) => {
      const tab = (event.target as Element).closest<HTMLElement>('[data-tab]')?.dataset.tab
      if (tab) this.showTab(tab as Tab)
    })
    this.filter.addEventListener('click', (event) => {
      const chip = (event.target as Element).closest<HTMLElement>('[data-player]')
      if (!chip) return
      this.playerId = chip.dataset.player || null
      if (this.focus && this.focus.playerId !== this.playerId) this.focus = null
      this.renderAll()
    })
    this.panels.voice.addEventListener('pointermove', (event) => this.hover(event))
    this.panels.voice.addEventListener('pointerleave', () => { this.tooltip.hidden = true })
    this.panels.voice.addEventListener('click', (event) => this.clickVoice(event))
    this.panels.voice.addEventListener('keydown', (event) => {
      if (event.key !== 'Enter' && event.key !== ' ') return
      const line = (event.target as Element).closest<HTMLElement>('[data-utterance]')
      if (!line) return
      event.preventDefault()
      this.select(Number(line.dataset.utterance), 'charts')
    })
    this.panels.transcript.addEventListener('click', (event) => {
      const line = (event.target as Element).closest<HTMLElement>('[data-utterance]')
      if (line) this.openInVoice(Number(line.dataset.utterance))
    })
    this.panels.moments.addEventListener('click', (event) => {
      const button = (event.target as Element).closest<HTMLElement>('[data-moment]')
      if (button) this.openMoment(Number(button.dataset.moment))
    })
  }

  /** The player chosen in the filter, or null for everyone. */
  get selectedPlayer(): string | null {
    return this.playerId
  }

  /** Call whenever the recap arrives; only re-renders when something changed. */
  show(
    id: string, data: GameReviewData, selfId: string, colorOf: (playerId: string) => string,
  ): void {
    const key = `${id}:${JSON.stringify(data)}`
    if (key === this.rendered) return
    if (!this.rendered.startsWith(`${id}:`)) {
      // A new game: start from the summary, showing everyone.
      this.playerId = null
      this.selectedId = null
      this.focus = null
      this.showTab('summary')
    }
    this.rendered = key
    this.data = data
    this.selfId = selfId
    this.colorOf = colorOf
    this.renderAll()
  }

  private name(playerId: string | null | undefined): string {
    const player = this.data?.players.find((p) => p.id === playerId)
    if (!player) return 'Someone'
    return player.id === this.selfId ? `${player.name} (you)` : player.name
  }

  private shown(players: string[]): boolean {
    return this.playerId === null || players.includes(this.playerId)
  }

  private showTab(tab: Tab): void {
    for (const button of this.container.querySelectorAll<HTMLElement>('.review-tabs [data-tab]')) {
      button.setAttribute('aria-selected', String(button.dataset.tab === tab))
    }
    for (const [name, panel] of Object.entries(this.panels)) panel.hidden = name !== tab
    this.tooltip.hidden = true
    this.panels[tab].scrollTop = 0
  }

  private renderAll(): void {
    if (!this.data) return
    this.renderFilter(this.data.players)
    this.renderSummaryFilter()
    this.renderTranscript()
    this.renderVoice()
    this.renderMoments()
  }

  private renderFilter(players: ReviewPlayer[]): void {
    const chip = (id: string, label: string, color: string | null) => {
      const button = make('button', 'review-chip', label)
      button.type = 'button'
      button.dataset.player = id
      button.setAttribute('aria-pressed', String((this.playerId ?? '') === id))
      if (color) button.style.setProperty('--player', color)
      else button.classList.add('review-chip-all')
      return button
    }
    this.filter.replaceChildren(
      chip('', 'All players', null),
      ...players.map((p) => chip(p.id, this.name(p.id), this.colorOf(p.id))),
    )
  }

  /** The summary's table and tells are written by the HUD; this only hides other players. */
  private renderSummaryFilter(): void {
    const name = this.playerId && this.data?.players.find((p) => p.id === this.playerId)?.name
    for (const row of this.panels.summary.querySelectorAll<HTMLElement>('[data-player]')) {
      row.hidden = !!this.playerId && row.dataset.player !== this.playerId
    }
    for (const tell of this.panels.summary.querySelectorAll<HTMLElement>('#recap-tells li')) {
      tell.hidden = !!name && !tell.textContent?.startsWith(name)
    }
  }

  private renderTranscript(): void {
    const data = this.data!
    const sections = data.rounds.flatMap((round) => {
      const lines = round.lines.filter((line) => this.shown(line.players))
      if (!lines.length) return []
      const section = make('section', 'review-round')
      const heading = make('h3', '', `Round ${round.round}`)
      if (round.tableRank) heading.append(make('span', 'rank-chip', `${RANK_NAMES[round.tableRank]}s`))
      const list = make('ol', 'review-lines')
      list.append(...lines.map((line) => this.transcriptLine(line)))
      section.append(heading, list)
      return [section]
    })
    const note = make('p', 'review-note',
      'Words only appear for players who chose to save their transcript. ' +
      'Coloured chips show where someone spoke noticeably differently from their usual voice.')
    this.panels.transcript.replaceChildren(
      ...(sections.length ? sections : [make('p', 'review-empty', 'Nothing to show for this player.')]),
      note,
    )
  }

  private transcriptLine(line: ReviewLine): HTMLLIElement {
    const item = make('li', `review-line line-${line.kind}`)
    item.append(make('time', '', clock(line.t)))
    const body = make('span', 'review-line-body')
    if (line.kind === 'speech' && line.playerId && line.voice && line.id !== undefined) {
      item.dataset.utterance = String(line.id)
      item.classList.add('linkable')
      item.title = 'Show on the voice graphs'
    }
    if (line.kind === 'speech' && line.playerId) {
      const speaker = make('strong', 'review-speaker', this.name(line.playerId))
      speaker.style.setProperty('--player', this.colorOf(line.playerId))
      body.append(speaker, ` ${line.text}`)
      const cues = line.voice ? voiceCues(line.voice) : null
      if (cues) body.append(' ', cues)
    } else {
      body.textContent = line.text
      if (line.kind === 'play' && line.lied !== undefined) body.append(' ', verdict(line.lied))
    }
    item.append(body)
    return item
  }

  private voicePoints(playerId: string): ReviewVoicePoint[] {
    return this.data?.voice[playerId] ?? []
  }

  private pointById(id: number | null): (ReviewVoicePoint & { playerId: string }) | null {
    if (id === null || !this.data) return null
    for (const [playerId, points] of Object.entries(this.data.voice)) {
      const point = points.find((p) => p.id === id)
      if (point) return { ...point, playerId }
    }
    return null
  }

  /** Points to mark on the charts: the selection, and the turn being looked at. */
  private marked(): Set<number> {
    return new Set([...(this.focus?.utteranceIds ?? []), ...(this.selectedId === null ? [] : [this.selectedId])])
  }

  /** Shows an utterance's measurements, then brings its line or its charts into view. */
  private select(id: number, reveal: 'lines' | 'charts' | null): void {
    this.selectedId = id
    if (this.focus && !this.focus.utteranceIds.includes(id)) this.focus = null
    this.renderVoice()
    if (!reveal) return
    const panel = this.panels.voice
    if (reveal === 'lines') {
      panel.querySelector(`.review-voice-lines [data-utterance="${id}"]`)
        ?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
    } else if (this.playerId !== null) {
      // One player: the details sit right above their graphs.
      panel.querySelector('.review-voice-side')?.scrollTo({ top: 0, behavior: 'smooth' })
    } else {
      const player = this.pointById(id)?.playerId
      panel.querySelector(`.review-voice-player[data-player="${player}"]`)
        ?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
    }
  }

  /** From the transcript tab: the same line, on the voice tab. */
  private openInVoice(id: number): void {
    this.focus = null
    this.showTab('voice')
    this.select(id, 'lines')
  }

  /** From a suspicious moment: its player, its turn, and what was said in it. */
  private openMoment(index: number): void {
    const moment = this.data?.moments[index]
    if (!moment) return
    this.playerId = moment.playerId
    this.focus = moment
    this.selectedId = moment.utteranceIds[0] ?? null
    this.showTab('voice')
    this.renderAll()
    this.panels.voice.querySelector('.review-voice-lines .in-window')
      ?.scrollIntoView({ block: 'center' })
  }

  private clickVoice(event: MouseEvent): void {
    const target = event.target as Element
    const hit = target.closest<SVGRectElement>('rect.hit')
    const figure = hit?.closest<HTMLElement>('figure')
    if (hit && figure) {
      const cue = CUES.find((c) => c.feature === figure.dataset.feature)
      const measured = this.voicePoints(figure.dataset.player!)
        .filter((point) => cue && point.voice[cue.feature])
      const point = measured[Number(hit.dataset.index)]
      if (point) this.select(point.id, 'lines')
      return
    }
    const line = target.closest<HTMLElement>('[data-utterance]')
    if (line) this.select(Number(line.dataset.utterance), 'charts')
    if (target.closest('[data-clear-focus]')) {
      this.focus = null
      this.selectedId = null
      this.renderVoice()
    }
  }

  private inWindow(line: ReviewLine, round: number): boolean {
    const focus = this.focus
    return !!focus && focus.round === round && line.t >= focus.window[0] && line.t <= focus.window[1]
  }

  /** The transcript beside the charts: what was said, and the plays it was said around. */
  private renderVoiceLines(): HTMLElement {
    const list = make('div', 'review-voice-lines')
    for (const round of this.data!.rounds) {
      const lines = round.lines.filter((line) =>
        (line.kind === 'speech' || line.kind === 'play' || line.kind === 'call') && this.shown(line.players))
      if (!lines.length) continue
      const heading = make('h4', '', `Round ${round.round}`)
      if (round.tableRank) heading.append(make('span', 'rank-chip', `${RANK_NAMES[round.tableRank]}s`))
      const items = make('ol', 'review-lines')
      items.append(...lines.map((line) => {
        const item = this.transcriptLine(line)
        item.classList.toggle('in-window', this.inWindow(line, round.round))
        if (line.id !== undefined && line.voice) {
          item.tabIndex = 0
          item.title = 'Show what was measured'
          item.classList.toggle('selected', line.id === this.selectedId)
        } else if (line.kind === 'speech') {
          item.classList.add('unmeasured')
          item.title = 'Not measured'
        }
        return item
      }))
      list.append(heading, items)
    }
    if (!list.childElementCount) {
      list.append(make('p', 'review-empty', 'Nothing was said.'))
    }
    return list
  }

  private turnText(turn: ReviewTurn | null): string {
    if (!turn) return 'Said on someone else\'s turn, so it isn\'t used for warning signs.'
    if (turn.auto) return 'Said on a turn the timer played, so it isn\'t used for warning signs.'
    return `Counted toward their play at ${clock(turn.played)}, which was ` +
      `${turn.lied ? 'a lie' : 'honest'}. That turn ran ${clock(turn.start)}–${clock(turn.played)}.`
  }

  /** Exactly what was measured for the selected line, and what counted as unusual. */
  private renderDetail(): HTMLElement {
    const box = make('div', 'review-detail')
    box.id = 'review-voice-detail'
    const focus = this.focus
    if (focus) {
      const head = make('div', 'review-detail-focus')
      head.append(make('strong', '', `Looking at ${this.name(focus.playerId)}'s play in round ` +
        `${focus.round}`), verdict(focus.lied))
      const clear = make('button', 'review-detail-clear', 'Clear')
      clear.type = 'button'
      clear.dataset.clearFocus = ''
      head.append(clear)
      box.append(head, make('p', 'review-detail-turn',
        `Warning signs were judged from ${clock(focus.window[0])}–${clock(focus.window[1])}: ` +
        `${focus.utteranceIds.length} ${focus.utteranceIds.length === 1 ? 'thing' : 'things'} ` +
        'they said, marked on the graphs and the transcript.'))
      const signals = make('div', 'review-signals')
      signals.append(...focus.signals.map((signal) =>
        make('span', `review-signal signal-${signal.kind}`, signal.text)))
      box.append(signals)
    }
    const point = this.pointById(this.selectedId)
    if (!point) {
      if (!focus) {
        box.append(make('p', 'review-detail-hint',
          'Click a line or a point on a graph to see exactly what was measured.'))
      }
      return box
    }
    const quote = make('q', 'review-detail-quote', point.text)
    const speaker = make('span', 'review-speaker', this.name(point.playerId))
    speaker.style.setProperty('--player', this.colorOf(point.playerId))
    const meta = make('p', 'review-detail-meta')
    meta.append(speaker, ` · Round ${point.round}, ${clock(point.t)}`)
    const table = make('table', 'review-measures')
    for (const cue of CUES) {
      const reading = point.voice[cue.feature]
      const row = make('tr')
      row.append(make('th', '', cue.name))
      if (!reading) {
        row.append(make('td', '', '—'), make('td', 'measure-note', 'Not measured'))
      } else {
        const unusual = reading.trend === 'higher' || reading.trend === 'lower'
        row.append(make('td', '', `${reading.value}${cue.unit}`))
        const note = make('td', `measure-note${unusual ? ` cue-${reading.trend}` : ''}`)
        if (reading.change === null) {
          note.textContent = 'Still learning their usual voice'
        } else {
          const usual = Math.round(cue.usual(reading.value, reading.change) * 10) / 10
          note.textContent = `${formatChange(cue, reading.change)} vs usual ${usual}${cue.unit}` +
            (unusual ? ` · ${reading.trend === 'higher' ? cue.higher : cue.lower}` : ' · within normal')
        }
        row.append(note)
      }
      table.append(row)
    }
    const fillers = make('tr')
    fillers.append(make('th', '', 'Fillers'), make('td', '', String(point.voice.fillers)),
      make('td', `measure-note${point.voice.fillers ? ' cue-filler' : ''}`,
        point.voice.fillers ? 'Said “um” or “uh”' : 'None'))
    table.append(fillers)
    box.append(quote, meta, table, make('p', 'review-detail-turn', this.turnText(point.turn)))
    return box
  }

  private renderVoice(): void {
    const data = this.data!
    const panel = this.panels.voice
    const oldLines = panel.querySelector('.review-voice-lines')?.scrollTop ?? 0
    const oldSide = panel.querySelector('.review-voice-side')?.scrollTop ?? 0
    const marked = this.marked()
    const players = data.players.filter((p) => this.shown([p.id]))
    const legend = make('p', 'review-legend')
    legend.innerHTML =
      '<span class="key-line"></span>what they said ' +
      '<span class="key-usual"></span>their usual ' +
      '<span class="key-band"></span>normal range ' +
      '<span class="key-lie"></span>said while lying'
    const sections = players.map((player) => {
      const section = make('section', 'review-voice-player')
      section.dataset.player = player.id
      section.style.setProperty('--player', this.colorOf(player.id))
      const said = this.voicePoints(player.id)
      const heading = make('h3', 'review-voice-name', this.name(player.id))
      const lying = said.filter((p) => p.lying).length
      heading.append(make('span', 'review-voice-count', said.length
        ? `${said.length} things said · ${lying} while lying`
        : 'No voice data'))
      section.append(heading)
      if (!said.length) {
        section.append(make('p', 'review-note',
          'Only measured for players who chose to save their transcript.'))
        return section
      }
      const grid = make('div', 'review-charts')
      grid.append(...CUES.map((cue) => {
        const points: ChartPoint[] = said.flatMap((point) => {
          const reading = point.voice[cue.feature]
          return reading ? [{ id: point.id, reading, lying: point.lying === true }] : []
        })
        const figure = make('figure', 'review-chart')
        figure.dataset.feature = cue.feature
        figure.dataset.player = player.id
        figure.append(make('figcaption', '', cue.name))
        if (points.length) {
          const chart = voiceChart(cue, points, this.colorOf(player.id), this.selectedId, marked)
          chart.setAttribute('aria-label',
            `${cue.name} for ${player.name}, ${points.length} readings`)
          figure.append(chart)
        } else {
          figure.append(make('p', 'review-note', 'Not measured.'))
        }
        return figure
      }))
      section.append(grid)
      return section
    })
    const side = make('div', 'review-voice-side')
    side.append(this.renderDetail(), legend, ...sections, make('p', 'review-note',
      'Each point is one thing they said, in order. Points outside the shaded range ' +
      'are a noticeable change from how they usually speak. A change is a hint, not proof of a lie.'))
    const layout = make('div', 'review-voice-layout')
    layout.append(this.renderVoiceLines(), side)
    panel.classList.toggle('single', this.playerId !== null)
    panel.replaceChildren(layout)
    panel.querySelector('.review-voice-lines')!.scrollTop = oldLines
    side.scrollTop = oldSide
  }

  private hover(event: PointerEvent): void {
    const hit = (event.target as Element).closest<SVGRectElement>('rect.hit')
    const figure = hit?.closest<HTMLElement>('figure')
    const cue = CUES.find((c) => c.feature === figure?.dataset.feature)
    for (const line of this.panels.voice.querySelectorAll('.review-voice-lines .hovered')) {
      line.classList.remove('hovered')
    }
    if (!hit || !figure || !cue) {
      this.tooltip.hidden = true
      return
    }
    const measured = this.voicePoints(figure.dataset.player!)
      .filter((point) => point.voice[cue.feature])
    const point = measured[Number(hit.dataset.index)]
    if (!point) return
    // The line it came from lights up too, so points and words can be matched.
    this.panels.voice.querySelector(`.review-voice-lines [data-utterance="${point.id}"]`)
      ?.classList.add('hovered')
    const quote = make('q', '', point.text)
    const detail = make('span', '',
      `Round ${point.round}, ${clock(point.t)} · ${cue.name}: ` +
      `${describeReading(cue, point.voice[cue.feature]!)}` +
      (point.lying ? ' · said while lying' : point.lying === false ? ' · said while honest' : '') +
      ' · click to select')
    this.tooltip.replaceChildren(quote, detail)
    this.tooltip.hidden = false
    const panel = this.container.getBoundingClientRect()
    const box = hit.getBoundingClientRect()
    const width = this.tooltip.offsetWidth
    const left = Math.min(
      Math.max(box.left + box.width / 2 - panel.left - width / 2, 8), panel.width - width - 8,
    )
    this.tooltip.style.left = `${left}px`
    this.tooltip.style.top = `${figure.getBoundingClientRect().bottom - panel.top + 4}px`
  }

  private renderMoments(): void {
    const data = this.data!
    const players = data.players.filter((p) => this.shown([p.id]) && p.plays > 0)
    const scores = make('div', 'review-scores')
    scores.append(...players.map((player) => {
      const card = make('div', 'review-score')
      card.style.setProperty('--player', this.colorOf(player.id))
      card.append(make('strong', '', this.name(player.id)))
      const missed = player.lies - player.flaggedLies
      card.append(make('span', '', player.flagged
        ? `${player.flaggedLies} of ${player.flagged} flagged plays were lies`
        : 'No plays flagged'))
      card.append(make('span', 'review-score-detail',
        `${player.lies} ${player.lies === 1 ? 'lie' : 'lies'} in ${player.plays} plays` +
        (missed ? ` · ${missed} with no warning signs` : '')))
      return card
    }))

    const moments = data.moments.filter((m) => this.shown([m.playerId]))
    const list = make('ol', 'review-moments')
    list.append(...moments.map((moment) => this.momentCard(moment)))
    const noVoice = !data.players.some((p) => p.hasVoice)
    this.panels.moments.replaceChildren(
      scores,
      moments.length ? list : make('p', 'review-empty', 'No plays showed warning signs.'),
      make('p', 'review-note',
        'A play is flagged when the player spoke noticeably differently from their usual voice, ' +
        'said “um” or “uh”, took much longer than usual, or the table was shown a speech alert about it. ' +
        'These are hints compared with each player’s own habits, not proof.' +
        (noVoice ? ' Voice signs need players to save their transcript.' : '')),
    )
  }

  private momentCard(moment: ReviewMoment): HTMLLIElement {
    const card = make('li', `review-moment moment-${moment.lied ? 'lie' : 'truth'}`)
    card.style.setProperty('--player', this.colorOf(moment.playerId))
    const header = make('div', 'review-moment-head')
    header.append(
      make('span', 'review-moment-when', `Round ${moment.round} · ${clock(moment.t)}`),
      make('strong', '', moment.text.replace(
        this.data!.players.find((p) => p.id === moment.playerId)?.name ?? '', this.name(moment.playerId),
      )),
      verdict(moment.lied),
    )
    const outcome = make('p', 'review-moment-outcome',
      `Played ${moment.ranks.map((rank) => RANK_NAMES[rank]).join(', ')}. ` +
      (moment.callerId ? `Called by ${this.name(moment.callerId)}.` : 'Nobody called it.'))
    const signals = make('div', 'review-signals')
    signals.append(...moment.signals.map((signal) =>
      make('span', `review-signal signal-${signal.kind}`, signal.text)))
    card.append(header, outcome, signals)
    for (const quote of moment.quotes) card.append(make('q', 'review-quote', quote))
    const looked = make('div', 'review-moment-looked')
    const said = moment.utteranceIds.length
    looked.append(make('span', '', `Judged from ${clock(moment.window[0])}–${clock(moment.window[1])} ` +
      `of round ${moment.round} · ${said} ${said === 1 ? 'thing' : 'things'} said`))
    if (said && moment.utteranceIds.some((id) => this.pointById(id))) {
      const button = make('button', 'review-moment-open', 'Show on voice graphs')
      button.type = 'button'
      button.dataset.moment = String(this.data!.moments.indexOf(moment))
      looked.append(button)
    }
    card.append(looked)
    return card
  }
}
