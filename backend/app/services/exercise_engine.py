from __future__ import annotations

import hashlib
import json
import random
import re
import sqlite3
import uuid
from datetime import datetime, timedelta, timezone
from typing import Any

from app.nlp.german_tagger import annotate_german_text
from app.services.gemini_client import GeminiClient

VALID_EXERCISE_TYPES = {
    "article_gender",
    "grammar_cloze",
    "sentence_order",
    "trilingual_translate",
    "speaking_repeat",
}

_PUNCT_STRIP_RE = re.compile(r"^[\s.,!?;:\"'()\[\]]+|[\s.,!?;:\"'()\[\]]+$")
_WHITESPACE_RE = re.compile(r"\s+")

_ARTICLE_FRAME_TEMPLATES = [
    (
        "___ {lemma} ist sehr wichtig.",
        "Choose the definite article for '{lemma}' ({en}).",
        "Chọn mạo từ xác định cho '{lemma}' ({vi}).",
    ),
    (
        "Wo ist ___ {lemma}?",
        "Which definite article goes with '{lemma}' ({en})?",
        "Mạo từ xác định nào đi với '{lemma}' ({vi})?",
    ),
    (
        "Dort liegt ___ {lemma}.",
        "Pick the right nominative article for '{lemma}' ({en}).",
        "Chọn mạo từ Nominativ đúng cho '{lemma}' ({vi}).",
    ),
    (
        "Heute brauchen wir ___ {lemma} (Nominativ-Genus).",
        "Select the base gender article for '{lemma}' ({en}).",
        "Chọn giống cơ bản (der/die/das) của '{lemma}' ({vi}).",
    ),
    (
        "___ {lemma} steht auf der Liste.",
        "Identify the gender of '{lemma}' ({en}).",
        "Xác định giống của danh từ '{lemma}' ({vi}).",
    ),
]

_CLOZE_CONTEXTS = [
    (
        "Hier ist ___ {lemma} ({en}).",
        "Fill in the nominative definite article for '{lemma}' ({en}).",
        "Điền mạo từ xác định Nominativ cho '{lemma}' ({vi}).",
        "{article}",
        ["der", "die", "das", "den"],
    ),
    (
        "Ich sehe ___ {lemma} ({en}).",
        "Fill in the accusative definite article for '{lemma}' ({en}).",
        "Điền mạo từ xác định Akkusativ cho '{lemma}' ({vi}).",
        "{akk_article}",
        ["der", "die", "das", "den"],
    ),
    (
        "Wir sprechen über ___ {lemma} ({en}).",
        "Fill in the accusative definite article after 'über' for '{lemma}'.",
        "Điền mạo từ Akkusativ sau giới từ 'über' cho '{lemma}'.",
        "{akk_article}",
        ["den", "dem", "die", "das"],
    ),
]


def _utc_now() -> datetime:
    return datetime.now(timezone.utc)


def _iso_now() -> str:
    return _utc_now().isoformat()


def compute_question_hash(
    concept_id: str, exercise_type: str, prompt_de: str, expected_answer: str
) -> str:
    payload = f"{concept_id}|{exercise_type}|{prompt_de.strip()}|{expected_answer.strip()}"
    return hashlib.sha256(payload.encode("utf-8")).hexdigest()[:24]


def normalize_german_answer(text: str) -> str:
    """Normalize whitespace, outer punctuation, case, and canonical German digraphs.

    Preserves umlaut distinction: 'Tür' ('tuer') == 'Tuer' ('tuer') != 'Tur' ('tur').
    """
    cleaned = _PUNCT_STRIP_RE.sub("", text.strip()).lower()
    cleaned = _WHITESPACE_RE.sub(" ", cleaned)
    cleaned = cleaned.replace("ä", "ae").replace("ö", "oe").replace("ü", "ue").replace("ß", "ss")
    return cleaned


_BRACKET_CHIPS_RE = re.compile(r"\[[^\]]+\]")


