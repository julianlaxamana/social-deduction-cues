"""Tests for speech alerts. All measurements and speech here are synthetic."""

import asyncio
import json
from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient
from google.genai import errors

import captions
import game_log
import main
import speech_alerts
from captions import Transcription
from speech_alerts import explain, find_anomalies, percent_change
from voice_features import VoiceBaseline


def reading(change, value=None, usual=None):
    return {"value": value, "usual": usual, "change": change, "trend": "higher"}


# --- How big a change is -------------------------------------------------------

@pytest.mark.parametrize("metric,item,percent", [
    ("speed", reading(50.0), 50.0),
    ("speed", reading(-50.0), -50.0),
    # Pitch is compared in semitones: 7.02 semitones up is 1.5 times the frequency.
    ("pitch", reading(7.02), 50.0),
    ("pitch", reading(-12.0), -50.0),
    # Volume in dB, as loudness (amplitude): +3.52 dB is 1.5 times as loud.
    ("volume", reading(3.52), 50.0),
    ("volume", reading(-6.02), -50.0),
    ("pauses", reading(10.0, value=30, usual=20), 50.0),
])
def test_changes_are_percent_of_the_usual_value(metric, item, percent):
    assert percent_change(metric, item) == pytest.approx(percent, abs=0.1)


@pytest.mark.parametrize("metric,item", [
    ("speed", None), ("speed", reading(None)), ("pitch", {"value": 200}),
    ("pauses", reading(10.0, value=10, usual=0)), ("pauses", reading(5.0, value=5)),
    ("speed", reading(True)), ("fillers", reading(80.0)),
])
def test_unknown_changes_are_not_guessed(metric, item):
    assert percent_change(metric, item) is None


@pytest.mark.parametrize("change,alert", [(25.0, False), (25.1, True), (-25.0, False), (-25.1, True)])
def test_alerts_start_above_twenty_five_percent(change, alert):
    assert bool(find_anomalies({"speed": reading(change, 5.0, 3.3)})) is alert


def test_alerts_say_which_way_and_how_much():
    found = find_anomalies({
        "speed": reading(-55.0, value=1.5, usual=3.3),
        "pitch": reading(9.0, value=280, usual=167),
        "volume": reading(1.0),
        "pauses": None,
    })
    assert [a["metric"] for a in found] == ["pitch", "speed"]  # biggest first
    pitch, speed = found
    assert (pitch["direction"], pitch["percent"], pitch["unit"]) == ("up", 68, "Hz")
    assert pitch["text"] == "Pitch 68% higher than usual"
    assert speed["text"] == "Pace 55% slower than usual"
    assert (speed["value"], speed["usual"]) == (1.5, 3.3)


def test_a_real_baseline_gives_the_usual_value():
    baseline = VoiceBaseline()
    for _ in range(5):
        baseline.compare({"speed": 3.0, "pauses": 20.0})
    readings = baseline.compare({"speed": 4.6, "pauses": 25.0})
    assert readings["speed"]["usual"] == 3.0
    [alert] = find_anomalies(readings)
    assert (alert["metric"], alert["percent"]) == ("speed", 53)


def test_too_few_earlier_utterances_never_alert():
    baseline = VoiceBaseline()
    for _ in range(4):
        baseline.compare({"speed": 3.0})
    assert find_anomalies(baseline.compare({"speed": 9.0})) == []


# --- Gemini's possible analysis ------------------------------------------------

class FakeModels:
    def __init__(self, reply=None, error=None):
        self.reply = reply
        self.error = error
        self.requests = []

    async def generate_content(self, **request):
        self.requests.append(request)
        if self.error:
            raise self.error
        return SimpleNamespace(text=self.reply)


ANOMALY = find_anomalies({"speed": reading(60.0, value=5.3, usual=3.3)})


def run_explain(models, transcript="Two queens, two queens!"):
    return asyncio.run(explain(ANOMALY, transcript, client=SimpleNamespace(models=models)))


def test_gemini_gets_only_the_speech_and_its_changes():
    models = FakeModels('{"analysis":"Excited"}')
    assert run_explain(models) == ("Excited", "ready")
    request, = models.requests
    assert json.loads(request["contents"]) == {
        "transcript": "Two queens, two queens!",
        "changes": [{"metric": "speed", "direction": "up", "percent": 60,
                     "value": 5.3, "usual": 3.3, "unit": "syllables/s"}],
    }
    prompt = request["config"].system_instruction
    assert "Do not say or hint whether the player is lying" in prompt


