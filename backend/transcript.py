"""Turns a game's logged events into a readable transcript of one round.

Speech is assigned to the round that had started when the player began
talking, so anything said after a shot but before the next deal belongs to the
round that just ended. Speech before the first deal belongs to round 1.
"""


def round_of(event: dict, round_starts: list[tuple[int, float]]) -> int | None:
    """Which round an event belongs to. `round_starts` is (round, t), in order."""
    if "round" in event:
        return event["round"]
    if event["event"] != "speech" or not round_starts:
        return None
    number = round_starts[0][0]
    for candidate, started in round_starts:
        if event["t"] >= started:
            number = candidate
    return number


def _clock(seconds: float) -> str:
    seconds = max(0.0, seconds)
    minutes, rest = divmod(seconds, 60)
    return f"{int(minutes):02d}:{rest:04.1f}"


def _cards(ranks: list[str]) -> str:
    count = len(ranks)
    return f"{count} card{'s' if count != 1 else ''}"


def render_round(events: list[dict], number: int) -> str:
    names: dict[str, str] = {}
    room = ""
    round_starts: list[tuple[int, float]] = []
    for event in events:
        if event["event"] == "game-start":
            names = {player["id"]: player["name"] for player in event["players"]}
        elif event["event"] == "log-start":
            room = event.get("room", "")
        elif event["event"] == "round-start":
            round_starts.append((event["round"], event["t"]))

    def name(player_id: str | None) -> str:
        return names.get(player_id, "Someone") if player_id else "Nobody"

    own = sorted(
        (event for event in events if round_of(event, round_starts) == number),
        key=lambda event: event["t"],
    )
    header = f"Round {number}"
    if room:
        header += f" at table {room}"
    lines = [header, "=" * len(header), ""]
    for event in own:
        kind = event["event"]
        at = _clock(event["t"])
        if kind == "round-start":
            lines.append(
                f"[{at}] Table card is {event['tableRank']}. "
                f"{name(event['firstPlayerId'])} goes first."
            )
        elif kind == "speech":
            lines.append(f"[{at}] {name(event['playerId'])}: {event['text']}")
        elif kind == "play":
            honesty = "lie" if event["lied"] else "honest"
            timer = ", by the timer" if event.get("auto") else ""
            lines.append(
                f"[{at}] -- {name(event['playerId'])} plays {_cards(event['ranks'])} "
                f"({' '.join(event['ranks'])}, {honesty}{timer}), "
                f"{event['cardsLeft']} left"
            )
        elif kind == "call":
            verdict = "lied" if event["lied"] else "told the truth"
            forced = ", forced" if event.get("forced") else ""
            lines.append(
                f"[{at}] -- {name(event['callerId'])} calls liar on "
                f"{name(event['accusedId'])}{forced}: {' '.join(event['ranks'])}, "
                f"{name(event['accusedId'])} {verdict}. {name(event['loserId'])} loses."
            )
        elif kind == "shot":
            outcome = "BANG, they're out" if event["fired"] else "click, they survive"
            lines.append(
                f"[{at}] -- {name(event['playerId'])} pulls the trigger "
                f"(pull {event['pull']}): {outcome}"
            )
        elif kind == "player-left":
            lines.append(f"[{at}] -- {name(event['playerId'])} left the table")
        elif kind == "game-over":
            lines.append(f"[{at}] -- Game over. Winner: {name(event['winnerId'])}")
    if not any(event["event"] == "speech" for event in own):
        lines += ["", "(No speech saved this round. Only players who opted in are transcribed.)"]
    return "\n".join(lines) + "\n"


def public_round(events: list[dict], number: int) -> dict:
    """What the whole table may see of a finished round, for showing in game.

    Unlike the saved transcript this never says what was played unless it was
    called and revealed, and never shows hands, so it can go to every player.
    Speech is only in the log for players who opted in to saving it.
    """
    names: dict[str, str] = {}
    round_starts: list[tuple[int, float]] = []
    for event in events:
        if event["event"] == "game-start":
            names = {player["id"]: player["name"] for player in event["players"]}
        elif event["event"] == "round-start":
            round_starts.append((event["round"], event["t"]))

    def name(player_id: str | None) -> str:
        return names.get(player_id, "Someone") if player_id else "Nobody"

    lines: list[dict] = []
    table_rank = None
    started = next((t for candidate, t in round_starts if candidate == number), 0.0)

    def since_start(t: float) -> float:
        return round(max(0.0, t - started), 1)
    for event in sorted(
        (event for event in events if round_of(event, round_starts) == number),
        key=lambda event: event["t"],
    ):
        kind = event["event"]
        text = None
        if kind == "round-start":
            table_rank = event["tableRank"]
            text = f"{name(event['firstPlayerId'])} goes first."
        elif kind == "speech":
            lines.append({
                "t": since_start(event["t"]),
                "kind": "speech",
                "playerId": event["playerId"],
                "name": name(event["playerId"]),
                "text": event["text"],
            })
            continue
        elif kind == "play":
            timer = " (out of time)" if event.get("auto") else ""
            text = f"{name(event['playerId'])} plays {_cards(event['ranks'])}{timer}."
        elif kind == "call":
            verdict = "lied" if event["lied"] else "told the truth"
            forced = " (forced)" if event.get("forced") else ""
            text = (
                f"{name(event['callerId'])} calls liar on {name(event['accusedId'])}{forced}. "
                f"Revealed {' '.join(event['ranks'])}: {name(event['accusedId'])} {verdict}."
            )
        elif kind == "shot":
            outcome = "Bang, out of the game." if event["fired"] else "Click. Still alive."
            text = f"{name(event['playerId'])} pulls the trigger. {outcome}"
        elif kind == "player-left":
            text = f"{name(event['playerId'])} left the table."
        elif kind == "game-over":
            text = f"{name(event['winnerId'])} wins the game."
        if text:
            lines.append({"t": since_start(event["t"]), "kind": "event", "text": text})
    return {"round": number, "tableRank": table_rank, "lines": lines}
