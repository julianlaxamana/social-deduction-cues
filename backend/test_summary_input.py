from ai_summary import SYSTEM_PROMPT, summary_input, voice_note
from test_review import game, reading, voice


def test_remarks_carry_how_they_were_said():
    note = voice_note(voice(pitch=reading(2.5, "higher"), fillers=1))
    assert note == ' [voice vs their usual: higher pitch +2.5 semitones, said "um" or "uh" 1x]'
    assert voice_note(voice(pitch=reading(0.2, "steady"))) == " [voice: their usual]"
    assert voice_note(voice(pitch={"value": 200, "change": None, "trend": "calibrating"})) == (
        " [voice: still learning their usual]"
    )
    assert voice_note(None) == ""


def test_claude_reads_the_game_then_the_review():
    text = summary_input(game())
    record, found = text.split("\nAnalysis:\n")
    assert 'Ann says: "Um, two kings" [voice vs their usual: higher pitch' in record
    assert "- Ann: 1 lies in 4 plays; 1 plays showed warning signs, 1 of them really lies" in found
    assert "Round 1: Ann played 2 as Kings (really Queen, Joker, a lie, called by Bob)" in found
    assert "Older AI hint said likely bluff" in found and 'Said: "Um, two kings"' in found


def test_claude_is_told_the_signs_are_hints():
    assert "not proof" in SYSTEM_PROMPT
    assert "didn't opt in" in SYSTEM_PROMPT
