import shutil

import pytest

from app.services.pronunciation import evaluate_pronunciation, synthesize_german_tts


def test_exact_match_scores_100() -> None:
    res = evaluate_pronunciation("Die Tür ist offen", spoken_text="Die Tür ist offen")
    assert res["overall_score"] == 100
    assert res["transcript"] == "Die Tür ist offen"
    assert len(res["words"]) == 4
    assert all(w["status"] == "exact" for w in res["words"])
    assert res["summary_en"]
    assert res["summary_vi"]


def test_umlaut_substitution_drops_score_with_bilingual_tips() -> None:
    res = evaluate_pronunciation("Die Tür ist offen", spoken_text="Die Tur ist offen")
    assert res["overall_score"] < 90
    tuer_word = next(w for w in res["words"] if w["target"] == "Tür")
    assert tuer_word["status"] == "close"
    assert tuer_word["spoken"] == "Tur"
    assert "ü" in tuer_word["tip_en"].lower() or "round" in tuer_word["tip_en"].lower()
    assert "ü" in tuer_word["tip_vi"].lower() or "môi" in tuer_word["tip_vi"].lower()


def test_ch_k_and_oe_trap_sounds() -> None:
    res = evaluate_pronunciation("Ich möchte Kaffee", spoken_text="Ik mochte Kaffee")
    assert res["overall_score"] < 85
    ich_w = next(w for w in res["words"] if w["target"] == "Ich")
    mochte_w = next(w for w in res["words"] if w["target"] == "möchte")
    assert ich_w["status"] in ("close", "wrong")
    assert "ch" in ich_w["tip_en"].lower()
    assert "ch" in ich_w["tip_vi"].lower()
    assert mochte_w["status"] in ("close", "wrong")
    assert "ö" in mochte_w["tip_en"].lower()
    assert "ö" in mochte_w["tip_vi"].lower()


def test_missing_words_flagged_missed() -> None:
    res = evaluate_pronunciation("Der Zug fährt ab", spoken_text="Der Zug")
    assert res["overall_score"] <= 60
    by_target = {w["target"]: w for w in res["words"]}
    assert by_target["Der"]["status"] == "exact"
    assert by_target["Zug"]["status"] == "exact"
    assert by_target["fährt"]["status"] == "missed"
    assert by_target["ab"]["status"] == "missed"


def test_ei_ie_and_z_s_trap_sounds() -> None:
    res = evaluate_pronunciation("Zeit", spoken_text="Seit")
    assert res["overall_score"] < 100
    assert res["words"][0]["tip_en"]
    assert res["words"][0]["tip_vi"]

    res2 = evaluate_pronunciation("sein", spoken_text="sien")
    assert res2["overall_score"] < 100
    assert "ei" in res2["words"][0]["tip_en"].lower() or "ie" in res2["words"][0]["tip_en"].lower()


def test_tts_validation_rejects_empty_and_overlong() -> None:
    with pytest.raises(ValueError):
        synthesize_german_tts("")
    with pytest.raises(ValueError):
        synthesize_german_tts("   ")
    with pytest.raises(ValueError):
        synthesize_german_tts("a" * 1201)


def test_tts_produces_valid_wav_with_anna() -> None:
    if shutil.which("say") is None or shutil.which("ffmpeg") is None:
        pytest.skip("macOS say or ffmpeg not installed")
    wav_bytes = synthesize_german_tts("Guten Tag", rate=1.0)
    assert isinstance(wav_bytes, bytes)
    assert len(wav_bytes) > 100
    assert wav_bytes[:4] == b"RIFF"
    assert wav_bytes[8:12] == b"WAVE"
