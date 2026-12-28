# Milestone 4 — German Knowledge Hub, Random Tips Spotlight, Personal Notes & Grammar/Vocab Resources

- **Base SHA**: `a1116de891578542693a389bd228145c488e6a9d`
- **Branch**: `feat/milestone-4-knowledge-hub-resources`
- **Complexity**: Medium
- **Worker Engine**: `gemini-helium-high`
- **Surface Mode**: `Operate` (matches existing DeutschCompanion studio UI)

## Goal
Deliver a complete German learning knowledge hub, random tip/note spotlight, personal note-taking, and curated grammar/vocabulary/immersion resource directory complementing the existing local PDF textbooks (`A1.1.pdf`–`B1.2.pdf`, `Grammatikaktiv.pdf`):
1. **Rich Trilingual Knowledge Base (DE/EN/VI)** seeded idempotently in SQLite (`42` curated items across `efficiency_tip`, `grammar_hack`, `false_friend`, `fun_fact`, `culture_note`) + **Personal Notes CRUD** (`personal_note` or any category, create/edit/pin/delete).
2. **Random Spotlight Everywhere**: Dedicated `/api/knowledge/random` endpoint (anti-repeat via `exclude_id`, live `[der/die/das]` annotation of `example_de` via `german_tagger`, optional `category`/`stage`/`pinned_only` filters) surfaced via a reusable `RandomTipSpotlight` component inside:
   - `PracticeArena` (below the exercise card, zero clutter above the fold)
   - `PopupMode` (compact spotlight in the macOS daemon popup)
   - `KnowledgeHub` page (new 6th nav tab `Tips & Notes`, full browse/search/filter/pin/CRUD workspace)
   - Non-breaking `tip` field attached to `GET /api/daemon/ticker` (keeping all existing keys unchanged so Swift `TickerWord` decodes cleanly).
3. **Curated Grammar + Vocab + Immersion Resources (`25` verified authoritative resources + custom user resources CRUD)** integrated directly alongside PDF Textbooks via a segmented `PDF Textbooks | Grammar & Vocab Resources` view switcher in `Textbooks.tsx` (preserving `PDF Textbooks` as default view so all existing `Textbooks.test.tsx` tests pass unmodified).
4. **Collateral Bug Fix**: Remove the stray `{tab === "textbooks" && <Textbooks ... />}` block accidentally left inside the `if (isPopup)` return branch in `frontend/src/App.tsx` (lines 125–136).

---

## Step 1: Backend Schema & Curated Seed Data (RED -> GREEN)

### Files to Create / Modify
- `backend/app/db.py`
- `backend/app/knowledge_seed.py` (new)
- `backend/tests/test_knowledge_and_resources.py` (new — write failing tests FIRST!)

### Schema Additions in `backend/app/db.py`
Add two tables to `SCHEMA_SQL`:
```sql
CREATE TABLE IF NOT EXISTS knowledge_items (
    id TEXT PRIMARY KEY,
    category TEXT NOT NULL,
    stage_code TEXT NOT NULL DEFAULT 'ALL',
    title_en TEXT NOT NULL,
    title_vi TEXT NOT NULL DEFAULT '',
    body_en TEXT NOT NULL,
    body_vi TEXT NOT NULL DEFAULT '',
    example_de TEXT NOT NULL DEFAULT '',
    example_en TEXT NOT NULL DEFAULT '',
    example_vi TEXT NOT NULL DEFAULT '',
    tags_json TEXT NOT NULL DEFAULT '[]',
    is_builtin INTEGER NOT NULL DEFAULT 0,
    is_pinned INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS learning_resources (
    id TEXT PRIMARY KEY,
    category TEXT NOT NULL,
    level_range TEXT NOT NULL DEFAULT 'A1-B2',
    title TEXT NOT NULL,
    url TEXT NOT NULL,
    description_en TEXT NOT NULL,
    description_vi TEXT NOT NULL DEFAULT '',
    how_to_use_en TEXT NOT NULL DEFAULT '',
    how_to_use_vi TEXT NOT NULL DEFAULT '',
    is_free INTEGER NOT NULL DEFAULT 1,
    is_builtin INTEGER NOT NULL DEFAULT 0,
    is_bookmarked INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
);
```
Call `seed_knowledge_and_resources(conn)` at the end of `seed_database(conn)` using `INSERT OR IGNORE` so seeding is 100% idempotent and never overwrites user pins/bookmarks/notes.

