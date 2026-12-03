import random

import pytest

import game_log
from game import Card, Game
from game_log import GameLog


@pytest.fixture
def log(tmp_path, monkeypatch):
    monkeypatch.setattr(game_log, "LOG_DIR", tmp_path)
    return GameLog("table")


def start_game(log):
    game = Game([("p0", "Ann"), ("p1", "Bob")], random.Random(1), on_event=log.write)
    # Ann's revolver won't fire this game, so rounds keep coming.
    game.players[0].bullet = 5
    return game


def lie_and_get_caught(game):
    wrong = next(rank for rank in ("Q", "K") if rank != game.table_rank)
    game.players[0].hand = [Card(900, wrong)]
    game.play("p0", [900])
    game.call_liar("p1")
    game.advance()  # reveal -> roulette
    game.advance()  # pull the trigger


def test_no_transcript_until_the_round_ends(log):
    game = start_game(log)
    log.write_speech("p0", log.now(), log.now(), "Two queens")
    assert not log.transcript_path(1).exists()
    lie_and_get_caught(game)
    text = log.transcript_path(1).read_text()
    assert "Round 1 at table table" in text
    assert "Ann: Two queens" in text
    assert "Bob calls liar on Ann" in text
    assert "Ann pulls the trigger" in text


def test_late_speech_updates_the_ended_round(log):
    game = start_game(log)
    said_at = log.now()
    lie_and_get_caught(game)
    assert "Ann:" not in log.transcript_path(1).read_text()
    # Transcription finished after the round ended.
    log.write_speech("p0", said_at, said_at + 1, "I swear")
    assert "Ann: I swear" in log.transcript_path(1).read_text()


def test_each_round_gets_its_own_file(log):
    game = start_game(log)
    lie_and_get_caught(game)
    game.advance()  # deal round 2
    game.current_index = 0
    lie_and_get_caught(game)
    assert "Round 1" in log.transcript_path(1).read_text()
    assert "Round 2" in log.transcript_path(2).read_text()


def test_without_saved_speech_the_transcript_says_so(log):
    game = start_game(log)
    lie_and_get_caught(game)
    assert "No speech saved this round" in log.transcript_path(1).read_text()


def test_round_voided_by_a_leaver_is_saved(log):
    game = Game(
        [("p0", "Ann"), ("p1", "Bob"), ("p2", "Cy")], random.Random(1), on_event=log.write,
    )
    game.remove_player("p0")
    assert game.round == 2
    assert "Ann left the table" in log.transcript_path(1).read_text()


def test_table_transcript_never_reveals_uncalled_plays(log):
    game = Game(
        [("p0", "Ann"), ("p1", "Bob"), ("p2", "Cy")], random.Random(1), on_event=log.write,
    )
    game.players[0].bullet = 5
    wrong = next(rank for rank in ("Q", "K") if rank != game.table_rank)
    game.players[0].hand = [Card(900, wrong), Card(901, wrong)]
    game.play("p0", [900])  # a lie nobody calls
    game.players[1].hand = [Card(910, game.table_rank)]
    game.play("p1", [910])
    game.call_liar("p2")  # Bob told the truth
    game.advance()
    game.advance()
    log.write_speech("p0", 0.5, 1, "One queen")

    table = log.last_round_transcript()
    texts = [line["text"] for line in table["lines"]]
    assert table["round"] == 1 and table["gameId"] == log.id
    assert "Ann plays 1 card." in texts
    assert not any("lie" in text.lower() and "Ann" in text for text in texts)
    assert not any(wrong in text.split() for text in texts if text.startswith("Ann plays"))
    assert any("Revealed" in text and "Bob told the truth" in text for text in texts)
    assert {"kind": "speech", "playerId": "p0", "name": "Ann", "text": "One queen"}.items() <= next(
        line for line in table["lines"] if line["kind"] == "speech"
    ).items()


def test_table_transcript_waits_for_the_round_to_end(log):
    start_game(log)
    assert log.last_round_transcript() is None
