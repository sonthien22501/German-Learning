from pathlib import Path

from app.db import get_connection, init_db, seed_database
from app.nlp.german_tagger import annotate_german_text


def _token_by_text(result: dict, word: str) -> dict:
    for tok in result["tokens"]:
        if tok["text"] == word:
            return tok
    raise AssertionError(f"Token {word!r} not found in {[t['text'] for t in result['tokens']]}")


def test_omitted_article_noun_injection() -> None:
    res = annotate_german_text("Tür offen")
    tuer = _token_by_text(res, "Tür")
    assert tuer["is_noun"] is True
    assert tuer["lemma"] == "Tür"
    assert tuer["article"] == "die"
    assert tuer["omitted_article"] is True
    assert tuer["grammar_role"] == "noun"
    assert tuer["en"] == "door"
    assert tuer["vi"] == "cánh cửa"


def test_explicit_article_suppresses_omitted_flag() -> None:
    res = annotate_german_text("Die Tür ist offen")
    die_tok = _token_by_text(res, "Die")
    tuer = _token_by_text(res, "Tür")
    assert die_tok["grammar_role"] == "case_article"
    assert tuer["is_noun"] is True
    assert tuer["article"] == "die"
    assert tuer["omitted_article"] is False


def test_dative_and_accusative_case_articles() -> None:
    res = annotate_german_text("Ich gehe mit dem Hund in den Park")
    dem = _token_by_text(res, "dem")
    den = _token_by_text(res, "den")
    hund = _token_by_text(res, "Hund")
    park = _token_by_text(res, "Park")
    assert dem["grammar_role"] == "case_article"
    assert den["grammar_role"] == "case_article"
    assert hund["article"] == "der"
    assert hund["omitted_article"] is False
    assert park["article"] == "der"
    assert park["omitted_article"] is False


def test_compound_noun_right_head_lookup() -> None:
    res = annotate_german_text("Haustür")
    tok = _token_by_text(res, "Haustür")
    assert tok["is_noun"] is True
    assert tok["article"] == "die"
    assert tok["omitted_article"] is True


def test_suffix_heuristics_connectors_and_separable_prefix() -> None:
    res_unseen = annotate_german_text("Bewerbung Mädchen Optimismus")
    assert _token_by_text(res_unseen, "Bewerbung")["article"] == "die"
    assert _token_by_text(res_unseen, "Mädchen")["article"] == "das"
    assert _token_by_text(res_unseen, "Optimismus")["article"] == "der"

    res_conn = annotate_german_text("Ich bleibe hier, weil es regnet, obwohl es spät ist")
    assert _token_by_text(res_conn, "weil")["grammar_role"] == "connector"
    assert _token_by_text(res_conn, "obwohl")["grammar_role"] == "connector"

    res_sep = annotate_german_text("Der Zug fährt ab")
    assert _token_by_text(res_sep, "Der")["grammar_role"] == "case_article"
    assert _token_by_text(res_sep, "Zug")["article"] == "der"
    assert _token_by_text(res_sep, "Zug")["omitted_article"] is False
    assert _token_by_text(res_sep, "ab")["grammar_role"] == "separable_prefix"


def test_db_vocab_merge_and_plural_lookup(tmp_path: Path) -> None:
    db_path = tmp_path / "tagger.db"
    init_db(db_path)
    with get_connection(db_path) as conn:
        seed_database(conn)
        res = annotate_german_text("Türen Schlüssel Aufzüge", conn=conn)
        assert _token_by_text(res, "Türen")["article"] == "die"
        assert _token_by_text(res, "Türen")["lemma"] == "Tür"
        assert _token_by_text(res, "Schlüssel")["article"] == "der"
        assert _token_by_text(res, "Aufzüge")["article"] == "der"
        assert _token_by_text(res, "Aufzüge")["lemma"] == "Aufzug"


def test_punctuation_and_pronouns_not_falsely_tagged_as_nouns() -> None:
    res = annotate_german_text("Ich habe Zeit. Sie öffnet das Fenster!")
    assert _token_by_text(res, "Ich")["is_noun"] is False
    assert _token_by_text(res, "Sie")["is_noun"] is False
    zeit = _token_by_text(res, "Zeit")
    assert zeit["is_noun"] is True
    assert zeit["article"] == "die"
    assert zeit["omitted_article"] is True
    fenster = _token_by_text(res, "Fenster")
    assert fenster["is_noun"] is True
    assert fenster["article"] == "das"
    assert fenster["omitted_article"] is False


def test_blank_placeholder_preserved_as_plain_non_noun_token() -> None:
    res = annotate_german_text("Ich trinke ___ Kaffee.")
    texts = [t["text"] for t in res["tokens"]]
    assert "___" in texts
    blank_idx = texts.index("___")
    assert texts[blank_idx + 1] == "Kaffee"

    blank = res["tokens"][blank_idx]
    assert blank["is_noun"] is False
    assert blank["article"] is None
    assert blank["grammar_role"] is None

    kaffee = res["tokens"][blank_idx + 1]
    assert kaffee["is_noun"] is True
    assert kaffee["article"] == "der"
    assert kaffee["omitted_article"] is True