### Curated Seed Data in `backend/app/knowledge_seed.py`
Define constants:
- `KNOWLEDGE_CATEGORIES = ("efficiency_tip", "grammar_hack", "false_friend", "fun_fact", "culture_note", "personal_note")`
- `RESOURCE_CATEGORIES = ("grammar", "vocab", "dictionary", "listening", "reading", "exam")`

Seed **42 built-in `knowledge_items`** (`is_builtin=1`), every item having crisp, accurate `title_en`, `title_vi`, `body_en`, `body_vi`, `example_de`, `example_en`, `example_vi`, `stage_code` (`ALL` or specific stage like `A1.1`, `A2.1`, `B1.1`), and `tags`:
1. **`efficiency_tip` (10 items)**:
   - `tip_article_color_chunk`: Always learn nouns as `[article] + Noun + Plural` with blue/red/green visual color coding (never bare nouns). Example: `der Tisch (die Tische), die Tür (die Türen), das Buch (die Bücher)`.
   - `tip_gender_suffix_8020`: 80/20 Gender Suffix Hack (`-ung/-heit/-keit/-schaft/-ion/-tät` = `die`; `-chen/-lein/-ment/-um` = `das`; `-er/-ling/-ismus/-or` = `der`; compound nouns take the LAST noun's gender). Example: `die Zeitung, das Mädchen, der Frühling, die Haustür`.
   - `tip_active_recall_out_loud`: Active Recall + Speaking Out Loud (Production Effect) beats passive rereading 3x — say the full sentence aloud before checking. Example: `Ich spreche jeden Satz laut aus.`
   - `tip_youtube_shadowing`: Comprehensible Input (i+1) + YouTube Shadowing — watch with DE/VI/EN overlay, replay 30s at 0.85x, mimic rhythm, save 3–5 chunks. Example: `Ich wiederhole den Satz direkt nach dem Sprecher.`
   - `tip_verb_case_chunks`: Learn Verbs with Case & Preposition Chunks (`warten auf + Akk`, `helfen + Dat`, `sich interessieren für + Akk`), not bare infinitives. Example: `Ich warte auf den Bus und helfe meinem Freund.`
   - `tip_micro_sessions`: 3×10 min Daily Micro-Sessions (using the Daemon popup) beat 1×2 h weekend cramming for long-term SM-2 retention. Example: `Jeden Tag zehn Minuten üben bringt mehr als zwei Stunden am Sonntag.`
   - `tip_three_sentence_diary`: Daily 3-Sentence *Tagebuch* — write 3 short sentences using today's grammar target (e.g. `weil` or `Perfekt`) to force active output. Example: `Heute bin ich früh aufgestanden, weil ich Deutsch lernen wollte.`
   - `tip_umlaut_lip_trick`: Pronunciation Shortcut for `ü`, `ö`, `ch`: say English `"ee"` then round lips for `ü`; say `"ay"` then round lips for `ö`; soft `ch` after `i/e/ä/ö/ü` vs back `ch` after `a/o/u`. Example: `die Tür, schön, ich, das Buch`.
   - `tip_exam_redemittel`: Goethe/telc Exam Hack — memorize 12 reusable *Redemittel* connectors (`Meiner Meinung nach...`, `Einerseits..., andererseits...`, `Zusammenfassend...`) for B1/B2 Schreiben & Sprechen. Example: `Meiner Meinung nach ist tägliches Üben sehr effektiv.`
   - `tip_textbook_drill_loop`: Pair 1 page of *Grammatikaktiv* or *A1–B1* PDF with 5 immediate Practice Arena drills to turn passive rules into reflexes. Example: `Zuerst lese ich die Regel im Buch, dann mache ich fünf Übungen.`

2. **`grammar_hack` (10 items)**:
   - `hack_v2_rule`: V2 Golden Rule — in main clauses, the conjugated verb is ALWAYS Position 2 (not Word 2). Example: `Am Montag fahre ich mit dem Zug nach Berlin.`
   - `hack_tekamolo`: TeKaMoLo Adverb Order — **Te**mporal (wann?) → **Ka**usal (warum?) → **Mo**dal (wie?) → **Lo**kal (wo/wohin?). Example: `Ich fahre heute wegen des Regens mit dem Bus zur Arbeit.`
   - `hack_nebensatz_vs_aduso`: Nebensatz Kick (`weil, dass, obwohl, wenn, damit` send verb to the very end) vs ADUSO (`aber, denn, und, sondern, oder` = Position 0, no word order change). Example: `Ich bleibe zu Hause, weil ich müde bin, aber mein Freund geht ins Kino.`
   - `hack_wechselpraepositionen`: 9 Two-Way Prepositions (`an, auf, hinter, in, neben, über, unter, vor, zwischen`): **Wo?** (location) = Dativ; **Wohin?** (movement) = Akkusativ. Example: `Das Buch liegt auf dem Tisch. Ich lege das Buch auf den Tisch.`
   - `hack_dativ_plural_n`: Dativ Plural always adds `-n` to the noun (unless plural already ends in `-n` or `-s`). Example: `Ich spiele mit den Kindern und wohne in den Häusern.`
   - `hack_perfekt_haben_sein`: Perfekt `haben` vs `sein` — use `sein` for A→B movement (`gehen, fahren, fliegen`), state changes (`aufwachen, werden, einschlafen`), and `sein/bleiben/passieren`. Example: `Gestern bin ich nach München gefahren und habe dort Freunde getroffen.`
   - `hack_modal_particles`: Modal Particles (`doch, mal, eben, halt, ja, schon`) carry emotion & friendliness — unstressed, never start a sentence. Example: `Komm mal kurz her! Das weißt du doch schon.`
   - `hack_konjunktiv2_survival`: Konjunktiv II Survival Pack — learn 6 forms (`würde + Infinitiv`, `hätte`, `wäre`, `könnte`, `sollte`, `müsste`) to handle 95% of polite/hypothetical B1–B2 speech. Example: `Könnten Sie mir bitte helfen? Ich hätte gern einen Kaffee.`
   - `hack_separable_verbs`: Separable Verbs (`aufmachen, anrufen, einkaufen`): prefix jumps to the end in main clause, stays glued with modal verbs and `weil`-clauses. Example: `Ich rufe dich morgen an, weil ich heute lange arbeiten muss.`
   - `hack_negation_nicht_kein`: `kein` vs `nicht` — use `kein` to negate nouns with `ein/eine` or no article; use `nicht` for verbs, adjectives, definite articles, and possessives. Example: `Ich habe keine Zeit, aber ich bin nicht müde.`

3. **`false_friend` (7 items)**:
   - `ff_bekommen`: `bekommen` ≠ become! It means **to receive / get** (`werden` = to become). Example: `Ich bekomme einen Kaffee, bitte!`
   - `ff_aktuell`: `aktuell` ≠ actually! It means **current / up-to-date** (`eigentlich` = actually). Example: `Die aktuellen Nachrichten sind sehr interessant.`
   - `ff_gift`: `das Gift` ≠ gift! It means **poison** (`das Geschenk` = gift/present). Example: `Vorsicht, diese Pflanze enthält Gift! Das Geschenk liegt auf dem Tisch.`
   - `ff_fast`: `fast` ≠ fast! It means **almost / nearly** (`schnell` = fast). Example: `Ich bin fast fertig mit der Aufgabe.`
   - `ff_sensibel`: `sensibel` ≠ sensible! It means **sensitive** (`vernünftig` = sensible). Example: `Sie ist ein sehr sensibler Mensch.`
   - `ff_chef`: `der Chef` ≠ chef! It means **boss / manager** (`der Koch / die Köchin` = chef/cook). Example: `Mein Chef hat heute ein wichtiges Meeting.`
   - `ff_gymnasium`: `das Gymnasium` ≠ gym! It means **academic secondary school** (`das Fitnessstudio` = gym). Example: `Nach der Grundschule geht er aufs Gymnasium.`

4. **`fun_fact` (9 items)**:
   - `fun_feierabend`: *der Feierabend* — literally "celebration evening": the blissful moment work ends for the day. Example: `Endlich Feierabend! Schönen Feierabend noch!`
   - `fun_ohrwurm`: *der Ohrwurm* — literally "earworm": a catchy song looping endlessly in your head. Example: `Dieses Lied ist ein echter Ohrwurm.`
   - `fun_fernweh`: *das Fernweh* — literally "far-ache": the opposite of *Heimweh* (homesickness), an ache to travel far away. Example: `Im Winter bekomme ich immer Fernweh.`
   - `fun_kummerspeck`: *der Kummerspeck* — literally "grief bacon": extra weight gained from emotional comfort eating. Example: `Nach dem Stress habe ich etwas Kummerspeck angesetzt.`
   - `fun_verschlimmbessern`: *verschlimmbessern* — a blend of *verschlimmern* (worsen) + *verbessern* (improve): making something worse while trying to fix it. Example: `Bitte verschlimmbessere den Code nicht!`
   - `fun_treppenwitz`: *der Treppenwitz* — "staircase wit": thinking of the perfect witty comeback only when walking down the stairs afterward. Example: `Mir ist die perfekte Antwort erst auf der Treppe eingefallen — ein klassischer Treppenwitz.`
   - `fun_komposita_lego`: Compound Noun Lego (*Komposita*) — German stacks nouns cleanly (*Handschuh* = hand-shoe = glove; *Kühlschrank* = cool-cupboard = fridge; *Schildkröte* = shield-toad = turtle), and the LAST noun sets the gender. Example: `Der Kühlschrank, der Handschuh und die Schildkröte.`
   - `fun_jein`: *Jein* (`Ja` + `Nein`) — an official Duden word for "yes and no / sort of". Example: `Hat dir der Film gefallen? Jein, das Ende war komisch.`
   - `fun_spoken_contractions`: Real Spoken Contractions — everyday Germans shorten syllables (`ich habe es` → `ich hab's`, `wie geht es` → `wie geht's`, `ein/eine` → `'n / 'ne`). Example: `Wie geht's dir? Ich hab's endlich verstanden!`

5. **`culture_note` (6 items)**:
   - `cult_du_sie`: *du* vs *Sie* Etiquette — default to *Sie* with strangers, officials, and elders; the older or senior person offers *das Du*. Example: `Wollen wir uns duzen? Gern, ich bin Anna.`
   - `cult_regional_greetings`: Regional Greetings — *Moin* (North, any hour!), *Servus / Grüß Gott* (Bavaria & Austria), *Grüezi* (Switzerland), *Hallo* (everywhere). Example: `Moin aus Hamburg und Servus aus München!`
   - `cult_pfand`: *das Pfand* (Bottle Deposit) — return marked plastic/glass bottles and cans to supermarket *Pfandautomaten* for 0.08€–0.25€ back. Example: `Ich bringe die leeren Flaschen zum Pfandautomaten.`
   - `cult_ruhezeit`: *Ruhezeit* & *Sonntagsruhe* — quiet hours (typically 22:00–06:00 and all Sunday): avoid vacuuming, drilling, or throwing glass in recycling bins; most shops close on Sunday. Example: `Am Sonntag sind die Supermärkte geschlossen, weil Ruhezeit ist.`
   - `cult_stosslueften`: *Stoßlüften* — opening windows wide for 5–10 minutes twice daily (instead of tilting *auf Kipp*) to refresh indoor air and prevent mold. Example: `Morgens mache ich immer fünf Minuten Stoßlüften.`
   - `cult_doch_magic`: *Doch!* — the indispensable German counter-word to reply "Yes, actually!" to a negative question or statement. Example: `Kommst du heute nicht mit? — Doch, ich komme gern mit!`

Seed **25 built-in `learning_resources`** (`is_builtin=1`) with verified canonical HTTPS URLs across all 6 categories (`grammar`, `vocab`, `dictionary`, `listening`, `reading`, `exam`):
- **Grammar (7)**:
  1. `res_dw_nicos_weg`: Deutsche Welle — Nicos Weg (`https://learngerman.dw.com/en/nicos-weg/c-36519789`, `A1-B1`)
  2. `res_schubert`: Schubert-Verlag Online-Übungen (`https://www.schubert-verlag.de/aufgaben/index.htm`, `A1-C2`)
  3. `res_lingolia`: Lingolia Deutsch Grammar (`https://deutsch.lingolia.com/en/grammar`, `A1-B2`)
  4. `res_mein_deutschbuch`: mein-deutschbuch.de (`https://mein-deutschbuch.de/`, `A1-C1`)
  5. `res_verbformen`: Verbformen / Netzverb (`https://www.verbformen.com/`, `A1-C2`)
  6. `res_deutschakademie`: DeutschAkademie Online Course (`https://www.deutschakademie.de/online-deutschkurs/`, `A1-C1`)
  7. `res_grammis`: IDS Mannheim Grammis (`https://grammis.ids-mannheim.de/`, `B1-C2`)
- **Vocab (4)**:
  8. `res_goethe_wordlists`: Goethe-Institut Exam Wordlists & Prep (`https://www.goethe.de/en/spr/kup/prf/prf.html`, `A1-C2`)
  9. `res_anki_german`: AnkiWeb Shared German Frequency & Goethe Decks (`https://ankiweb.net/shared/decks?search=german`, `A1-B2`)
  10. `res_seedlang`: Seedlang by Easy German (`https://www.seedlang.com/`, `A1-B2`, `is_free=0` freemium)
  11. `res_dw_deutschtrainer`: DW Deutschtrainer Vocabulary (`https://learngerman.dw.com/en/deutschtrainer/c-56705009`, `A1-A2`)
- **Dictionary (4)**:
  12. `res_dwds`: DWDS — Digitales Wörterbuch der deutschen Sprache (`https://www.dwds.de/`, `A2-C2`)
  13. `res_duden`: Duden Online (`https://www.duden.de/`, `A2-C2`)
  14. `res_dict_cc`: dict.cc Bilingual Dictionary + Audio (`https://www.dict.cc/`, `A1-C2`)
  15. `res_leo`: LEO Dictionary & Declension Tables (`https://dict.leo.org/englisch-deutsch/`, `A1-C2`)
  16. `res_linguee`: Linguee Context Examples (`https://www.linguee.com/english-german`, `A2-C2`) — makes 5 dictionary!
- **Listening (5)**:
  17. `res_easy_german`: Easy German YouTube Channel (`https://www.youtube.com/@EasyGerman`, `A1-B2`)
  18. `res_your_german_teacher`: YourGermanTeacher YouTube (`https://www.youtube.com/@YourGermanTeacher`, `A1-B2`)
  19. `res_slow_german`: Slow German Podcast (Annik Rubens) (`https://slowgerman.com/`, `A2-B2`)
  20. `res_dw_langsam`: DW Langsam gesprochene Nachrichten (`https://learngerman.dw.com/de/langsam-gesprochene-nachrichten/s-60040332`, `B1-B2`)
  21. `res_tagesschau_einfach`: Tagesschau in Einfacher Sprache (`https://www.tagesschau.de/multimedia/sendung/tagesschau_in_einfacher_sprache`, `A2-B1`)
  22. `res_kurzgesagt_de`: Dinge Erklärt — Kurzgesagt DE (`https://www.youtube.com/@DingeErklaert`, `B1-C1`) — makes 6 listening!
- **Reading (2)**:
  23. `res_nachrichtenleicht`: Nachrichtenleicht (Deutschlandfunk) (`https://www.nachrichtenleicht.de/`, `A2-B1`)
  24. `res_goethe_onleihe`: Goethe-Institut Onleihe Digital Library (`https://www.goethe.de/en/kul/bib/onl.html`, `A1-C2`)
- **Exam (1 — plus Goethe above)**:
  25. `res_telc`: telc Deutsch Official Practice Exams (`https://www.telc.net/pruefungsteilnehmende/sprachpruefungen/pruefungen/`, `A1-C1`)

---

## Step 2: Backend Service & FastAPI Endpoints (RED -> GREEN)

### Files to Create / Modify
- `backend/app/services/knowledge_service.py` (new)
- `backend/app/main.py`
- `backend/tests/test_knowledge_and_resources.py`

### Service Functions (`backend/app/services/knowledge_service.py`)
All SQL queries MUST be strictly parameterized (`?`).
- `list_knowledge(conn, *, category=None, stage=None, search=None, pinned_only=False) -> dict[str, Any]`:
  Returns `{"total": int, "counts_by_category": dict[str, int], "items": list[dict]}`. Ordered by `is_pinned DESC, is_builtin ASC, created_at DESC, id ASC` (pinned & user notes float up!).
- `get_random_knowledge(conn, *, category=None, stage=None, exclude_id=None, pinned_only=False, annotate=True) -> dict[str, Any]`:
  Picks a random matching item; if >1 match exists and `exclude_id` is provided, excludes `exclude_id` so shuffle always advances! If `annotate=True` and `example_de` is non-empty, attaches `annotated_example = annotate_text(example_de, conn)["tokens"]` (reusing `app.nlp.german_tagger.annotate_text`). Raises `LookupError` if no item matches.
- `create_knowledge_item(conn, payload: dict[str, Any]) -> dict[str, Any]`:
  Validates `category in KNOWLEDGE_CATEGORIES` (default `"personal_note"`), strips and requires non-empty `title_en` and `body_en`, normalizes `stage_code` (`ALL` or valid stage `A1.1`..`B2.2`), inserts with `is_builtin=0`, returns full serialized item with `annotated_example`.
- `update_knowledge_item(conn, item_id: str, payload: dict[str, Any]) -> dict[str, Any]`:
  - Raises `LookupError` if not found.
  - Allows updating `is_pinned` on ANY item (both built-in and custom).
  - If any content field (`title_en`, `title_vi`, `body_en`, `body_vi`, `example_de`, `example_en`, `example_vi`, `category`, `stage_code`, `tags`) is provided for an `is_builtin == 1` item, raises `PermissionError("Built-in knowledge items cannot be edited; only pinning is allowed.")`.
- `delete_knowledge_item(conn, item_id: str) -> dict[str, Any]`:
  - Raises `LookupError` if not found; raises `PermissionError` if `is_builtin == 1`. Deletes custom item and returns `{"deleted": True, "id": item_id}`.
- `list_resources(conn, *, category=None, level=None, search=None, bookmarked_only=False) -> dict[str, Any]`:
  Returns `{"total": int, "counts_by_category": dict[str, int], "resources": list[dict]}`. Ordered by `is_bookmarked DESC, is_builtin ASC, category ASC, title ASC`.
- `create_resource(conn, payload: dict[str, Any]) -> dict[str, Any]`:
  Validates `category in RESOURCE_CATEGORIES`, non-empty `title`, non-empty `description_en`, and `url` parsed via `urllib.parse.urlparse` requiring `scheme in ("http", "https")` and non-empty `netloc` (rejects `javascript:`, `data:`, malformed URLs with `ValueError`). Inserts with `is_builtin=0`.
- `update_resource(conn, resource_id: str, payload: dict[str, Any]) -> dict[str, Any]`:
  Allows `is_bookmarked` toggle on ANY resource; content edits only on custom (`is_builtin == 0`) resources (re-validates URL/category if changed; raises `PermissionError` on built-in content edit).
- `delete_resource(conn, resource_id: str) -> dict[str, Any]`:
  Raises `LookupError` if not found; raises `PermissionError` if `is_builtin == 1`.

### Routes in `backend/app/main.py`
- `GET /api/knowledge` (`category`, `stage`, `search`, `pinned_only`)
- `GET /api/knowledge/random` (`category`, `stage`, `exclude_id`, `pinned_only`) -> `404` if no matching item
- `POST /api/knowledge` (status `201`) -> `400` on validation error
- `PATCH /api/knowledge/{item_id}` -> `404` / `403` / `400`
- `DELETE /api/knowledge/{item_id}` -> `404` / `403`
- `GET /api/resources` (`category`, `level`, `search`, `bookmarked_only`)
- `POST /api/resources` (status `201`) -> `400` on invalid URL / category
- `PATCH /api/resources/{resource_id}` -> `404` / `403` / `400`
- `DELETE /api/resources/{resource_id}` -> `404` / `403`
- In `GET /api/daemon/ticker`: keep ALL existing fields identically and append a non-breaking `"tip"` object (`id`, `category`, `title_en`, `title_vi`, `body_en`, `body_vi`, `example_de`) selected via `get_random_knowledge(conn, annotate=False)` (falling back to `None` if table empty).

### Backend Unit & Integration Tests (`backend/tests/test_knowledge_and_resources.py`)
Must verify:
1. Seed idempotency: running `seed_database` twice yields exact `42` built-in knowledge items across all 5 categories and `25` built-in resources across all 6 categories, with zero duplicate rows.
2. `GET /api/knowledge` filtering by `category`, `stage`, `search`, and `pinned_only`.
3. `GET /api/knowledge/random` anti-repeat with `exclude_id` AND live `[der/die/das]` `annotated_example` tokens when `example_de` contains a German noun.
4. Personal Note lifecycle: `POST /api/knowledge` (`201`) -> appears in `GET /api/knowledge?category=personal_note` -> `PATCH` edit + pin -> `DELETE` (`200`) -> `404` after delete.
5. Built-in protection: pinning a built-in tip via `PATCH` succeeds (`200`), editing built-in body returns `403`, deleting built-in returns `403`.
6. Resource lifecycle & security: `POST /api/resources` rejects `javascript:alert(1)` and `ftp://example.com` with `400`; accepts `https://...` (`201`); bookmarking built-in resource succeeds (`200`); deleting built-in resource returns `403`; deleting custom resource succeeds (`200`).
7. `GET /api/daemon/ticker` preserves all legacy keys AND includes non-null `tip` payload.

---

## Step 3: Frontend Types, API Client & Reusable Components (RED -> GREEN)

### Files to Create / Modify
- `frontend/src/types.ts` — add `KnowledgeCategory`, `KnowledgeItem`, `KnowledgeListResponse`, `KnowledgeCreateRequest`, `KnowledgeUpdateRequest`, `ResourceCategory`, `LearningResource`, `ResourceListResponse`, `ResourceCreateRequest`, `ResourceUpdateRequest`, optional `tip?` on `TickerItem`.
- `frontend/src/api/client.ts` — add `listKnowledge`, `getRandomKnowledge`, `createKnowledge`, `updateKnowledge`, `deleteKnowledge`, `listResources`, `createResource`, `updateResource`, `deleteResource`.
- `frontend/src/components/RandomTipSpotlight.tsx` (new)
- `frontend/src/components/ResourcesPanel.tsx` (new)
- `frontend/src/pages/KnowledgeHub.tsx` (new)
- `frontend/src/pages/PracticeArena.tsx` — render `<RandomTipSpotlight stage={activeStage} onOpenHub={onOpenHub} />` cleanly below the main exercise card.
- `frontend/src/pages/PopupMode.tsx` — render `<RandomTipSpotlight compact stage={activeStage} />` below the exercise card.
- `frontend/src/pages/Textbooks.tsx` — add clean segmented `role="tablist"` switcher at top: `PDF Textbooks` (default) | `Grammar & Vocab Resources` (renders `<ResourcesPanel />`). Keep all existing PDF Textbooks markup and behavior intact when `PDF Textbooks` is selected.
- `frontend/src/App.tsx`:
  - Fix collateral bug: remove stray `{tab === "textbooks" && <Textbooks ... />}` inside `if (isPopup)`.
  - Add 6th nav tab `{ id: "hub", label: "Tips & Notes", Icon: Lightbulb }` and render `<KnowledgeHub activeStage={activeStage} onOpenResources={() => setTab("textbooks")} />` when `tab === "hub"`.
  - Pass `onOpenHub={() => setTab("hub")}` into `<PracticeArena />`.

### Frontend Design Craft Rules (Mandatory — `frontend-design` skill)
- **Surface mode**: `Operate` — open directly into controls/content, zero marketing hero.
- **Reuse existing design tokens** in `frontend/src/index.css` (`--bg`, `--surface`, `--surface-subtle`, `--border`, `--text`, `--muted`, `--accent`, `--der-*`, `--die-*`, `--das-*`). Zero raw hex colors in JSX/TSX.
- **No decorative chips/badges/eyebrows**: Start sections directly with `<h2>`/`<h3>`, use sentence case, keep filter toolbars to **one unified row** (`flex flex-wrap items-center gap-2`), use native `<select>` for category filters, use whitespace + `1px` borders (zero card-in-card nesting).
- **Accessibility & touch bounds**: All buttons `min-h-11` (`>= 44px`), `cursor-pointer`, `whitespace-nowrap shrink-0` on multi-word buttons, `aria-label` on icon-only buttons, visible `<label>` (or `sr-only` with proper `htmlFor`) on inputs, safe external links (`rel="noopener noreferrer"`), both light & dark themes >= 4.5:1 contrast.
- **No em dashes (`—`) or spaced en dashes** in generated UI strings (use colons, commas, or clean punctuation).

### Frontend Tests (`frontend/src/pages/KnowledgeHub.test.tsx` — new)
Must verify:
1. `RandomTipSpotlight` renders a random tip with EN/VI text and `[der/die/das]` annotated example, calls `getRandomKnowledge({ exclude_id: ... })` on Shuffle click, and calls `updateKnowledge` on Pin click.
2. `KnowledgeHub` loads tips, filters by category/search, creates a new personal note (including umlaut button insertion), and deletes a custom note while NOT rendering a Delete button on built-in tips.
3. `ResourcesPanel` (and `Textbooks` switcher tab `"Grammar & Vocab Resources"`) renders curated grammar/vocab resources, filters by category, bookmarks a resource, adds a custom HTTPS resource, and shows validation error on non-HTTP(S) URL.
4. Existing test suites (`PracticeArena.test.tsx`, `PopupAndExam.test.tsx`, `Textbooks.test.tsx`, `GermanAnnotatedText.test.tsx`, `client.test.ts`) all remain 100% green!

---

## Step 4: Verification Gates (Mandatory Before Finishing)
Run each check independently (`;` not `&&`) and confirm all pass:
1. **Backend tests + lint/format**:
   - `cd backend && uv run pytest -q --tb=short --no-header`
   - `cd backend && uv run ruff check --fix -q && uv run ruff format -q`
2. **Frontend tests + typecheck + build + format**:
   - `cd frontend && npx --no-install prettier --write src/`
   - `cd frontend && npx --no-install vitest run`
   - `cd frontend && npx --no-install -p typescript tsc --noEmit --pretty false && npm run build`
3. **Swift daemon tests** (confirm zero regression on `TickerWord` decoding):
   - `cd macos-daemon && swift test`
4. **UI Verification Gates**:
   - `~/.gemini/skills/impeccable/scripts/impeccable detect frontend/src` (exit 0)
   - `python3 ~/.gemini/skills/ui-ux-pro-max/scripts/ui_audit.py frontend/src` (0 violations)
   - Start backend serving built `frontend/dist` on a temp port (e.g. `127.0.0.1:8769`), verify live `curl` responses for `/api/knowledge/random` and `/api/resources`, run `~/.gemini/skills/impeccable/scripts/impeccable shot http://127.0.0.1:8769 --full --out /tmp/ui-shots` (or Brave headless screenshot), and stop the temp server cleanly.
5. **Anti-Cheat QA**:
   - Confirm no weakened assertions, no mocked SUTs, all new & existing tests green.
   - Stage and commit cleanly on `feat/milestone-4-knowledge-hub-resources` with a conventional commit message (or leave ready? Commit cleanly on the feature branch so Lead reviews `BASE_SHA..HEAD`).

---

## Review Focus (Top 5 Edge Cases / Failure Modes)
1. **Random shuffle repeat & empty filter**: Calling `GET /api/knowledge/random?exclude_id=<id>` must never return the same item if >=2 items match; if only 1 item matches, return that 1 item cleanly instead of 404; if 0 items match (e.g. `pinned_only=true` with no pins), return `404` cleanly and handle gracefully in UI.
2. **URL scheme XSS injection on custom resources**: `POST /api/resources` and `PATCH /api/resources/{id}` must reject `javascript:`, `data:`, `file:`, and scheme-less strings with `400`, and frontend links must use `target="_blank" rel="noopener noreferrer"`.
3. **Built-in protection vs pinning/bookmarking**: Built-in tips/resources cannot be deleted or have their text overwritten (`403`), but users MUST be able to pin built-in tips and bookmark built-in resources (`200`).
4. **Zero regression on existing tests & Swift daemon**: `Textbooks.tsx` must default to `PDF Textbooks`, `PracticeArena.tsx` and `PopupMode.tsx` must not break when `getRandomKnowledge` rejects in mocked unit tests, and `GET /api/daemon/ticker` must keep all legacy keys intact.
5. **UI layout & theme contrast**: Adding a 6th nav tab (`Tips & Notes`) and the `RandomTipSpotlight` card must maintain single-line desktop nav, zero horizontal overflow on 390px mobile, >= 44px targets, and 0 violations in `impeccable detect` and `ui_audit.py` across both light and dark modes.
