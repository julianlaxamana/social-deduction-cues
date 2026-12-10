"""Builds the end-of-game review: the whole game's transcript, each player's
voice over the game, and the plays that showed warning signs.

It is only shown once a game is over, so unlike the in-game transcript it
reveals every play. Speech and voice measurements are only in the log for
players who opted in to saving speech, so only they are quoted or charted.
"""

from statistics import median

from transcript import round_of

FEATURES = {
    # Name when higher, name when lower, unit of the change.
    "pitch": ("Higher pitch", "Lower pitch", " st"),
    "speed": ("Faster", "Slower", "%"),
    "volume": ("Louder", "Quieter", " dB"),
    "pauses": ("More pauses", "Fewer pauses", " pts"),
}
# Words said this soon after a play still belong to that turn, like a claim
# finished while putting the cards down.
AFTER_PLAY_SECONDS = 2.0
# A turn is slow when it took this much longer than the player's usual turn.
SLOW_FACTOR = 1.5
SLOW_MIN_EXTRA_SECONDS = 4.0
# A usual turn length needs at least this many of the player's own turns.
MIN_TURNS_FOR_USUAL = 3

RANK_NAMES = {"Q": "Queen", "K": "King", "A": "Ace", "J": "Joker"}


def _change(value: float, unit: str) -> str:
    sign = "+" if value > 0 else "−" if value < 0 else "±"
    return f"{sign}{abs(value):g}{unit}"


def _claim(count: int, rank: str | None) -> str:
    name = RANK_NAMES.get(rank or "", "cards")
    return f"1 as a {name}" if count == 1 else f"{count} as {name}s"


def _midpoint(speech: dict) -> float:
    return (speech["t"] + speech.get("end", speech["t"])) / 2

# How a speech alert's change is described in the review: (up, down).
ALERT_WORDS = {
    "pitch": ("higher pitch", "lower pitch"),
    "speed": ("faster pace", "slower pace"),
    "volume": ("louder", "quieter"),
    "pauses": ("more pauses", "fewer pauses"),
}


