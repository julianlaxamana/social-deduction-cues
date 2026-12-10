from review import build_review


def reading(change, trend):
    return {"value": 200, "change": change, "trend": trend}


def voice(**features):
    readings = {name: None for name in ("pitch", "speed", "volume", "pauses")}
    readings.update(features)
    return readings | {"fillers": features.pop("fillers", 0) if "fillers" in features else 0}


def game(extra_speech=()):
    events = [
        {"t": 0, "event": "log-start", "room": "r", "startedAt": "x"},
        {"t": 0, "event": "game-start", "players": [
            {"id": "a", "name": "Ann"}, {"id": "b", "name": "Bob"}]},
        {"t": 0, "event": "round-start", "round": 1, "tableRank": "K", "firstPlayerId": "a",
         "hands": {}},
        {"t": 3, "event": "play", "round": 1, "playSeq": 1, "playerId": "a", "ranks": ["K"],
         "lied": False, "cardsLeft": 4, "nextPlayerId": "b", "auto": False},
        {"t": 6, "event": "play", "round": 1, "playSeq": 2, "playerId": "b", "ranks": ["K"],
         "lied": False, "cardsLeft": 4, "nextPlayerId": "a", "auto": False},
        {"t": 9, "event": "play", "round": 1, "playSeq": 3, "playerId": "a", "ranks": ["K"],
         "lied": False, "cardsLeft": 3, "nextPlayerId": "b", "auto": False},
        {"t": 12, "event": "play", "round": 1, "playSeq": 4, "playerId": "b", "ranks": ["K"],
         "lied": False, "cardsLeft": 3, "nextPlayerId": "a", "auto": False},
        {"t": 15, "event": "play", "round": 1, "playSeq": 5, "playerId": "a", "ranks": ["K"],
         "lied": False, "cardsLeft": 2, "nextPlayerId": "b", "auto": False},
        # Ann's lie: slow, nervous, and the AI flagged it.
        {"t": 18, "event": "play", "round": 1, "playSeq": 6, "playerId": "b", "ranks": ["K"],
         "lied": False, "cardsLeft": 2, "nextPlayerId": "a", "auto": False},
        {"t": 32, "event": "play", "round": 1, "playSeq": 7, "playerId": "a", "ranks": ["Q", "J"],
         "lied": True, "cardsLeft": 0, "nextPlayerId": "b", "auto": False},
        {"t": 33, "event": "play-judgment", "playerId": "a", "playSeq": 7,
         "judgment": "likely_bluff"},
        {"t": 35, "event": "call", "round": 1, "callerId": "b", "accusedId": "a",
         "ranks": ["Q", "J"], "lied": True, "loserId": "a", "forced": False, "auto": False},
        {"t": 40, "event": "shot", "round": 1, "playerId": "a", "fired": True, "pull": 1},
        {"t": 40, "event": "game-over", "round": 1, "winnerId": "b"},
        {"t": 28, "event": "speech", "playerId": "a", "end": 30, "text": "Um, two kings",
         "voice": voice(pitch=reading(2.5, "higher"), fillers=1)},
        {"t": 4, "event": "speech", "playerId": "b", "end": 5, "text": "One king",
         "voice": voice(pitch=reading(0.2, "steady"))},
        *extra_speech,
    ]
    return events


def test_warning_signs_on_the_lie():
    review = build_review(game())
    [moment] = review["moments"]
    assert moment["playerId"] == "a" and moment["lied"] is True and moment["callerId"] == "b"
    kinds = {signal["kind"] for signal in moment["signals"]}
    assert kinds == {"voice", "filler", "time", "ai"}
    assert any("Higher pitch (+2.5 st)" == s["text"] for s in moment["signals"])
    assert moment["quotes"] == ["Um, two kings"]
    ann = next(p for p in review["players"] if p["id"] == "a")
    assert (ann["plays"], ann["lies"], ann["flagged"], ann["flaggedLies"]) == (4, 1, 1, 1)


def test_transcript_reveals_every_play_in_order():
    [round_one] = build_review(game())["rounds"]
    texts = [line["text"] for line in round_one["lines"]]
    assert texts[0] == "Ann goes first."
    assert "Ann played 2 as Kings: Q J." in texts
    assert [line["t"] for line in round_one["lines"]] == sorted(line["t"] for line in round_one["lines"])
    call = next(line for line in round_one["lines"] if line["kind"] == "call")
    assert call["players"] == ["b", "a"]


def test_voice_points_know_whether_the_speaker_was_lying():
    review = build_review(game())
    assert review["voice"]["a"][0]["lying"] is True
    # Bob spoke during his own honest turn.
    assert review["voice"]["b"][0]["lying"] is False


def test_speech_without_voice_is_quoted_but_not_charted():
    extra = [{"t": 1, "event": "speech", "playerId": "b", "end": 2, "text": "hi"}]
    review = build_review(game(extra))
    assert len(review["voice"]["b"]) == 1
    assert any(line["text"] == "hi" for line in review["rounds"][0]["lines"])


def test_automatic_plays_are_never_suspicious():
    events = game()
    for event in events:
        if event["event"] == "play":
            event["auto"] = True
    assert build_review(events)["moments"] == []


def test_lines_points_and_moments_share_utterance_ids():
    review = build_review(game())
    [moment] = review["moments"]
    [point] = review["voice"]["a"]
    line = next(l for l in review["rounds"][0]["lines"] if l["kind"] == "speech" and l["playerId"] == "a")
    assert moment["utteranceIds"] == [point["id"]] == [line["id"]]
    assert moment["window"] == [18.0, 34.0]
    assert line["turn"] == {"round": 1, "start": 18.0, "played": 32.0, "lied": True, "auto": False}


def test_speech_alerts_shown_live_appear_in_the_review():
    alert = {"t": 7, "event": "speech-alert", "playerId": "b", "round": 1, "playSeq": 2,
             "metrics": [{"metric": "speed", "direction": "up"}], "analysis": "ready", "elapsedMs": 900}
    review = build_review(game([alert]))
    moment = next(m for m in review["moments"] if m["playerId"] == "b")
    assert moment["lied"] is False
    assert {"kind": "ai", "text": "Speech alert shown: faster pace"} in moment["signals"]


def test_old_logs_name_the_old_ai_hint():
    [moment] = build_review(game())["moments"]
    assert {"kind": "ai", "text": "Older AI hint said likely bluff"} in moment["signals"]