def shuffle_sentence_options(
    options: list[str],
    expected_answer: str = "",
    rng: random.Random | None = None,
) -> list[str]:
    """Shuffle sentence_order word chips so they never match the solved order."""
    result = list(options)
    if len(result) <= 1 or len(set(result)) <= 1:
        return result

    forbidden = expected_answer.strip() if expected_answer.strip() else " ".join(options).strip()
    chooser = rng if rng is not None else random.Random()
    for _ in range(12):
        chooser.shuffle(result)
        if " ".join(result).strip() != forbidden and result != options:
            return result

    # Deterministic fallback when repeated shuffles collide with solved order
    rotated = result[1:] + result[:1]
    if " ".join(rotated).strip() != forbidden:
        return rotated
    for idx in range(1, len(result)):
        if result[idx] != result[0]:
            result[0], result[idx] = result[idx], result[0]
            return result
    return result


def _replace_prompt_chips(prompt_de: str, shuffled_options: list[str]) -> str:
    replacement = f"[{' / '.join(shuffled_options)}]"
    if _BRACKET_CHIPS_RE.search(prompt_de):
        return _BRACKET_CHIPS_RE.sub(replacement, prompt_de, count=1)
    return prompt_de


def _get_hash_counts(conn: sqlite3.Connection) -> dict[str, int]:
    rows = conn.execute(
        "SELECT question_hash, COUNT(*) AS cnt FROM exercise_history GROUP BY question_hash"
    ).fetchall()
    return {row["question_hash"]: int(row["cnt"]) for row in rows}


def _fetch_concept(conn: sqlite3.Connection, concept_id: str) -> dict[str, Any]:
    row = conn.execute("SELECT * FROM grammar_concepts WHERE id = ?", (concept_id,)).fetchone()
    if row is None:
        return {
            "id": concept_id,
            "stage_code": "A1.1",
            "title_de": "Deutsch Grundlagen",
            "title_en": "German Foundations",
            "title_vi": "Nền tảng tiếng Đức",
            "explanation_en": "Pay close attention to noun gender, case, and verb position.",
            "explanation_vi": "Chú ý giống danh từ, cách (case) và vị trí động từ.",
        }
    return dict(row)


def _format_grammar_rule(concept: dict[str, Any]) -> dict[str, str]:
    return {
        "title_de": concept["title_de"],
        "title_en": concept["title_en"],
        "title_vi": concept["title_vi"],
        "explanation_en": concept["explanation_en"],
        "explanation_vi": concept["explanation_vi"],
    }


