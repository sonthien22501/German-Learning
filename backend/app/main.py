from __future__ import annotations

import json
import os
from contextlib import asynccontextmanager
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

from fastapi import FastAPI, HTTPException, Query, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import Response
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from app.db import get_connection, init_db, seed_database
from app.nlp.german_tagger import annotate_german_text
from app.services.encounter_service import (
    list_encountered_words,
    record_word_encounter,
    record_word_encounters,
)
from app.services.exam_service import start_exam, submit_exam
from app.services.exercise_engine import get_next_exercise, submit_exercise
from app.services.gemini_client import GeminiClient
from app.services.habit_service import (
    complete_habit_quiz,
    get_habit_quiz,
    get_habit_wordlist,
)
from app.services.immersion_service import (
    get_immersion_digest,
    promote_immersion_words,
    record_immersion_cues,
)
from app.services.knowledge_service import (
    create_knowledge_item,
    create_resource,
    delete_knowledge_item,
    delete_resource,
    get_random_knowledge,
    list_knowledge,
    list_resources,
    update_knowledge_item,
    update_resource,
)
from app.services.lookup_service import lookup_word
from app.services.pdf_ingestor import (
    VALID_PAGE_STATUSES,
    discover_and_register_books,
    get_book_ledger,
    get_ledger_summary,
    get_page_detail,
    ingest_book_batch,
)
from app.services.pronunciation import (
    NoASREngineError,
    evaluate_pronunciation,
    synthesize_german_tts,
    whisper_available,
)
from app.services.subtitle_service import enrich_subtitles, save_vocab_item
from app.services.vocab_expand_service import expand_stage_vocab

DEFAULT_DB_PATH = Path.home() / ".local" / "share" / "deutsch-companion" / "deutsch_companion.db"
REQUIRED_SNOOZE_WORDS = 3


def _resolve_db_path() -> Path:
    env_path = os.environ.get("DEUTSCH_DB_PATH", "").strip()
    return Path(env_path) if env_path else DEFAULT_DB_PATH


def _open_db():
    db_path = _resolve_db_path()
    if not db_path.exists():
        init_db(db_path)
        with get_connection(db_path) as init_conn:
            seed_database(init_conn)
    return get_connection(db_path)


@asynccontextmanager
async def lifespan(_app: FastAPI):
    db_path = _resolve_db_path()
    init_db(db_path)
    with get_connection(db_path) as conn:
        seed_database(conn)
    yield