@pytest.mark.parametrize("reply", [
    '{"analysis":"They are probably bluffing."}',
    '{"analysis":"This sounds like a lie."}',
    '{"analysis":"Likely telling the truth."}',
])
def test_replies_that_judge_lying_are_never_shown(reply):
    assert run_explain(FakeModels(reply)) == (None, "verdict_removed")


@pytest.mark.parametrize("models", [
    FakeModels('{"verdict":"bluff"}'),
    FakeModels(error=errors.ClientError(429, {"error": {"message": "Quota exhausted"}})),
    FakeModels(error=RuntimeError("Transport failed")),
])
def test_bad_replies_and_api_failures_give_no_analysis(models):
    assert run_explain(models) == (None, "api_error")


def test_api_failure_logs_status_without_response_body(caplog):
    error = errors.ClientError(429, {"error": {"message": "Private request details"}})
    run_explain(FakeModels(error=error))
    assert "HTTP 429" in caplog.text
    assert "Private request details" not in caplog.text


def test_slow_gemini_is_given_up_on(monkeypatch):
    monkeypatch.setattr(speech_alerts, "REQUEST_TIMEOUT", 0.01)

    class SlowModels:
        async def generate_content(self, **request):
            await asyncio.sleep(60)

    assert run_explain(SlowModels()) == (None, "api_timeout")


def test_no_key_means_no_request(monkeypatch):
    monkeypatch.delenv("GEMINI_API_KEY", raising=False)
    assert asyncio.run(explain(ANOMALY, "Two queens")) == (None, "not_configured")


@pytest.mark.parametrize("text,score,reliable", [
    ("two kings", -0.22, True), ("one ace", -0.3, True),
    ("one aces", -0.3, True), ("one S", -1.2, False),
])
def test_short_whisper_transcripts_keep_quality_separate(monkeypatch, text, score, reliable):
    def transcribe(_samples, **options):
        assert options["vad_parameters"]["min_speech_duration_ms"] == 100
        return [SimpleNamespace(text=text, avg_logprob=score, no_speech_prob=0.1)], None

    monkeypatch.setattr(captions, "load_model", lambda: SimpleNamespace(transcribe=transcribe))
    assert captions.transcribe(b"\x00\x00" * 4000) == Transcription(text, reliable)


# --- Through the game server ---------------------------------------------------

def receive(socket, predicate):
    while not predicate(message := socket.receive_json()):
        pass
    return message


def alert_status(status):
    return lambda msg: msg["type"] == "speech-alert" and msg["analysisStatus"] == status


def say(speaker, audio_byte):
    speaker.send_bytes(bytes([audio_byte, 0]) * main.MIN_SPEECH_BYTES)
    speaker.send_json({"type": "speech-end"})
    return receive(speaker, lambda msg: msg["type"] == "caption")


def learn_voice(speaker):
    """Five synthetic utterances at 3 syllables/s: the speaker's usual voice."""
    for _ in range(5):
        say(speaker, 3)


@pytest.fixture
def synthetic_speech(monkeypatch, tmp_path):
    monkeypatch.setattr(game_log, "LOG_DIR", tmp_path)
    settings = {"speed": 4.6, "reliable": True, "analysis": ("Excited", "ready")}
    calls = []

    def transcribe(audio):
        return Transcription("Two queens." if audio[0] == 1 else "Hello.", settings["reliable"])

    async def fake_explain(anomalies, transcript):
        calls.append((anomalies, transcript))
        if "wait" in settings:
            await settings["wait"].wait()
        return settings["analysis"]

    monkeypatch.setattr(main, "transcribe", transcribe)
    monkeypatch.setattr(main, "measure_voice", lambda audio, _: {
        "speed": settings["speed"] if audio[0] == 1 else 3.0,
    })
    monkeypatch.setattr(main, "explain", fake_explain)
    return SimpleNamespace(settings=settings, calls=calls, logs=tmp_path)