def _build_dynamic_variant(
    conn: sqlite3.Connection,
    stage: str,
    concept: dict[str, Any],
    allowed_types: set[str] | None,
    hash_counts: dict[str, int],
    excluded_hashes: set[str],
    rng: random.Random,
    priority_vocab: list[dict[str, Any]] | None = None,
) -> dict[str, Any]:
    """Synthesize a fresh vocab-substituted exercise guaranteed not to hit 3 repeats."""
    if priority_vocab:
        pool = list(priority_vocab)
    else:
        vocab_rows = conn.execute(
            "SELECT * FROM vocab_items WHERE stage_code = ? AND pos = 'noun' AND article IN ('der','die','das') AND (en NOT LIKE '[DE]%' AND vi NOT LIKE '[DE]%' AND trim(en) != '' AND trim(vi) != '')",
            (stage,),
        ).fetchall()
        if not vocab_rows:
            vocab_rows = conn.execute(
                "SELECT * FROM vocab_items WHERE pos = 'noun' AND article IN ('der','die','das') AND (en NOT LIKE '[DE]%' AND vi NOT LIKE '[DE]%' AND trim(en) != '' AND trim(vi) != '')"
            ).fetchall()
        all_vocab = [dict(r) for r in vocab_rows]
        # Also draw extra nouns from other stages so high-volume loops stay fresh
        extra_rows = conn.execute(
            "SELECT * FROM vocab_items WHERE stage_code != ? AND pos = 'noun' AND article IN ('der','die','das') AND (en NOT LIKE '[DE]%' AND vi NOT LIKE '[DE]%' AND trim(en) != '' AND trim(vi) != '')",
            (stage,),
        ).fetchall()
        pool = all_vocab + [dict(r) for r in extra_rows]
    rng.shuffle(pool)

    type_candidates = (
        sorted(allowed_types & VALID_EXERCISE_TYPES)
        if allowed_types
        else [
            "article_gender",
            "grammar_cloze",
            "sentence_order",
            "trilingual_translate",
            "speaking_repeat",
        ]
    )
    if not type_candidates:
        type_candidates = ["article_gender"]

    akk_map = {"der": "den", "die": "die", "das": "das"}

    for vocab in pool:
        lemma = vocab["lemma"]
        raw_article = (vocab.get("article") or "").strip().lower()
        has_article = raw_article in ("der", "die", "das")
        article = raw_article if has_article else ""
        akk_art = akk_map.get(article, article)
        en = vocab["en"]
        vi = vocab["vi"]
        example_de = vocab["example_de"]
        example_en = vocab["example_en"]
        example_vi = vocab["example_vi"]
        display_head = f"{article} {lemma}" if has_article else lemma
        plural_hint = vocab["plural"] or lemma

        for ex_type in type_candidates:
            candidates: list[dict[str, Any]] = []
            if ex_type == "article_gender":
                if not has_article:
                    continue
                for p_de, p_en, p_vi in _ARTICLE_FRAME_TEMPLATES:
                    candidates.append(
                        {
                            "exercise_type": "article_gender",
                            "prompt_de": p_de.format(lemma=lemma),
                            "prompt_en": p_en.format(lemma=lemma, en=en),
                            "prompt_vi": p_vi.format(lemma=lemma, vi=vi),
                            "expected_answer": article,
                            "expected_hint": f"der / die / das ({plural_hint})",
                            "options": ["der", "die", "das"],
                        }
                    )
            elif ex_type == "grammar_cloze":
                if not has_article:
                    continue
                for p_de, p_en, p_vi, exp, opts in _CLOZE_CONTEXTS:
                    candidates.append(
                        {
                            "exercise_type": "grammar_cloze",
                            "prompt_de": p_de.format(lemma=lemma, en=en),
                            "prompt_en": p_en.format(lemma=lemma, en=en),
                            "prompt_vi": p_vi.format(lemma=lemma, vi=vi),
                            "expected_answer": exp.format(article=article, akk_article=akk_art),
                            "expected_hint": f"Base: {display_head}",
                            "options": opts,
                        }
                    )
            elif ex_type == "sentence_order":
                words = [w.strip(".,!?;:") for w in example_de.split() if w.strip(".,!?;:")]
                if len(words) >= 3:
                    expected = " ".join(words)
                    shuffled = shuffle_sentence_options(words, expected_answer=expected, rng=rng)
                    candidates.append(
                        {
                            "exercise_type": "sentence_order",
                            "prompt_de": f"Ordnen Sie: [{' / '.join(shuffled)}]",
                            "prompt_en": f"Arrange the words to say: '{example_en}'",
                            "prompt_vi": f"Sắp xếp các từ để diễn đạt: '{example_vi}'",
                            "expected_answer": expected,
                            "expected_hint": f"Starts with '{words[0]}'",
                            "options": shuffled,
                        }
                    )
            elif ex_type == "trilingual_translate":
                target_de = (example_de or "").strip() or display_head
                target_en = (example_en or "").strip() or (en or "").strip() or target_de
                target_vi = (example_vi or "").strip() or (vi or "").strip() or target_en
                candidates.append(
                    {
                        "exercise_type": "trilingual_translate",
                        "prompt_de": f"{display_head} — ({en})",
                        "prompt_en": f"Translate into German: '{target_en}'",
                        "prompt_vi": f"Dịch sang tiếng Đức: '{target_vi}'",
                        "expected_answer": target_de.rstrip(".!?"),
                        "expected_hint": f"Uses {display_head}",
                        "options": [],
                    }
                )
            elif ex_type == "speaking_repeat":
                target_de = (example_de or "").strip() or display_head
                target_en = (example_en or "").strip() or (en or "").strip() or target_de
                target_vi = (example_vi or "").strip() or (vi or "").strip() or target_en
                candidates.append(
                    {
                        "exercise_type": "speaking_repeat",
                        "prompt_de": target_de,
                        "prompt_en": f"Say aloud: '{target_en}'",
                        "prompt_vi": f"Đọc to: '{target_vi}'",
                        "expected_answer": target_de,
                        "expected_hint": (
                            f"Clear article: {display_head}"
                            if has_article
                            else f"Key word: {lemma} ({en})"
                        ),
                        "options": [],
                    }
                )

            rng.shuffle(candidates)
            for cand in candidates:
                q_hash = compute_question_hash(
                    concept["id"],
                    cand["exercise_type"],
                    cand["prompt_de"],
                    cand["expected_answer"],
                )
                if q_hash not in excluded_hashes and hash_counts.get(q_hash, 0) < 2:
                    return {
                        "question_hash": q_hash,
                        "concept_id": concept["id"],
                        "vocab_id": vocab["id"],
                        **cand,
                    }

    # If caller restricted to non-noun vocab and requested article/cloze, fall back cleanly
    # to translate/speaking/sentence_order on those exact words rather than crashing or leaking nouns.
    non_noun_fallback_types = ["trilingual_translate", "speaking_repeat", "sentence_order"]
    if any(t in ("article_gender", "grammar_cloze") for t in type_candidates):
        for vocab in pool:
            lemma = vocab["lemma"]
            raw_article = (vocab.get("article") or "").strip().lower()
            has_article = raw_article in ("der", "die", "das")
            display_head = f"{raw_article} {lemma}" if has_article else lemma
            example_de = vocab["example_de"]
            example_en = vocab["example_en"]
            example_vi = vocab["example_vi"]
            target_de = (example_de or "").strip() or display_head
            target_en = (example_en or "").strip() or (vocab["en"] or "").strip() or target_de
            target_vi = (example_vi or "").strip() or (vocab["vi"] or "").strip() or target_en
            for ex_type in non_noun_fallback_types:
                if ex_type == "trilingual_translate":
                    cand = {
                        "exercise_type": "trilingual_translate",
                        "prompt_de": f"{display_head} — ({vocab['en']})",
                        "prompt_en": f"Translate into German: '{target_en}'",
                        "prompt_vi": f"Dịch sang tiếng Đức: '{target_vi}'",
                        "expected_answer": target_de.rstrip(".!?"),
                        "expected_hint": f"Uses {display_head}",
                        "options": [],
                    }
                elif ex_type == "speaking_repeat":
                    cand = {
                        "exercise_type": "speaking_repeat",
                        "prompt_de": target_de,
                        "prompt_en": f"Say aloud: '{target_en}'",
                        "prompt_vi": f"Đọc to: '{target_vi}'",
                        "expected_answer": target_de,
                        "expected_hint": f"Key word: {display_head}",
                        "options": [],
                    }
                else:
                    words = [w.strip(".,!?;:") for w in example_de.split() if w.strip(".,!?;:")]
                    if len(words) < 3:
                        continue
                    expected = " ".join(words)
                    shuffled = shuffle_sentence_options(words, expected_answer=expected, rng=rng)
                    cand = {
                        "exercise_type": "sentence_order",
                        "prompt_de": f"Ordnen Sie: [{' / '.join(shuffled)}]",
                        "prompt_en": f"Arrange the words to say: '{example_en}'",
                        "prompt_vi": f"Sắp xếp các từ để diễn đạt: '{example_vi}'",
                        "expected_answer": expected,
                        "expected_hint": f"Starts with '{words[0]}'",
                        "options": shuffled,
                    }
                q_hash = compute_question_hash(
                    concept["id"],
                    cand["exercise_type"],
                    cand["prompt_de"],
                    cand["expected_answer"],
                )
                if q_hash not in excluded_hashes and hash_counts.get(q_hash, 0) < 2:
                    return {
                        "question_hash": q_hash,
                        "concept_id": concept["id"],
                        "vocab_id": vocab["id"],
                        **cand,
                    }

    # Absolute last-resort unique synthesis (never repeats 3x)
    fallback_vocab = pool[0]
    fallback_article = (fallback_vocab.get("article") or "").strip().lower()
    if fallback_article in ("der", "die", "das"):
        ex_type = type_candidates[0]
        nonce = uuid.uuid4().hex[:4]
        prompt_de = f"___ {fallback_vocab['lemma']} [{nonce}]"
        q_hash = compute_question_hash(concept["id"], ex_type, prompt_de, fallback_article)
        return {
            "question_hash": q_hash,
            "concept_id": concept["id"],
            "vocab_id": fallback_vocab["id"],
            "exercise_type": ex_type,
            "prompt_de": prompt_de,
            "prompt_en": f"Choose the article for '{fallback_vocab['lemma']}' ({fallback_vocab['en']}).",
            "prompt_vi": f"Chọn mạo từ cho '{fallback_vocab['lemma']}' ({fallback_vocab['vi']}).",
            "expected_answer": fallback_article,
            "expected_hint": "der / die / das",
            "options": ["der", "die", "das"],
        }

    nonce = uuid.uuid4().hex[:4]
    target_de = (fallback_vocab.get("example_de") or "").strip() or fallback_vocab["lemma"]
    target_en = (
        (fallback_vocab.get("example_en") or "").strip()
        or (fallback_vocab.get("en") or "").strip()
        or target_de
    )
    target_vi = (
        (fallback_vocab.get("example_vi") or "").strip()
        or (fallback_vocab.get("vi") or "").strip()
        or target_en
    )
    expected_de = target_de.rstrip(".!?")
    prompt_de = f"{fallback_vocab['lemma']} ({fallback_vocab['en']}) [{nonce}]"
    q_hash = compute_question_hash(concept["id"], "trilingual_translate", prompt_de, expected_de)
    return {
        "question_hash": q_hash,
        "concept_id": concept["id"],
        "vocab_id": fallback_vocab["id"],
        "exercise_type": "trilingual_translate",
        "prompt_de": prompt_de,
        "prompt_en": f"Translate into German: '{target_en}'",
        "prompt_vi": f"Dịch sang tiếng Đức: '{target_vi}'",
        "expected_answer": expected_de,
        "expected_hint": f"Uses {fallback_vocab['lemma']}",
        "options": [],
    }


