export interface PeerInfo {
  id: string
  name: string
}

export type Rank = 'Q' | 'K' | 'A' | 'J'

export interface Card {
  id: number
  rank: Rank
}

export interface SeatedPlayer extends PeerInfo {
  alive: boolean
  cards: number
  shots: number
}

export interface GameView {
  phase: 'playing' | 'reveal' | 'roulette' | 'shot' | 'over'
  round: number
  tableRank: Rank
  currentPlayerId: string | null
  hand: Card[]
  players: SeatedPlayer[]
  lastPlay: { playerId: string; count: number; seq: number } | null
  canCall: boolean
  mustCall: boolean
  reveal: {
    callerId: string
    accusedId: string
    ranks: Rank[]
    lied: boolean
    loserId: string
  } | null
  shot: { playerId: string; fired: boolean } | null
  winnerId: string | null
  /** How many chambers are loaded, and whether it is spun before each pull. */
  revolver: { loaded: number; spin: boolean }
}

/** What the host can change between games. */
export interface Rules {
  bullets: number
  spin: boolean
  handSize: number
  jokers: number
  turnSeconds: number
}

export interface PlayerRecap extends PeerInfo {
  outcome: 'won' | 'shot' | 'left' | 'survived'
  plays: number
  lies: number
  caught: number
  calls: number
  correctCalls: number
  pulls: number
}

export interface AiSummary {
  /** `off` means not everyone at the table opted in. */
  status: 'pending' | 'ready' | 'failed' | 'off'
  text?: string
}

export interface Recap {
  id: string
  rounds: number
  winnerId: string | null
  players: PlayerRecap[]
  highlights: { title: string; text: string }[]
  tells: string[]
  ai: AiSummary | null
  /** The whole game played back, revealing every play. */
  review: GameReviewData
}

/** The turn an utterance was judged as part of. Times are seconds into the round. */
export interface ReviewTurn {
  round: number
  start: number
  played: number
  lied: boolean
  auto: boolean
}

export interface ReviewLine {
  /** Seconds since the round started. */
  t: number
  kind: 'speech' | 'play' | 'call' | 'shot' | 'event'
  /** Everyone the line is about, for filtering by player. */
  players: string[]
  text: string
  playerId?: string
  /** For plays and calls: whether the play was a lie. */
  lied?: boolean
  /** For speech: how it was said, if the speaker saved their transcript. */
  voice?: VoiceReadings | null
  /** For speech: links the line to its points on the voice charts. */
  id?: number
  /** For speech: the speaker's own turn it counted toward, if any. */
  turn?: ReviewTurn | null
}

export interface ReviewVoicePoint {
  id: number
  round: number
  t: number
  turn: ReviewTurn | null
  text: string
  voice: VoiceReadings
  /** Whether it was said during the speaker's own turn while lying; null off their turn. */
  lying: boolean | null
}

export interface ReviewSignal {
  kind: 'voice' | 'filler' | 'time' | 'ai'
  feature?: VoiceFeature
  text: string
}

export interface ReviewMoment {
  round: number
  t: number
  playerId: string
  text: string
  ranks: Rank[]
  lied: boolean
  callerId: string | null
  signals: ReviewSignal[]
  quotes: string[]
  /** The stretch of the round the warning signs were judged from, in seconds. */
  window: [number, number]
  /** Everything the player said in that stretch. */
  utteranceIds: number[]
}

export interface ReviewPlayer extends PeerInfo {
  hasVoice: boolean
  plays: number
  lies: number
  flagged: number
  flaggedLies: number
}

export interface GameReviewData {
  players: ReviewPlayer[]
  rounds: { round: number; tableRank: Rank | null; lines: ReviewLine[] }[]
  voice: Record<string, ReviewVoicePoint[]>
  moments: ReviewMoment[]
}

export interface RoomState {
  type: 'state'
  version: number
  players: PeerInfo[]
  gameId: string | null
  game: GameView | null
  secondsLeft: number | null
  playReference: PlayReference | null
  recap: Recap | null
  /** The last finished round, as the whole table saw and heard it. */
  roundTranscript: RoundTranscript | null
  /** Whoever has been at the table longest; only they can change the rules. */
  hostId: string | null
  rules: Rules
}

export interface RoundTranscriptLine {
  /** Seconds since the round started. */
  t: number
  kind: 'speech' | 'event'
  playerId?: string
  name?: string
  text: string
}

export interface RoundTranscript {
  gameId: string
  round: number
  tableRank: Rank | null
  lines: RoundTranscriptLine[]
}

/** One measurement that was more than 50% from the speaker's usual value. */
export interface SpeechAnomaly {
  metric: VoiceFeature
  direction: 'up' | 'down'
  /** How far from the usual value, in percent, rounded. */
  percent: number
  value: number | null
  usual: number | null
  unit: string
  /** e.g. "Pace 53% faster than usual". */
  text: string
}

/** The play that can currently be called. */
export interface PlayReference {
  gameId: string
  round: number
  playSeq: number
  playerId: string
  playerName: string
}

/**
 * Something a player said was more than 50% off their usual voice. Sent again
 * with Gemini's possible reasons once they arrive. It never says whether anyone lied.
 */
export interface SpeechAlert {
  type: 'speech-alert'
  id: number
  playerId: string
  playerName: string
  anomalies: SpeechAnomaly[]
  analysisStatus: 'pending' | 'ready' | 'unavailable'
  analysis?: string
}

/** One measurement of an utterance, compared with the speaker's usual voice. */
export interface VoiceReading {
  value: number
  /** Null while the server is still learning the speaker's voice. */
  change: number | null
  trend: 'calibrating' | 'higher' | 'lower' | 'steady'
}

export type VoiceFeature = 'pitch' | 'speed' | 'volume' | 'pauses'

/** A reading is null when that feature could not be measured. */
export type VoiceReadings = Record<VoiceFeature, VoiceReading | null> & {
  /** How many times the speaker said "um" or similar. */
  fillers: number
}

export type SignalData =
  | { description: RTCSessionDescriptionInit }
  | { candidate: RTCIceCandidateInit }

export type ServerMessage =
  | { type: 'welcome'; id: string; peers: PeerInfo[] }
  | { type: 'peer-joined'; peer: PeerInfo }
  | { type: 'peer-left'; id: string }
  | { type: 'signal'; from: string; data: SignalData }
  | { type: 'error'; message: string }
  | {
      type: 'caption'
      playerId: string
      name: string
      text: string
      voice: VoiceReadings
    }
  | SpeechAlert
  | RoomState

export type ClientMessage =
  | { type: 'signal'; to: string; data: SignalData }
  | { type: 'start' }
  | { type: 'play'; cards: number[] }
  | { type: 'call' }
  | { type: 'rules'; rules: Partial<Rules> }
  /** `volume` is how loudly the player spoke in dBFS, if it could be measured. */
  | { type: 'speech-end'; volume: number | null }
  | { type: 'caption-preference'; enabled: boolean }
  | { type: 'speech-start'; gameId: string; round: number; previousPlaySeq: number | null }

export const REVOLVER_CHAMBERS = 6
export const RANK_NAMES: Record<Rank, string> = {
  Q: 'Queen',
  K: 'King',
  A: 'Ace',
  J: 'Joker',
}
