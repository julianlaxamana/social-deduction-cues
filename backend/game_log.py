"""Records what happens in each game, for analyzing it afterwards.

Each game gets one JSON Lines file, plus a folder of the same name holding a
readable transcript of each round once it ends (see transcript.py). Every line
has `t`, the seconds since the game started, and `event`. Speech is written once
it has been transcribed, which can be after later events, so sort by `t` to read
a game in order. Audio is never written, and speech is only written for players
who opted in.
"""

import json
import logging
import os
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import TYPE_CHECKING
from uuid import uuid4

from transcript import public_round, render_round, round_of

if TYPE_CHECKING:
    from gemini_judgment import Judgment

logger = logging.getLogger(__name__)

LOG_DIR = Path(os.environ.get("GAME_LOG_DIR", Path(__file__).parent / "logs"))


class GameLog:
    def __init__(self, room_id: str) -> None:
        started = datetime.now(timezone.utc)
        stamp = started.strftime("%Y%m%dT%H%M%SZ")
        self.id = uuid4().hex
        self.path = LOG_DIR / f"{stamp}-{room_id}-{self.id[:8]}.jsonl"
        self.transcript_dir = self.path.with_suffix("")
        self.round_starts: list[tuple[int, float]] = []
        # Rounds whose transcript has been saved. Speech that is transcribed
        # after its round ended rewrites that round's file.
        self.ended_rounds: set[int] = set()
        self.started = time.monotonic()
        # Also kept in memory, so a recap works even if the file can't be written.
        self.events: list[dict] = []
        # Explanations may quote speech. Keep them out of the JSONL log.
        self.judgments: dict[int, Judgment] = {}
        self.write("log-start", room=room_id, startedAt=started.isoformat())

    def now(self) -> float:
        return time.monotonic() - self.started

    def write(self, event: str, *, t: float | None = None, **fields) -> None:
        line = {"t": round(self.now() if t is None else t, 3), "event": event, **fields}
        self.events.append(line)
        # A full disk or bad permissions shouldn't stop people playing.
        try:
            self.path.parent.mkdir(parents=True, exist_ok=True)
            with self.path.open("a", encoding="utf-8") as file:
                file.write(json.dumps(line) + "\n")
        except OSError:
            logger.exception("Could not write to %s", self.path)
        self._update_transcripts(line)

    def _update_transcripts(self, line: dict) -> None:
        event = line["event"]
        if event == "round-start":
            self.round_starts.append((line["round"], line["t"]))
            # A round can be voided without a shot, when a player leaves.
            for number, _ in self.round_starts[:-1]:
                self.end_round(number)
        elif event in ("shot", "game-over"):
            self.end_round(line["round"])
        elif event == "speech":
            number = round_of(line, self.round_starts)
            if number in self.ended_rounds:
                self.save_transcript(number)

    def last_round_transcript(self) -> dict | None:
        """The public transcript of the most recently finished round, if any."""
        if not self.ended_rounds:
            return None
        return {"gameId": self.id, **public_round(self.events, max(self.ended_rounds))}

    def end_round(self, number: int) -> None:
        if number not in self.ended_rounds:
            self.ended_rounds.add(number)
            self.save_transcript(number)

    def transcript_path(self, number: int) -> Path:
        return self.transcript_dir / f"round-{number:02d}.txt"

    def save_transcript(self, number: int) -> None:
        path = self.transcript_path(number)
        try:
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text(render_round(self.events, number), encoding="utf-8")
        except OSError:
            logger.exception("Could not write to %s", path)

    def write_speech(
        self, player_id: str, start: float, end: float, text: str, voice: dict | None = None,
    ) -> None:
        """`voice` is how this was said compared with the player's usual voice."""
        fields = {"voice": voice} if voice else {}
        self.write(
            "speech",
            t=start,
            playerId=player_id,
            end=round(end, 3),
            text=text,
            **fields,
        )