app = FastAPI(
    title="DeutschCompanion Local Brain",
    version="0.1.0",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    # shortcut: chrome-extension://.+ allows local unpacked dev extensions whose IDs vary per machine; pin to chrome-extension://<store-id> once published
    allow_origin_regex=r"^(https?://(localhost|127\.0\.0\.1)(:\d+)?|chrome-extension://.+|https://www\.youtube\.com)$",
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


class AnnotateRequest(BaseModel):
    text: str


class WordLookupRequest(BaseModel):
    word: str
    sentence_de: str = ""
    sentence_en: str = ""
    sentence_vi: str = ""


class ExerciseSubmitRequest(BaseModel):
    exercise_id: str
    question_hash: str = ""
    concept_id: str | None = None
    vocab_id: str | None = None
    answer: str = ""


class ExamStartRequest(BaseModel):
    stage: str
    mode: str


class ExamAnswerItem(BaseModel):
    question_id: str
    answer: str = ""


class ExamSubmitRequest(BaseModel):
    answers: list[ExamAnswerItem]


class SnoozeRequest(BaseModel):
    minutes: int = Field(default=30, ge=1, le=240)
    words_completed: int = Field(default=0, ge=0)


class HabitCompleteRequest(BaseModel):
    vocab_ids: list[str] = Field(default_factory=list)
    correct_count: int = Field(default=0, ge=0, le=20)
    source: str | None = None
    host: str | None = None
    completed_count: int | None = None
    pass_minutes: int | None = None


class SubtitleCueInput(BaseModel):
    index: int = 0
    start_ms: int = 0
    end_ms: int = 0
    text_de: str = ""
    text_en: str = ""
    text_vi: str = ""
    source_lang: str = "auto"


class SubtitleEnrichRequest(BaseModel):
    video_id: str | None = None
    video_title: str | None = None
    include_translations: bool = True
    cues: list[SubtitleCueInput] = Field(..., max_length=100)


class ImmersionPromoteRequest(BaseModel):
    words: list[dict[str, str]] | None = None
    top_n: int = Field(default=10, ge=1, le=50)
    stage_code: str | None = None


class SaveVocabRequest(BaseModel):
    lemma: str
    article: str = ""
    plural: str = ""
    en: str = ""
    vi: str = ""
    example_de: str = ""
    example_en: str = ""
    example_vi: str = ""
    stage_code: str | None = None


class VocabExpandRequest(BaseModel):
    stage_code: str = "A1.1"
    topic: str = "Everyday life"
    count: int = Field(default=15, ge=1, le=20)


class VocabEncounterRequest(BaseModel):
    vocab_ids: list[str] = Field(default_factory=list)
    words: list[dict[str, Any]] = Field(default_factory=list)
    source: str = "learn"


class TextbookIngestRequest(BaseModel):
    start_page: int | None = Field(default=None, ge=1)
    end_page: int | None = Field(default=None, ge=1)
    max_pages: int = Field(default=5, ge=1, le=25)
    force: bool = False
    retry_failed: bool = False
    use_gemini: bool = False


class KnowledgeCreateRequest(BaseModel):
    category: str = "personal_note"
    stage_code: str = "ALL"
    title_en: str = ""
    title_vi: str = ""
    body_en: str = ""
    body_vi: str = ""
    example_de: str = ""
    example_en: str = ""
    example_vi: str = ""
    tags: list[str] = Field(default_factory=list)
    is_pinned: bool = False


class KnowledgeUpdateRequest(BaseModel):
    category: str | None = None
    stage_code: str | None = None
    title_en: str | None = None
    title_vi: str | None = None
    body_en: str | None = None
    body_vi: str | None = None
    example_de: str | None = None
    example_en: str | None = None
    example_vi: str | None = None
    tags: list[str] | None = None
    is_pinned: bool | None = None


class ResourceCreateRequest(BaseModel):
    category: str = ""
    level_range: str = "A1-B2"
    title: str = ""
    url: str = ""
    description_en: str = ""
    description_vi: str = ""
    how_to_use_en: str = ""
    how_to_use_vi: str = ""
    is_free: bool = True
    is_bookmarked: bool = False


class ResourceUpdateRequest(BaseModel):
    category: str | None = None
    level_range: str | None = None
    title: str | None = None
    url: str | None = None
    description_en: str | None = None
    description_vi: str | None = None
    how_to_use_en: str | None = None
    how_to_use_vi: str | None = None
    is_free: bool | None = None
    is_bookmarked: bool | None = None


class UserPrefsUpdateRequest(BaseModel):
    write_rep_target: int = Field(ge=0, le=50)


@app.get("/api/health")
def api_health() -> dict[str, Any]:
    with _open_db() as conn:
        stage_count = conn.execute("SELECT COUNT(*) FROM stages").fetchone()[0]
    return {
        "status": "ok",
        "stages": int(stage_count),
        "gemini_enabled": GeminiClient().is_enabled(),
        "whisper_enabled": whisper_available(),
    }


@app.get("/api/stages")
def api_stages() -> list[dict[str, Any]]:
    with _open_db() as conn:
        rows = conn.execute("SELECT * FROM stages ORDER BY order_index").fetchall()
        out: list[dict[str, Any]] = []
        for s in rows:
            code = s["code"]
            concept_count = conn.execute(
                "SELECT COUNT(*) FROM grammar_concepts WHERE stage_code = ?", (code,)
            ).fetchone()[0]
            mastered_concepts = conn.execute(
                """
                SELECT COUNT(*) FROM grammar_concepts gc
                JOIN user_concept_mastery ucm ON ucm.concept_id = gc.id
                WHERE gc.stage_code = ? AND ucm.mastery_score >= 0.75
                """,
                (code,),
            ).fetchone()[0]
            vocab_count = conn.execute(
                "SELECT COUNT(*) FROM vocab_items WHERE stage_code = ? AND (en NOT LIKE '[DE]%' AND vi NOT LIKE '[DE]%' AND trim(en) != '' AND trim(vi) != '')",
                (code,),
            ).fetchone()[0]
            out.append(
                {
                    "code": code,
                    "title_de": s["title_de"],
                    "title_en": s["title_en"],
                    "title_vi": s["title_vi"],
                    "order_index": int(s["order_index"]),
                    "unlocked": bool(s["unlocked"]),
                    "mastered": bool(s["mastered"]),
                    "concept_count": int(concept_count),
                    "mastered_concepts": int(mastered_concepts),
                    "vocab_count": int(vocab_count),
                }
            )
        return out


@app.get("/api/stages/{code}/curriculum")
def api_stage_curriculum(code: str) -> dict[str, Any]:
    now_iso = datetime.now(timezone.utc).isoformat()
    with _open_db() as conn:
        stage_row = conn.execute("SELECT * FROM stages WHERE code = ?", (code,)).fetchone()
        if stage_row is None:
            raise HTTPException(status_code=404, detail=f"Stage {code!r} not found")
        concepts = []
        for c in conn.execute(
            "SELECT * FROM grammar_concepts WHERE stage_code = ? ORDER BY order_index", (code,)
        ).fetchall():
            d = dict(c)
            d["examples"] = json.loads(d.pop("examples_json", "[]") or "[]")
            concepts.append(d)
        vocab_rows = conn.execute(
            """
            SELECT
                v.*,
                COALESCE(u.attempts, 0) AS attempts,
                COALESCE(u.correct_count, 0) AS correct_count,
                COALESCE(u.mastery_score, 0.0) AS mastery_score,
                u.next_review_at AS next_review_at
            FROM vocab_items v
            LEFT JOIN user_vocab_mastery u ON u.vocab_id = v.id
            WHERE v.stage_code = ?
              AND (v.en NOT LIKE '[DE]%' AND v.vi NOT LIKE '[DE]%' AND trim(v.en) != '' AND trim(v.vi) != '')
            ORDER BY
                CASE
                    WHEN u.next_review_at IS NOT NULL AND u.next_review_at <= ? THEN 0
                    WHEN COALESCE(u.correct_count, 0) = 0 THEN 1
                    ELSE 2
                END ASC,
                COALESCE(u.next_review_at, '') ASC,
                v.lemma ASC
            """,
            (code, now_iso),
        ).fetchall()
        vocab: list[dict[str, Any]] = []
        learned_vocab_count = 0
        for row in vocab_rows:
            item = dict(row)
            correct_count = int(item.pop("correct_count", 0) or 0)
            is_learned = correct_count > 0
            if is_learned:
                learned_vocab_count += 1
            item["learned"] = is_learned
            item["attempts"] = int(item.get("attempts") or 0)
            item["mastery_score"] = float(item.get("mastery_score") or 0.0)
            vocab.append(item)
        stage_dict = dict(stage_row)
        stage_dict["unlocked"] = bool(stage_dict["unlocked"])
        stage_dict["mastered"] = bool(stage_dict["mastered"])
        stage_dict["learned_vocab_count"] = learned_vocab_count
        return {"stage": stage_dict, "concepts": concepts, "vocab": vocab}


@app.get("/api/prefs")
def api_get_prefs() -> dict[str, Any]:
    with _open_db() as conn:
        row = conn.execute("SELECT value FROM user_prefs WHERE key = 'write_rep_target'").fetchone()
    try:
        rep_target = int(row["value"]) if row is not None else 1
    except (TypeError, ValueError):
        rep_target = 1
    return {"write_rep_target": max(0, min(50, rep_target))}


@app.put("/api/prefs")
def api_put_prefs(payload: UserPrefsUpdateRequest) -> dict[str, Any]:
    now_iso = datetime.now(timezone.utc).isoformat()
    with _open_db() as conn:
        conn.execute(
            """
            INSERT INTO user_prefs (key, value, updated_at)
            VALUES ('write_rep_target', ?, ?)
            ON CONFLICT(key) DO UPDATE SET
                value = excluded.value,
                updated_at = excluded.updated_at
            """,
            (str(payload.write_rep_target), now_iso),
        )
        conn.commit()
    return {"write_rep_target": payload.write_rep_target}


@app.post("/api/annotate")
def api_annotate(payload: AnnotateRequest) -> dict[str, Any]:
    with _open_db() as conn:
        return annotate_german_text(payload.text, conn=conn)


@app.post("/api/lookup")
def api_lookup(payload: WordLookupRequest) -> dict[str, Any]:
    gemini = GeminiClient()
    with _open_db() as conn:
        try:
            result = lookup_word(
                conn,
                word=payload.word,
                sentence_de=payload.sentence_de,
                sentence_en=payload.sentence_en,
                sentence_vi=payload.sentence_vi,
                gemini=gemini,
            )
            if (result.get("en") or "").strip() or (result.get("vi") or "").strip():
                record_word_encounter(
                    conn,
                    lemma=result.get("lemma") or payload.word,
                    article=result.get("article") or "",
                    plural=result.get("plural") or "",
                    pos=result.get("pos") or "",
                    en=result.get("en") or "",
                    vi=result.get("vi") or "",
                    example_de=payload.sentence_de,
                    example_en=payload.sentence_en,
                    example_vi=payload.sentence_vi,
                    source="lookup",
                )
            return result
        except ValueError as exc:
            raise HTTPException(status_code=422, detail=str(exc)) from exc


@app.post("/api/subtitles/enrich")
def api_subtitles_enrich(payload: SubtitleEnrichRequest) -> dict[str, Any]:
    gemini = GeminiClient()
    with _open_db() as conn:
        result = enrich_subtitles(
            conn,
            cues=[cue.model_dump() for cue in payload.cues],
            gemini=gemini,
            include_translations=payload.include_translations,
        )
        if payload.video_id:
            record_immersion_cues(conn, payload.video_id, payload.video_title or "", result["cues"])
    return {
        "video_id": payload.video_id,
        "gemini_enabled": result["gemini_enabled"],
        "cues": result["cues"],
    }


@app.get("/api/immersion/digest")
def api_immersion_digest(
    limit: int = Query(default=30, ge=1, le=200),
    video_id: str | None = Query(default=None),
) -> dict[str, Any]:
    with _open_db() as conn:
        return get_immersion_digest(conn, limit=limit, video_id=video_id or None)


@app.post("/api/immersion/promote")
def api_immersion_promote(payload: ImmersionPromoteRequest) -> dict[str, Any]:
    with _open_db() as conn:
        try:
            return promote_immersion_words(
                conn,
                words=payload.words,
                top_n=payload.top_n,
                stage_code=payload.stage_code,
            )
        except ValueError as exc:
            raise HTTPException(status_code=422, detail=str(exc)) from exc


@app.post("/api/vocab/save")
def api_vocab_save(payload: SaveVocabRequest) -> dict[str, Any]:
    with _open_db() as conn:
        try:
            result = save_vocab_item(conn, payload.model_dump())
            record_word_encounter(
                conn,
                vocab_id=result.get("vocab_id"),
                lemma=result.get("lemma") or "",
                article=result.get("article") or "",
                plural=result.get("plural") or "",
                stage_code=result.get("stage_code") or "A1.1",
                en=result.get("en") or "",
                vi=result.get("vi") or "",
                example_de=result.get("example_de") or "",
                example_en=result.get("example_en") or "",
                example_vi=result.get("example_vi") or "",
                source="saved",
            )
            return result
        except ValueError as exc:
            raise HTTPException(status_code=422, detail=str(exc)) from exc


@app.post("/api/vocab/encounter")
def api_vocab_encounter(payload: VocabEncounterRequest) -> dict[str, Any]:
    with _open_db() as conn:
        return record_word_encounters(
            conn,
            vocab_ids=payload.vocab_ids,
            words=payload.words,
            source=payload.source or "learn",
        )


@app.get("/api/vocab/encountered")
def api_vocab_encountered(
    search: str = Query(default=""),
    filter_mode: str = Query(default="all", alias="filter"),
    stage: str = Query(default=""),
    limit: int = Query(default=200, ge=1, le=500),
) -> dict[str, Any]:
    with _open_db() as conn:
        return list_encountered_words(
            conn,
            search=search,
            filter_mode=filter_mode,
            stage=stage,
            limit=limit,
        )


@app.post("/api/vocab/expand")
def api_vocab_expand(payload: VocabExpandRequest) -> dict[str, Any]:
    gemini = GeminiClient()
    with _open_db() as conn:
        try:
            return expand_stage_vocab(
                conn,
                stage_code=payload.stage_code,
                topic=payload.topic,
                count=payload.count,
                gemini=gemini,
            )
        except ValueError as exc:
            raise HTTPException(status_code=422, detail=str(exc)) from exc


@app.get("/api/exercises/next")
def api_exercises_next(
    stage: str = Query(default="A1.1"),
    mode: str = Query(default="practice"),
    types: str | None = Query(default=None),
    source: str | None = Query(default=None),
    vocab_ids: str | None = Query(default=None),
) -> dict[str, Any]:
    type_list = [t.strip() for t in types.split(",") if t.strip()] if types else None
    parsed_vocab_ids = (
        [v.strip() for v in vocab_ids.split(",") if v.strip()][:30] if vocab_ids else None
    )
    gemini = GeminiClient()
    with _open_db() as conn:
        return get_next_exercise(
            conn,
            stage=stage,
            mode=mode,
            types=type_list,
            gemini=gemini,
            source=source,
            vocab_ids=parsed_vocab_ids,
        )


@app.post("/api/exercises/submit")
def api_exercises_submit(payload: ExerciseSubmitRequest) -> dict[str, Any]:
    with _open_db() as conn:
        try:
            return submit_exercise(conn, payload.model_dump())
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.post("/api/exams/start")
def api_exams_start(payload: ExamStartRequest) -> dict[str, Any]:
    with _open_db() as conn:
        try:
            return start_exam(conn, stage=payload.stage, mode=payload.mode)
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.post("/api/exams/{exam_id}/submit")
def api_exams_submit(exam_id: str, payload: ExamSubmitRequest) -> dict[str, Any]:
    with _open_db() as conn:
        try:
            return submit_exam(
                conn,
                exam_id=exam_id,
                answers=[item.model_dump() for item in payload.answers],
            )
        except ValueError as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from exc


@app.post("/api/speaking/evaluate")
async def api_speaking_evaluate(request: Request) -> dict[str, Any]:
    content_type = request.headers.get("content-type", "").lower()

    target_text = ""
    spoken_text: str | None = None
    audio_bytes: bytes | None = None
    filename = "audio.webm"
    audio_content_type: str | None = None

    if "multipart/form-data" in content_type:
        form = await request.form()
        target_text = str(form.get("target_text", "")).strip()
        raw_spoken = form.get("spoken_text")
        if raw_spoken is not None and str(raw_spoken).strip():
            spoken_text = str(raw_spoken).strip()
        audio_field = form.get("audio")
        if audio_field is not None and hasattr(audio_field, "read"):
            audio_bytes = await audio_field.read()
            filename = getattr(audio_field, "filename", None) or "audio.webm"
            audio_content_type = getattr(audio_field, "content_type", None)
            if not audio_bytes and spoken_text is None:
                raise HTTPException(status_code=400, detail="Uploaded audio file is empty")
    else:
        try:
            body = await request.json()
        except Exception as exc:
            raise HTTPException(status_code=400, detail="Invalid JSON payload") from exc
        target_text = str(body.get("target_text", "")).strip()
        if "spoken_text" in body and body["spoken_text"] is not None:
            spoken_text = str(body["spoken_text"])

    try:
        return evaluate_pronunciation(
            target_text=target_text,
            spoken_text=spoken_text,
            audio_bytes=audio_bytes,
            filename=filename,
            content_type=audio_content_type,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except NoASREngineError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc


@app.get("/api/tts")
def api_tts(
    text: str = Query(default=""),
    rate: float = Query(default=1.0),
    lang: str = Query(default="de"),
) -> Response:
    try:
        wav_bytes = synthesize_german_tts(text, rate=rate, lang=lang)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except RuntimeError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    return Response(content=wav_bytes, media_type="audio/wav")


@app.get("/api/daemon/ticker")
def api_daemon_ticker() -> dict[str, Any]:
    with _open_db() as conn:
        total_row = conn.execute(
            "SELECT COUNT(*) AS cnt FROM vocab_items WHERE pos = 'noun' AND (en NOT LIKE '[DE]%' AND vi NOT LIKE '[DE]%' AND trim(en) != '' AND trim(vi) != '')"
        ).fetchone()
        total = int(total_row["cnt"]) if total_row is not None else 0
        if total == 0:
            raise HTTPException(status_code=404, detail="No vocabulary items available")

        state = conn.execute(
            "SELECT ticker_index, snoozed_until, words_completed_since_snooze FROM daemon_state WHERE id = 1"
        ).fetchone()
        idx = int(state["ticker_index"]) if state is not None else 0
        snoozed_until = state["snoozed_until"] if state is not None else None
        words_completed_since_snooze = (
            int(state["words_completed_since_snooze"] or 0) if state is not None else 0
        )
        offset = idx % total
        item = conn.execute(
            "SELECT * FROM vocab_items WHERE pos = 'noun' AND (en NOT LIKE '[DE]%' AND vi NOT LIKE '[DE]%' AND trim(en) != '' AND trim(vi) != '') ORDER BY stage_code, lemma LIMIT 1 OFFSET ?",
            (offset,),
        ).fetchone()
        if item is None:
            raise HTTPException(status_code=404, detail="No vocabulary items available")
        next_idx = (idx + 1) % total
        conn.execute(
            "UPDATE daemon_state SET ticker_index = ?, updated_at = ? WHERE id = 1",
            (next_idx, datetime.now(timezone.utc).isoformat()),
        )
        record_word_encounter(conn, vocab_id=item["id"], source="ticker", commit=False)
        conn.commit()
        tip_payload: dict[str, Any] | None = None
        try:
            rand_tip = get_random_knowledge(conn, annotate=False)
            tip_payload = {
                "id": rand_tip["id"],
                "category": rand_tip["category"],
                "title_en": rand_tip["title_en"],
                "title_vi": rand_tip["title_vi"],
                "body_en": rand_tip["body_en"],
                "body_vi": rand_tip["body_vi"],
                "example_de": rand_tip["example_de"],
            }
        except LookupError:
            tip_payload = None
        return {
            "vocab_id": item["id"],
            "article": item["article"] or "",
            "lemma": item["lemma"],
            "plural": item["plural"] or "",
            "en": item["en"],
            "vi": item["vi"],
            "stage": item["stage_code"],
            "example_de": item["example_de"],
            "example_en": item["example_en"],
            "example_vi": item["example_vi"],
            "tip": tip_payload,
            "snoozed_until": snoozed_until,
            "words_completed_since_snooze": words_completed_since_snooze,
            "required_snooze_words": REQUIRED_SNOOZE_WORDS,
        }


@app.post("/api/daemon/snooze")
def api_daemon_snooze(payload: SnoozeRequest) -> dict[str, Any]:
    now = datetime.now(timezone.utc)
    with _open_db() as conn:
        state_row = conn.execute(
            "SELECT words_completed_since_snooze FROM daemon_state WHERE id = 1"
        ).fetchone()
        effective_completed = (
            int(state_row["words_completed_since_snooze"] or 0) if state_row is not None else 0
        )
        if effective_completed < REQUIRED_SNOOZE_WORDS:
            return {
                "snoozed_until": None,
                "accepted": False,
                "words_completed": effective_completed,
                "required_words": REQUIRED_SNOOZE_WORDS,
            }

        snoozed_until = (now + timedelta(minutes=payload.minutes)).isoformat()
        conn.execute(
            """
            UPDATE daemon_state
            SET snoozed_until = ?, words_completed_since_snooze = 0, updated_at = ?
            WHERE id = 1
            """,
            (snoozed_until, now.isoformat()),
        )
        conn.commit()
    return {
        "snoozed_until": snoozed_until,
        "accepted": True,
        "words_completed": effective_completed,
        "required_words": REQUIRED_SNOOZE_WORDS,
    }


@app.get("/api/habit/quiz")
def api_habit_quiz(
    count: int | None = Query(default=None, ge=1, le=20),
    limit: int | None = Query(default=None, ge=1, le=20),
    stage: str | None = Query(default=None),
) -> dict[str, Any]:
    with _open_db() as conn:
        return get_habit_quiz(conn, count=limit or count or 3, stage=stage or None)


@app.post("/api/habit/complete")
def api_habit_complete(payload: HabitCompleteRequest) -> dict[str, Any]:
    with _open_db() as conn:
        return complete_habit_quiz(
            conn,
            vocab_ids=payload.vocab_ids,
            correct_count=payload.correct_count,
            required_snooze_words=REQUIRED_SNOOZE_WORDS,
            source=payload.host or payload.source or "habit",
        )


@app.get("/api/habit/wordlist")
def api_habit_wordlist(
    limit: int = Query(default=80, ge=1, le=200),
    stage: str | None = Query(default=None),
) -> dict[str, Any]:
    with _open_db() as conn:
        return get_habit_wordlist(conn, limit=limit, stage=stage or None)


@app.get("/api/stats")
def api_stats() -> dict[str, Any]:
    today_prefix = datetime.now(timezone.utc).strftime("%Y-%m-%d")
    with _open_db() as conn:
        total_completed = conn.execute(
            "SELECT COUNT(*) FROM exercise_history WHERE answered_at IS NOT NULL"
        ).fetchone()[0]
        today_completed = conn.execute(
            "SELECT COUNT(*) FROM exercise_history WHERE answered_at LIKE ?",
            (f"{today_prefix}%",),
        ).fetchone()[0]
        total_concepts = conn.execute("SELECT COUNT(*) FROM grammar_concepts").fetchone()[0]
        mastered_concepts = conn.execute(
            "SELECT COUNT(*) FROM user_concept_mastery WHERE mastery_score >= 0.75"
        ).fetchone()[0]
        active_row = conn.execute(
            """
            SELECT code FROM stages
            WHERE unlocked = 1 AND mastered = 0
            ORDER BY order_index ASC
            LIMIT 1
            """
        ).fetchone()
        if active_row is None:
            active_row = conn.execute(
                "SELECT code FROM stages WHERE unlocked = 1 ORDER BY order_index DESC LIMIT 1"
            ).fetchone()
        active_stage = active_row["code"] if active_row is not None else "A1.1"

        weak_rows = conn.execute(
            """
            SELECT gc.id AS concept_id, gc.stage_code, gc.title_de, gc.title_en, gc.title_vi,
                   ucm.mastery_score, ucm.attempts, ucm.correct_count
            FROM user_concept_mastery ucm
            JOIN grammar_concepts gc ON gc.id = ucm.concept_id
            WHERE ucm.attempts > 0 AND ucm.mastery_score < 0.75
            ORDER BY ucm.mastery_score ASC, ucm.attempts DESC
            LIMIT 5
            """
        ).fetchall()
        weak_concepts = [dict(r) for r in weak_rows]

    return {
        "today_completed": int(today_completed),
        "total_completed": int(total_completed),
        "mastered_concepts": int(mastered_concepts),
        "total_concepts": int(total_concepts),
        "active_stage": active_stage,
        "weak_concepts": weak_concepts,
    }


@app.get("/api/textbooks")
def api_textbooks_list() -> dict[str, Any]:
    with _open_db() as conn:
        return get_ledger_summary(conn)


@app.post("/api/textbooks/scan")
def api_textbooks_scan() -> dict[str, Any]:
    with _open_db() as conn:
        return discover_and_register_books(conn)


@app.get("/api/textbooks/{book_id}/ledger")
def api_textbook_ledger(
    book_id: str,
    status: str | None = Query(default=None),
    offset: int = Query(default=0, ge=0),
    limit: int = Query(default=100, ge=1, le=500),
) -> dict[str, Any]:
    if status is not None and status != "" and status not in VALID_PAGE_STATUSES:
        raise HTTPException(status_code=422, detail=f"Invalid status filter: {status!r}")
    with _open_db() as conn:
        try:
            return get_book_ledger(
                conn,
                book_id,
                status=status or None,
                offset=offset,
                limit=limit,
            )
        except KeyError as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from exc


@app.get("/api/textbooks/{book_id}/pages/{page_number}")
def api_textbook_page_detail(book_id: str, page_number: int) -> dict[str, Any]:
    with _open_db() as conn:
        try:
            return get_page_detail(conn, book_id, page_number)
        except (KeyError, LookupError) as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from exc


@app.post("/api/textbooks/{book_id}/ingest")
def api_textbook_ingest(book_id: str, payload: TextbookIngestRequest) -> dict[str, Any]:
    if (
        payload.start_page is not None
        and payload.end_page is not None
        and payload.end_page < payload.start_page
    ):
        raise HTTPException(status_code=422, detail="end_page must be >= start_page")
    gemini = GeminiClient() if payload.use_gemini else None
    with _open_db() as conn:
        try:
            return ingest_book_batch(
                conn,
                book_id,
                start_page=payload.start_page,
                end_page=payload.end_page,
                max_pages=payload.max_pages,
                retry_failed=payload.retry_failed,
                force=payload.force,
                use_gemini=payload.use_gemini,
                gemini_client=gemini,
            )
        except KeyError as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from exc


@app.get("/api/knowledge")
def api_knowledge_list(
    category: str | None = Query(default=None),
    stage: str | None = Query(default=None),
    search: str | None = Query(default=None),
    pinned_only: bool = Query(default=False),
) -> dict[str, Any]:
    with _open_db() as conn:
        return list_knowledge(
            conn,
            category=category or None,
            stage=stage or None,
            search=search or None,
            pinned_only=pinned_only,
        )


@app.get("/api/knowledge/random")
def api_knowledge_random(
    category: str | None = Query(default=None),
    stage: str | None = Query(default=None),
    exclude_id: str | None = Query(default=None),
    pinned_only: bool = Query(default=False),
) -> dict[str, Any]:
    with _open_db() as conn:
        try:
            return get_random_knowledge(
                conn,
                category=category or None,
                stage=stage or None,
                exclude_id=exclude_id or None,
                pinned_only=pinned_only,
                annotate=True,
            )
        except LookupError as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from exc


@app.post("/api/knowledge", status_code=201)
def api_knowledge_create(payload: KnowledgeCreateRequest) -> dict[str, Any]:
    with _open_db() as conn:
        try:
            return create_knowledge_item(conn, payload.model_dump())
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.patch("/api/knowledge/{item_id}")
def api_knowledge_update(item_id: str, payload: KnowledgeUpdateRequest) -> dict[str, Any]:
    with _open_db() as conn:
        try:
            return update_knowledge_item(conn, item_id, payload.model_dump(exclude_unset=True))
        except LookupError as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from exc
        except PermissionError as exc:
            raise HTTPException(status_code=403, detail=str(exc)) from exc
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.delete("/api/knowledge/{item_id}")
def api_knowledge_delete(item_id: str) -> dict[str, Any]:
    with _open_db() as conn:
        try:
            return delete_knowledge_item(conn, item_id)
        except LookupError as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from exc
        except PermissionError as exc:
            raise HTTPException(status_code=403, detail=str(exc)) from exc


@app.get("/api/resources")
def api_resources_list(
    category: str | None = Query(default=None),
    level: str | None = Query(default=None),
    search: str | None = Query(default=None),
    bookmarked_only: bool = Query(default=False),
) -> dict[str, Any]:
    with _open_db() as conn:
        return list_resources(
            conn,
            category=category or None,
            level=level or None,
            search=search or None,
            bookmarked_only=bookmarked_only,
        )


@app.post("/api/resources", status_code=201)
def api_resources_create(payload: ResourceCreateRequest) -> dict[str, Any]:
    with _open_db() as conn:
        try:
            return create_resource(conn, payload.model_dump())
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.patch("/api/resources/{resource_id}")
def api_resources_update(resource_id: str, payload: ResourceUpdateRequest) -> dict[str, Any]:
    with _open_db() as conn:
        try:
            return update_resource(conn, resource_id, payload.model_dump(exclude_unset=True))
        except LookupError as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from exc
        except PermissionError as exc:
            raise HTTPException(status_code=403, detail=str(exc)) from exc
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.delete("/api/resources/{resource_id}")
def api_resources_delete(resource_id: str) -> dict[str, Any]:
    with _open_db() as conn:
        try:
            return delete_resource(conn, resource_id)
        except LookupError as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from exc
        except PermissionError as exc:
            raise HTTPException(status_code=403, detail=str(exc)) from exc


_FRONTEND_DIST = Path(__file__).resolve().parents[2] / "frontend" / "dist"
if _FRONTEND_DIST.is_dir():
    app.mount("/", StaticFiles(directory=str(_FRONTEND_DIST), html=True), name="frontend")