def build_review(events: list[dict]) -> dict:
    names: dict[str, str] = {}
    round_starts: list[tuple[int, float]] = []
    table_ranks: dict[int, str] = {}
    for event in events:
        if event["event"] == "game-start":
            names = {player["id"]: player["name"] for player in event["players"]}
        elif event["event"] == "round-start":
            round_starts.append((event["round"], event["t"]))
            table_ranks[event["round"]] = event["tableRank"]
    started = dict(round_starts)

    def name(player_id: str | None) -> str:
        return names.get(player_id, "Someone") if player_id else "Nobody"

    def since_round(number: int, t: float) -> float:
        return round(max(0.0, t - started.get(number, 0.0)), 1)

    speech = sorted((e for e in events if e["event"] == "speech"), key=lambda e: e["t"])
    # Ids link a line of the transcript to its points on the voice charts.
    ids = {id(utterance): index for index, utterance in enumerate(speech)}
    # Speech alerts the table was shown during the game.
    alerts = {e["playSeq"]: e["metrics"] for e in events if e["event"] == "speech-alert"}
    # Games logged before speech alerts had a Gemini guess instead.
    judgments = {
        e["playSeq"]: e["judgment"] for e in events if e["event"] == "play-judgment"
    }

    # Every turn, in order, with what happened to it.
    turns: list[dict] = []
    lines: dict[int, list[dict]] = {number: [] for number, _ in round_starts}
    turn_start = 0.0
    for event in events:
        kind = event["event"]
        number = event.get("round")
        if kind == "round-start":
            turn_start = event["t"]
            lines[number].append({
                "t": 0.0, "kind": "event", "players": [event["firstPlayerId"]],
                "text": f"{name(event['firstPlayerId'])} goes first.",
            })
        elif kind == "play":
            turn = {
                "seq": event.get("playSeq"), "round": number, "playerId": event["playerId"],
                "start": turn_start, "t": event["t"], "count": len(event["ranks"]),
                "ranks": event["ranks"], "lied": event["lied"], "auto": event.get("auto", False),
                "callerId": None,
            }
            turns.append(turn)
            turn_start = event["t"]
            claim = _claim(turn["count"], table_ranks.get(number))
            timer = " when time ran out" if turn["auto"] else ""
            lines[number].append({
                "t": since_round(number, event["t"]), "kind": "play",
                "players": [event["playerId"]], "lied": event["lied"],
                "text": f"{name(event['playerId'])} played {claim}{timer}: "
                        f"{' '.join(event['ranks'])}.",
            })
        elif kind == "call":
            if turns and turns[-1]["playerId"] == event["accusedId"]:
                turns[-1]["callerId"] = event["callerId"]
            verdict = "a lie" if event["lied"] else "true"
            forced = " (forced)" if event.get("forced") else ""
            lines[number].append({
                "t": since_round(number, event["t"]), "kind": "call",
                "players": [event["callerId"], event["accusedId"]], "lied": event["lied"],
                "text": f"{name(event['callerId'])} called Liar on "
                        f"{name(event['accusedId'])}{forced}. It was {verdict}.",
            })
        elif kind == "shot":
            outcome = "Bang, out of the game." if event["fired"] else "Click. Still alive."
            lines[number].append({
                "t": since_round(number, event["t"]), "kind": "shot",
                "players": [event["playerId"]],
                "text": f"{name(event['playerId'])} pulled the trigger. {outcome}",
            })
        elif kind == "player-left" and number in lines:
            lines[number].append({
                "t": since_round(number, event["t"]), "kind": "event",
                "players": [event["playerId"]],
                "text": f"{name(event['playerId'])} left the table.",
            })
        elif kind == "game-over" and number in lines:
            lines[number].append({
                "t": since_round(number, event["t"]), "kind": "event",
                "players": [event["winnerId"]] if event.get("winnerId") else [],
                "text": f"{name(event.get('winnerId'))} won the game.",
            })

    def turn_for(utterance: dict) -> dict | None:
        """The player's own turn this was said during, if any."""
        at = _midpoint(utterance)
        return next(
            (
                turn for turn in turns
                if turn["playerId"] == utterance["playerId"]
                and turn["start"] <= at <= turn["t"] + AFTER_PLAY_SECONDS
            ),
            None,
        )

    def turn_info(turn: dict | None) -> dict | None:
        """The turn an utterance was judged as part of, for showing what was looked at."""
        if turn is None:
            return None
        return {
            "round": turn["round"],
            "start": since_round(turn["round"], turn["start"]),
            "played": since_round(turn["round"], turn["t"]),
            "lied": turn["lied"],
            "auto": turn["auto"],
        }

    voice: dict[str, list[dict]] = {}
    for utterance in speech:
        number = round_of(utterance, round_starts)
        turn = turn_for(utterance)
        utterance_id = ids[id(utterance)]
        if number in lines:
            lines[number].append({
                "t": since_round(number, utterance["t"]), "kind": "speech", "id": utterance_id,
                "players": [utterance["playerId"]], "playerId": utterance["playerId"],
                "text": utterance["text"], "voice": utterance.get("voice"),
                "turn": turn_info(turn),
            })
        if utterance.get("voice"):
            voice.setdefault(utterance["playerId"], []).append({
                "id": utterance_id,
                "round": number, "t": since_round(number, utterance["t"]),
                "text": utterance["text"], "voice": utterance["voice"],
                # Whether it was said while this player was lying, if on their turn.
                "lying": None if turn is None or turn["auto"] else turn["lied"],
                "turn": turn_info(turn),
            })

    # How long each player usually takes over a turn they played themselves.
    usual_seconds = {}
    for player_id in names:
        times = [t["t"] - t["start"] for t in turns if t["playerId"] == player_id and not t["auto"]]
        if len(times) >= MIN_TURNS_FOR_USUAL:
            usual_seconds[player_id] = median(times)

    moments = []
    summary = {
        player_id: {"plays": 0, "lies": 0, "flagged": 0, "flaggedLies": 0}
        for player_id in names
    }
    for turn in turns:
        if turn["auto"]:
            continue
        player_id = turn["playerId"]
        said = [
            u for u in speech
            if u["playerId"] == player_id
            and turn["start"] <= _midpoint(u) <= turn["t"] + AFTER_PLAY_SECONDS
        ]
        signals = []
        strongest: dict[str, float] = {}
        for utterance in said:
            for feature, reading in (utterance.get("voice") or {}).items():
                if feature in FEATURES and isinstance(reading, dict) and reading.get(
                    "trend"
                ) in ("higher", "lower"):
                    if abs(reading["change"]) > abs(strongest.get(feature, 0)):
                        strongest[feature] = reading["change"]
        for feature, change in strongest.items():
            higher, lower, unit = FEATURES[feature]
            signals.append({
                "kind": "voice", "feature": feature,
                "text": f"{higher if change > 0 else lower} ({_change(change, unit)})",
            })
        fillers = sum((u.get("voice") or {}).get("fillers", 0) for u in said)
        if fillers:
            signals.append({"kind": "filler", "text": f"Said “um” or “uh” {fillers}×"})
        seconds = turn["t"] - turn["start"]
        usual = usual_seconds.get(player_id)
        if usual is not None and seconds >= usual * SLOW_FACTOR and (
            seconds - usual >= SLOW_MIN_EXTRA_SECONDS
        ):
            signals.append({
                "kind": "time", "text": f"Took {seconds:.0f}s, usually {usual:.0f}s",
            })
        if metrics := alerts.get(turn["seq"]):
            changes = ", ".join(ALERT_WORDS[m["metric"]][m["direction"] == "down"] for m in metrics)
            signals.append({"kind": "ai", "text": f"Speech alert shown: {changes}"})
        if judgments.get(turn["seq"]) == "likely_bluff":
            signals.append({"kind": "ai", "text": "Older AI hint said likely bluff"})

        stats = summary[player_id]
        stats["plays"] += 1
        stats["lies"] += turn["lied"]
        if not signals:
            continue
        stats["flagged"] += 1
        stats["flaggedLies"] += turn["lied"]
        moments.append({
            "round": turn["round"],
            "t": since_round(turn["round"], turn["t"]),
            "playerId": player_id,
            "text": f"{name(player_id)} played {_claim(turn['count'], table_ranks.get(turn['round']))}",
            "ranks": turn["ranks"],
            "lied": turn["lied"],
            "callerId": turn["callerId"],
            "signals": signals,
            "quotes": [u["text"] for u in said],
            # What the warning signs were judged from: this stretch of the round,
            # and everything the player said in it.
            "window": [
                since_round(turn["round"], turn["start"]),
                since_round(turn["round"], turn["t"] + AFTER_PLAY_SECONDS),
            ],
            "utteranceIds": [ids[id(u)] for u in said],
        })

    return {
        "players": [
            {"id": player_id, "name": names[player_id], "hasVoice": player_id in voice,
             **summary[player_id]}
            for player_id in names
        ],
        "rounds": [
            {
                "round": number,
                "tableRank": table_ranks.get(number),
                "lines": sorted(lines[number], key=lambda line: line["t"]),
            }
            for number, _ in round_starts
        ],
        "voice": voice,
        "moments": moments,
    }
