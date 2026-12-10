<p align="center">
  <img src="docs/assets/img/logo.svg" alt="Liar's Table logo" width="112">
</p>

<h1 align="center">Liar's Table</h1>

<p align="center">
  A 3D bluffing game for 2–4 players with live voice chat, inspired by Liar's Bar.
</p>

<br>

## How to play

Each round everyone is dealt 5 cards and a table card is announced: Queen, King
or Ace. On your turn, either:

- **Play 1–3 cards** face down, claiming they all match the table card.
- **Call Liar** on the previous player, which reveals what they played.

Jokers always count as honest. If any revealed card doesn't match, the player
who played them loses; otherwise the player who called loses. The loser points
their own revolver at their head and pulls the trigger. It has one bullet in six
chambers and keeps its position between rounds, so the odds get worse with every
pull. The last player alive wins.

The first player at a table is the host (the next one takes over if they
leave). Between games the host can change the **Table rules** in the lobby:
1–5 bullets in each gun, spinning the cylinder before every pull (the odds then
stay the same instead of getting worse), turn time, cards per hand and jokers in
the deck. Everyone sees the rules; a hand size the deck can't deal to everyone
is refused when dealing.

Turns last 30 seconds, after which a random card is played for you. If everyone
else is out of cards you must call. Leaving the table forfeits the game.

Before you sit down, **Settings** lets you pick a microphone, set the volume of
other players and of game sounds, start muted, switch captions, and choose what
is shared with AI. They're remembered in your browser.

**Controls:** click cards or press 1–5 to select them, Enter to play, L to call,
M to mute, C to toggle captions, T to show or hide the talk panel, and move the pointer to look around.

## Running it