def _record_and_format_exercise(
    conn: sqlite3.Connection,
    stage: str,
    concept: dict[str, Any],
    spec: dict[str, Any],
) -> dict[str, Any]:
    exercise_id = f"ex_{uuid.uuid4().hex[:12]}"
    conn.execute(
        """
        INSERT INTO exercise_history (
            exercise_id, question_hash, stage_code, concept_id, vocab_id,
            exercise_type, prompt_de, expected_answer, shown_at
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        (
            exercise_id,
            spec["question_hash"],
            stage,
            concept["id"],
            spec.get("vocab_id"),
            spec["exercise_type"],
            spec["prompt_de"],
            spec["expected_answer"],
            _iso_now(),
        ),
    )
    conn.commit()

    annotated = annotate_german_text(spec["prompt_de"], conn=conn)
    return {
        "exercise_id": exercise_id,
        "question_hash": spec["question_hash"],
        "stage": stage,
        "concept_id": concept["id"],
        "vocab_id": spec.get("vocab_id"),
        "exercise_type": spec["exercise_type"],
        "prompt_de": spec["prompt_de"],
        "prompt_en": spec["prompt_en"],
        "prompt_vi": spec["prompt_vi"],
        "annotated_tokens": annotated["tokens"],
        "options": spec.get("options", []),
        "expected_hint": spec.get("expected_hint", ""),
        "grammar_rule": _format_grammar_rule(concept),
    }


def _pick_static_template(
    conn: sqlite3.Connection,
    stage: str,
    allowed_types: set[str] | None,
    hash_counts: dict[str, int],
    excluded_hashes: set[str],
    concept_id: str | None = None,
) -> tuple[dict[str, Any], dict[str, Any]] | None:
    query = (
        "SELECT * FROM exercise_templates "
        "WHERE stage_code = ? AND prompt_en NOT LIKE '%[DE]%' AND prompt_vi NOT LIKE '%[DE]%'"
    )
    params: list[Any] = [stage]
    if concept_id:
        query += " AND concept_id = ?"
        params.append(concept_id)
    rows = conn.execute(query, params).fetchall()

    viable: list[tuple[int, dict[str, Any]]] = []
    for row in rows:
        t = dict(row)
        if allowed_types and t["exercise_type"] not in allowed_types:
            continue
        q_hash = compute_question_hash(
            t["concept_id"], t["exercise_type"], t["prompt_de"], t["expected_answer"]
        )
        cnt = hash_counts.get(q_hash, 0)
        if q_hash in excluded_hashes or cnt >= 2:
            continue
        t["question_hash"] = q_hash
        opts = json.loads(t.get("options_json") or "[]")
        if t["exercise_type"] == "sentence_order" and len(opts) > 1:
            opts = shuffle_sentence_options(opts, expected_answer=t["expected_answer"])
            t["prompt_de"] = _replace_prompt_chips(t["prompt_de"], opts)
        t["options"] = opts
        viable.append((cnt, t))

    if not viable:
        return None
    min_cnt = min(v[0] for v in viable)
    best = [v[1] for v in viable if v[0] == min_cnt]
    chosen = random.choice(best)
    concept = _fetch_concept(conn, chosen["concept_id"])
    return concept, chosen


def _pick_vocab_concept(
    conn: sqlite3.Connection,
    stage: str,
    concept_rows: list[sqlite3.Row],
) -> dict[str, Any]:
    """Pick the stage's article/noun concept for vocab drills instead of a random grammar rule."""
    if not concept_rows:
        return _fetch_concept(conn, "a11_articles")
    for row in concept_rows:
        cid = str(row["id"] or "").lower()
        if cid == "a11_articles" or cid.endswith("_articles"):
            return dict(row)
    for row in concept_rows:
        haystack = f"{row['id']} {row['title_de']} {row['title_en']}".lower()
        if "artikel" in haystack or "article" in haystack or "noun" in haystack:
            return dict(row)
    return dict(concept_rows[0])


def get_next_exercise(
    conn: sqlite3.Connection,
    stage: str = "A1.1",
    mode: str = "practice",
    types: list[str] | None = None,
    gemini: GeminiClient | None = None,
    source: str | None = None,
    vocab_ids: list[str] | None = None,
) -> dict[str, Any]:
    allowed_types = {t for t in types if t in VALID_EXERCISE_TYPES} if types else None
    hash_counts = _get_hash_counts(conn)
    rng = random.Random()

    clean_vocab_ids = [v.strip() for v in (vocab_ids or []) if v and v.strip()][:30]
    if clean_vocab_ids:
        placeholders = ",".join("?" for _ in clean_vocab_ids)
        scoped_rows = conn.execute(
            f"SELECT * FROM vocab_items WHERE id IN ({placeholders})",
            tuple(clean_vocab_ids),
        ).fetchall()
        scoped_vocab = [dict(r) for r in scoped_rows]
        if scoped_vocab:
            concept_rows = conn.execute(
                "SELECT * FROM grammar_concepts WHERE stage_code = ? ORDER BY order_index",
                (stage,),
            ).fetchall()
            concept = _pick_vocab_concept(conn, stage, concept_rows)
            spec = _build_dynamic_variant(
                conn,
                stage,
                concept,
                allowed_types,
                hash_counts,
                set(),
                rng,
                priority_vocab=scoped_vocab,
            )
            return _record_and_format_exercise(conn, stage, concept, spec)

    if source == "youtube":
        yt_rows = conn.execute(
            "SELECT * FROM vocab_items WHERE id LIKE 'yt_%' ORDER BY rowid DESC"
        ).fetchall()
        yt_vocab = [dict(r) for r in yt_rows]
        if yt_vocab:
            concept_rows = conn.execute(
                "SELECT * FROM grammar_concepts WHERE stage_code = ? ORDER BY order_index",
                (stage,),
            ).fetchall()
            concept = _pick_vocab_concept(conn, stage, concept_rows)
            spec = _build_dynamic_variant(
                conn,
                stage,
                concept,
                allowed_types,
                hash_counts,
                set(),
                rng,
                priority_vocab=yt_vocab,
            )
            return _record_and_format_exercise(conn, stage, concept, spec)

    # 1. Check pending concept remediation first (must use a DIFFERENT prompt/hash)
    remediation = conn.execute(
        """
        SELECT * FROM pending_remediation
        WHERE resolved = 0 AND stage_code = ?
        ORDER BY id ASC
        LIMIT 1
        """,
        (stage,),
    ).fetchone()

    if remediation is not None:
        rem_concept_id = remediation["concept_id"]
        failed_hashes = {
            r["failed_hash"]
            for r in conn.execute(
                "SELECT failed_hash FROM pending_remediation WHERE concept_id = ?",
                (rem_concept_id,),
            ).fetchall()
        }
        conn.execute(
            "UPDATE pending_remediation SET resolved = 1 WHERE id = ?", (remediation["id"],)
        )
        picked = _pick_static_template(
            conn,
            stage=stage,
            allowed_types=allowed_types,
            hash_counts=hash_counts,
            excluded_hashes=failed_hashes,
            concept_id=rem_concept_id,
        )
        if picked is not None:
            concept, spec = picked
            return _record_and_format_exercise(conn, stage, concept, spec)

        concept = _fetch_concept(conn, rem_concept_id)
        if gemini and gemini.is_enabled():
            excluded_prompts = [
                r["prompt_de"]
                for r in conn.execute(
                    "SELECT prompt_de FROM exercise_history WHERE concept_id = ?",
                    (rem_concept_id,),
                ).fetchall()
            ]
            ai_variant = gemini.generate_exercise_variant(concept, excluded_prompts)
            if ai_variant:
                q_hash = compute_question_hash(
                    concept["id"],
                    ai_variant["exercise_type"],
                    ai_variant["prompt_de"],
                    ai_variant["expected_answer"],
                )
                if q_hash not in failed_hashes and hash_counts.get(q_hash, 0) < 2:
                    ai_variant["question_hash"] = q_hash
                    ai_variant["vocab_id"] = None
                    return _record_and_format_exercise(conn, stage, concept, ai_variant)

        spec = _build_dynamic_variant(
            conn, stage, concept, allowed_types, hash_counts, failed_hashes, rng
        )
        return _record_and_format_exercise(conn, stage, concept, spec)

    # 2. Normal selection: pick least-shown static template respecting <3 repeats
    picked = _pick_static_template(
        conn,
        stage=stage,
        allowed_types=allowed_types,
        hash_counts=hash_counts,
        excluded_hashes=set(),
    )
    if picked is not None:
        concept, spec = picked
        return _record_and_format_exercise(conn, stage, concept, spec)

    # 3. Unlimited pool fallback: Gemini (when enabled) or local dynamic variant synthesis
    concept_rows = conn.execute(
        "SELECT * FROM grammar_concepts WHERE stage_code = ? ORDER BY order_index",
        (stage,),
    ).fetchall()
    if allowed_types and allowed_types <= {"article_gender"}:
        concept = _pick_vocab_concept(conn, stage, concept_rows)
    else:
        concept = (
            dict(rng.choice(concept_rows)) if concept_rows else _fetch_concept(conn, "a11_articles")
        )

    if gemini and gemini.is_enabled():
        excluded_prompts = [
            r["prompt_de"]
            for r in conn.execute(
                "SELECT prompt_de FROM exercise_history WHERE concept_id = ?",
                (concept["id"],),
            ).fetchall()
        ]
        ai_variant = gemini.generate_exercise_variant(concept, excluded_prompts)
        if ai_variant:
            q_hash = compute_question_hash(
                concept["id"],
                ai_variant["exercise_type"],
                ai_variant["prompt_de"],
                ai_variant["expected_answer"],
            )
            if hash_counts.get(q_hash, 0) < 2:
                ai_variant["question_hash"] = q_hash
                ai_variant["vocab_id"] = None
                return _record_and_format_exercise(conn, stage, concept, ai_variant)

    spec = _build_dynamic_variant(conn, stage, concept, allowed_types, hash_counts, set(), rng)
    return _record_and_format_exercise(conn, stage, concept, spec)


def _update_sm2(
    conn: sqlite3.Connection,
    table: str,
    id_col: str,
    item_id: str,
    correct: bool,
) -> float:
    row = conn.execute(f"SELECT * FROM {table} WHERE {id_col} = ?", (item_id,)).fetchone()
    now = _utc_now()
    if row is None:
        reps = 0
        interval = 1.0
        ease = 2.5
        attempts = 0
        correct_count = 0
    else:
        reps = int(row["repetitions"])
        interval = float(row["interval_days"])
        ease = float(row["ease_factor"])
        attempts = int(row["attempts"])
        correct_count = int(row["correct_count"])

    attempts += 1
    if correct:
        correct_count += 1
        reps += 1
        if reps == 1:
            interval = 1.0
        elif reps == 2:
            interval = 4.0
        else:
            interval = round(interval * ease, 2)
        ease = min(3.0, round(ease + 0.1, 2))
    else:
        reps = 0
        interval = 0.5
        ease = max(1.3, round(ease - 0.2, 2))

    mastery_score = (
        round(min(1.0, (correct_count / max(1, attempts)) * min(1.0, reps / 3 + 0.34)), 3)
        if correct
        else round(max(0.0, (correct_count / max(1, attempts)) * 0.6), 3)
    )
    next_review = (now + timedelta(days=interval)).isoformat()

    conn.execute(
        f"""
        INSERT INTO {table} (
            {id_col}, repetitions, interval_days, ease_factor, mastery_score,
            attempts, correct_count, last_reviewed_at, next_review_at
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT({id_col}) DO UPDATE SET
            repetitions = excluded.repetitions,
            interval_days = excluded.interval_days,
            ease_factor = excluded.ease_factor,
            mastery_score = excluded.mastery_score,
            attempts = excluded.attempts,
            correct_count = excluded.correct_count,
            last_reviewed_at = excluded.last_reviewed_at,
            next_review_at = excluded.next_review_at
        """,
        (
            item_id,
            reps,
            interval,
            ease,
            mastery_score,
            attempts,
            correct_count,
            now.isoformat(),
            next_review,
        ),
    )
    return interval


def submit_exercise(conn: sqlite3.Connection, payload: dict[str, Any]) -> dict[str, Any]:
    exercise_id = payload["exercise_id"]
    question_hash = payload.get("question_hash", "")
    concept_id = payload.get("concept_id")
    vocab_id = payload.get("vocab_id")
    user_answer = str(payload.get("answer", ""))

    hist = conn.execute(
        "SELECT * FROM exercise_history WHERE exercise_id = ? ORDER BY id DESC LIMIT 1",
        (exercise_id,),
    ).fetchone()
    if hist is None and question_hash:
        hist = conn.execute(
            "SELECT * FROM exercise_history WHERE question_hash = ? ORDER BY id DESC LIMIT 1",
            (question_hash,),
        ).fetchone()

    if hist is not None:
        expected_answer = hist["expected_answer"]
        prompt_de = hist["prompt_de"]
        stage_code = hist["stage_code"]
        concept_id = concept_id or hist["concept_id"]
        vocab_id = vocab_id or hist["vocab_id"]
        question_hash = question_hash or hist["question_hash"]
    else:
        tmpl = conn.execute(
            "SELECT * FROM exercise_templates WHERE id = ?", (exercise_id,)
        ).fetchone()
        if tmpl is None:
            raise ValueError(f"Unknown exercise_id: {exercise_id}")
        expected_answer = tmpl["expected_answer"]
        prompt_de = tmpl["prompt_de"]
        stage_code = tmpl["stage_code"]
        concept_id = concept_id or tmpl["concept_id"]
        vocab_id = vocab_id or tmpl["vocab_id"]

    is_correct = normalize_german_answer(user_answer) == normalize_german_answer(expected_answer)
    already_answered = hist is not None and bool(hist["answered_at"])
    now_iso = _iso_now()

    variant_queued = False
    if already_answered:
        next_review_days = 1.0
        if concept_id:
            mastery_row = conn.execute(
                "SELECT interval_days FROM user_concept_mastery WHERE concept_id = ?",
                (concept_id,),
            ).fetchone()
            if mastery_row is not None:
                next_review_days = float(mastery_row["interval_days"])
    else:
        if hist is not None:
            conn.execute(
                """
                UPDATE exercise_history
                SET user_answer = ?, correct = ?, answered_at = ?
                WHERE id = ?
                """,
                (user_answer, 1 if is_correct else 0, now_iso, hist["id"]),
            )

        next_review_days = 1.0
        if concept_id:
            next_review_days = _update_sm2(
                conn, "user_concept_mastery", "concept_id", concept_id, is_correct
            )
        if vocab_id:
            _update_sm2(conn, "user_vocab_mastery", "vocab_id", vocab_id, is_correct)

        if not is_correct and concept_id:
            conn.execute(
                """
                INSERT INTO pending_remediation (concept_id, stage_code, failed_hash, created_at, resolved)
                VALUES (?, ?, ?, ?, 0)
                """,
                (concept_id, stage_code, question_hash, now_iso),
            )
            variant_queued = True
        elif is_correct:
            conn.execute(
                """
                UPDATE daemon_state
                SET words_completed_since_snooze = words_completed_since_snooze + 1,
                    updated_at = ?
                WHERE id = 1
                """,
                (now_iso,),
            )

        conn.commit()

    concept = _fetch_concept(conn, concept_id or "a11_articles")
    solution_text = (
        prompt_de.replace("___", expected_answer) if "___" in prompt_de else expected_answer
    )
    annotated_solution = annotate_german_text(solution_text, conn=conn)["tokens"]

    return {
        "correct": is_correct,
        "expected_answer": expected_answer,
        "user_answer": user_answer,
        "explanation_en": concept["explanation_en"],
        "explanation_vi": concept["explanation_vi"],
        "annotated_solution": annotated_solution,
        "next_review_days": next_review_days,
        "variant_queued": variant_queued,
    }