def test_a_big_change_on_a_turn_is_shown_with_possible_reasons(synthetic_speech):
    with TestClient(main.app) as client:
        with client.websocket_connect("/ws/alert?gemini_analysis=true&name=Ann") as speaker:
            with client.websocket_connect("/ws/alert?gemini_analysis=true&name=Bob") as other:
                learn_voice(speaker)
                speaker.send_json({"type": "start"})
                state = receive(speaker, lambda msg: msg.get("game"))
                assert state["game"]["currentPlayerId"] == state["players"][0]["id"]
                say(speaker, 1)
                pending = receive(other, alert_status("pending"))
                ready = receive(other, alert_status("ready"))
                speaker.send_json({"type": "play", "cards": [state["game"]["hand"][0]["id"]]})
                receive(other, lambda msg: (msg.get("game") or {}).get("lastPlay"))
    assert ready["id"] == pending["id"] and ready["playerName"] == "Ann"
    [change] = ready["anomalies"]
    assert (change["metric"], change["direction"], change["percent"]) == ("speed", "up", 53)
    assert ready["analysis"] == "Excited"
    assert "analysis" not in pending
    [(anomalies, transcript)] = synthetic_speech.calls
    assert transcript == "Two queens." and anomalies == ready["anomalies"]
    text = next(synthetic_speech.logs.glob("*.jsonl")).read_text()
    [logged] = [json.loads(line) for line in text.splitlines() if '"speech-alert"' in line]
    assert logged["metrics"] == [{"metric": "speed", "direction": "up"}]
    assert (logged["analysis"], logged["round"], logged["playSeq"]) == ("ready", 1, 1)
    assert "Excited" not in text


def test_any_big_change_is_shown_not_only_on_a_turn(synthetic_speech):
    with TestClient(main.app) as client:
        with client.websocket_connect("/ws/chat?gemini_analysis=true&name=Ann") as speaker:
            with client.websocket_connect("/ws/chat?gemini_analysis=true") as other:
                learn_voice(speaker)
                say(speaker, 1)
                alert = receive(other, alert_status("ready"))
    assert alert["playerName"] == "Ann" and alert["anomalies"][0]["metric"] == "speed"


def test_without_gemini_the_numbers_are_still_shown(synthetic_speech):
    synthetic_speech.settings["analysis"] = (None, "not_configured")
    with TestClient(main.app) as client:
        with client.websocket_connect("/ws/no-key?gemini_analysis=true") as speaker:
            with client.websocket_connect("/ws/no-key?gemini_analysis=true") as other:
                learn_voice(speaker)
                say(speaker, 1)
                alert = receive(other, alert_status("unavailable"))
    assert alert["anomalies"][0]["metric"] == "speed" and "analysis" not in alert


@pytest.mark.parametrize("change", ["small", "unreliable", "learning"])
def test_ordinary_unclear_or_early_speech_raises_no_alert(synthetic_speech, change):
    if change == "small":
        synthetic_speech.settings["speed"] = 3.3  # 10% faster: not an alert
    elif change == "unreliable":
        synthetic_speech.settings["reliable"] = False
    with TestClient(main.app) as client:
        with client.websocket_connect("/ws/quiet?gemini_analysis=true") as speaker:
            if change != "learning":
                learn_voice(speaker)
            say(speaker, 1)
            # A later big change still alerts, so the earlier one really raised none.
            synthetic_speech.settings.update(speed=4.6, reliable=True)
            for _ in range(5):
                say(speaker, 3)
            say(speaker, 1)
            alert = receive(speaker, alert_status("ready"))
    assert len(synthetic_speech.calls) == 1 and alert["id"] >= 1


def test_people_who_did_not_opt_in_are_never_analyzed_or_shown_alerts(synthetic_speech):
    with TestClient(main.app) as client:
        with client.websocket_connect("/ws/opt?name=Out") as opted_out:
            with client.websocket_connect("/ws/opt?gemini_analysis=true&name=In") as opted_in:
                learn_voice(opted_out)
                say(opted_out, 1)
                learn_voice(opted_in)
                say(opted_in, 1)
                receive(opted_in, alert_status("ready"))
                # The opted-out player's next message is a caption, never an alert.
                say(opted_out, 3)
    [(anomalies, transcript)] = synthetic_speech.calls
    assert transcript == "Two queens."


def test_live_play_has_no_lie_verdict():
    assert not hasattr(main, "judge_play")
    source = open(main.__file__, encoding="utf-8").read()
    assert "likely_bluff" not in source and "likely_truthful" not in source