You need [uv](https://docs.astral.sh/uv/) with Python 3.12 or newer, and
[Node.js](https://nodejs.org/). Run the server and the frontend in separate
terminals.

1. Start the game server. It listens on port 8000, and the first start downloads
   the captions model (about 140 MB):

   ```bash
   cd backend && uv run main.py
   ```

2. Start the frontend:

   ```bash
   cd frontend && npm install && npm run dev
   ```

3. Open http://localhost:5173 and allow microphone access. Without a microphone
   you can still play and listen.

4. Get at least 2 players to enter the same table name, then press **Deal**. To
   try it alone, use two browser tabs. Wear headphones, or the tabs will echo.

Restart the server after changing backend code, then reload the browser tabs. The
frontend updates by itself.

To run the backend tests:

```bash
cd backend && uv run pytest
```

## How it works

- `backend/game.py` holds the rules and every secret. Each browser only receives
  its own hand, so nobody can cheat by reading network traffic.
- `backend/main.py` runs rooms and phase timers, and relays WebRTC signaling.
- `backend/game_log.py` records each game and saves round transcripts, and `backend/recap.py` sums it up.
  `backend/ai_summary.py` asks Claude for a written summary, if everyone agreed.
- `frontend/src/scene/` is the Three.js bar, built entirely in code with no
  external assets.
- `frontend/src/voice.ts` is peer-to-peer WebRTC audio, which never passes
  through the server. `frontend/src/captions.ts` separately sends speech to
  `backend/captions.py` to be transcribed.

## Captions

Speech is captioned live with [faster-whisper](https://github.com/SYSTRAN/faster-whisper),
running on the game server's CPU. The first server start downloads the model
(about 140 MB). Set `WHISPER_MODEL` to change it, e.g. `small.en` for better
accuracy or `base` for languages other than English.

Each browser only sends audio while its player is talking, and never while
muted. The server transcribes it and sends the text to the table. It never keeps
the audio, and only keeps the text for players who opt in (see below). Pressing C or the Captions button hides captions and stops
sending your speech.

## Pitch

Captions appear in the talk panel on the right, a transcript you can scroll back
through, with plays, calls and shots slotted in between. Each line has a chip for
anything that changed noticeably from the speaker's usual voice, such as
`▲ Higher pitch +2 st`. The panel's Voice tab charts each player's pitch, pace,
volume and pauses over the game, against a dashed line for their usual voice and
a shaded band for its normal range. Click a transcript line to see it on the
charts. `backend/voice_features.py` measures the median
pitch of each utterance with [Praat](https://parselmouth.readthedocs.io/) and
compares it, in semitones, with everything that player has said since joining.
The first 5 utterances only build that baseline, so they show as calibrating.
Only speech that Whisper found words in counts, and turning captions off stops
pitch too. A change in pitch is a hint, not proof of a lie.

## Speech alerts

The Settings screen (from the main menu or the in-game Settings button) lets
each player opt in to **Speech alerts**, independently of captions, saving
transcripts, and the Claude recap. There is no live guess about whether a play
is a lie.

For an opted-in speaker, everything the server transcribes (all their speech
with captions on, only their own turns with captions off) is compared with their
own earlier utterances (at least five). If pitch, pace, volume or the
share of the speech spent pausing is **more than 25% above or below** their usual
value, opted-in players see a large speech alert at the lower left for 20 seconds: which measurement
changed, by how much, and the actual numbers. The check itself is plain
arithmetic in `backend/speech_alerts.py`. Pitch is compared as frequency and
volume as loudness (amplitude), so 25% is about 3.9 semitones up or 5 down for
pitch and about 1.9 dB up or 2.5 dB down for volume. Pauses can't be compared
for a player whose usual is no pauses at all. Ordinary speech and unclear
transcripts raise no alert.

Only when there is an alert, that utterance's transcript and the changed
measurements go to Gemini, which names one likely ordinary emotion or state in
a short phrase ("Excited", "Thinking aloud", "Hesitant" and so on). It is never
given the cards or the table rank, and a reply that talks about lying is
discarded. Without Gemini the alert still shows the numbers and says the
analysis is unavailable.

Set `GEMINI_API_KEY` in the backend process environment before running
`uv run --locked main.py`. Set `GEMINI_MODEL` to override the default
`gemini-3.5-flash-lite`. Run `uv run --locked probe_gemini.py` from `backend/`
to list models that support `generateContent` and try the configured model
with a synthetic alert. The game log records a `speech-alert` event with the
metrics and their direction (and the play it led up to, if said on the speaker's turn), but not the analysis, which may quote speech.
Review the Gemini service's data terms before sending real player speech.

## Game logs

Each game is written to `backend/logs/` as one JSON Lines file, ignored by git.
Set `GAME_LOG_DIR` to save them elsewhere. Every line has `t`, the seconds since
the game started, and `event`. Speech is written once it has been transcribed, so
sort by `t` to read a game in order.

| Event | What it records |
|---|---|
| `log-start` | Room and start time |
| `game-start` | Player ids and names |
| `round-start` | Table card, who goes first, every hand dealt |
| `play` | Cards played, whether it was a lie, cards left, who is next |
| `call` | Who called whom, the cards, who lost, whether the call was forced |
| `shot` | Who pulled the trigger, whether it fired, which pull it was |
| `speech` | What a player said, when it ended, and `voice`: how it compared with their usual voice, for players who opted in |
| `player-left`, `game-over` | Who left, and who won |

`play` and `call` also have `auto`, which is true when the turn timer made the
move. Speech is only saved during a game, and only for players who tick the box
when joining. Speech times are estimates based on when the audio reached the
server. To delete a game's data, delete its file and its transcript folder.

### Round transcripts

When each round ends, a readable transcript of it is saved beside the log, in a
folder with the same name as the log file, e.g.
`logs/20261116T055957Z-lobby-5aa73e2c/round-01.txt`. It interleaves what players
said with the plays, calls and trigger pulls, in time order:

```
[00:08.2] jeff: It's kind of inaccurate, but it's...
[00:09.8] -- jeff plays 2 cards (Q K, lie), 3 left
[00:12.8] -- john calls liar on jeff: Q K, jeff lied. jeff loses.
```

Speech belongs to the round in which the player started talking, so anything
said between a shot and the next deal goes in the round that just ended. If a
transcription finishes after its round has been saved, the file is rewritten to
include it. As with the log, only players who opted in to saving speech appear.
`backend/transcript.py` builds the text.

Players also see a transcript of each round in game: when a round ends, the
Talk panel opens on its **Last round** tab. This version
only shows what the table already knew: how many cards each play had, what a
call revealed, the trigger pulls, and the words of players who chose to save
their transcript. Plays nobody called stay secret.

## Post-game recap

When a game ends, `backend/recap.py` turns its events into stats for everyone who
played: lies told and caught, calls, trigger pulls and a few awards. Moves made by
the turn timer and forced calls don't count.

It also points out differences between a player's lies and honest plays, in
thinking time and, if they opted in to saving speech, in words per turn. These
need at least 2 examples of each and a clear gap, but one game is very little
data, so treat them as a talking point rather than evidence of a real tell.

### Game review

The recap is a full review of the game, with a filter at the top to show
everyone or one player:

- **Summary**: the stats above.
- **Transcript**: the whole game round by round, including whether every play
  was a lie, since the game is over.
- **Voice**: each player's pitch, pace, volume and pauses over the game, against
  their usual voice. Points ringed in red were said while that player was lying.
- **Suspicious moments**: plays with warning signs, and whether each was a lie.
  A play is flagged if, during that turn, the player's voice changed noticeably,
  they said "um" or "uh", they took at least 1.5× (and 4 seconds more than)
  their usual time, or the table was shown a speech alert about it. Each player gets a
  count of how many flagged plays were lies.

The Voice tab puts the transcript beside the graphs. Click a line, or a point
on a graph, to light up the other and see exactly what was measured for it:
each reading against the speaker's usual, which ones counted as unusual, and
which turn it was counted toward (only what a player says on their own turn,
up to 2 seconds after playing, is used for warning signs). Clicking a line in
the Transcript tab does the same. On a suspicious moment, **Show on voice
graphs** marks the stretch of the turn it was judged from and every point in it.

Voice and words only cover players who opted in to saving speech.
`backend/review.py` builds it from the game log.

### Claude's take

If every player ticks **Send the finished game to Claude** when joining, the
server also asks Claude for a short written summary of the game: the turning
points, and one thing each player could try next time. It appears at the bottom
of the recap a few seconds after the stats. If anyone at the table didn't tick
the box, nothing is sent.

`backend/ai_summary.py` turns the game's events into plain English and pipes them
into the Claude Code CLI (`claude -p`) with every tool turned off, so Claude can
only read the game and reply with text. What it sees is everything in the game
log: all hands, every play, and the saved words of players who opted in to
saving speech, each with a note on how it compared with their usual voice. It
also gets what the game review found: the plays with warning signs and whether
they were lies, how often each player's signs matched their lies, and timing
patterns. It's told these are hints from one game, not proof. This goes to Anthropic, and each summary uses some of the host's
Claude usage.

To turn it on, the person running the server needs
[Claude Code](https://claude.com/claude-code) installed and signed in. Run
`claude` once in a terminal and sign in (or set `ANTHROPIC_API_KEY`), then start
the server from that terminal. Without it, the recap says why there is no
summary, and everything else still works. Optional settings:

| Variable | Default | Meaning |
| --- | --- | --- |
| `CLAUDE_BIN` | `claude` | Path to the Claude Code CLI |
| `CLAUDE_SUMMARY_MODEL` | `sonnet` | Model to use |
| `CLAUDE_SUMMARY_TIMEOUT` | `120` | Seconds to wait before giving up |

## Playing across machines

Browsers only allow microphone access on `localhost` or HTTPS, so playing across
machines requires serving the app over HTTPS, and the server only listens on
`127.0.0.1` until you change that in `backend/main.py`. Players on restrictive
networks also need a TURN server, set as JSON in `VITE_ICE_SERVERS`, e.g.
`[{"urls":"turn:turn.example.com:3478","username":"u","credential":"p"}]`.
