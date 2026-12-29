# Plan M5J: Real-Time Web <-> Popup Progress Sync + Full Official Goethe A1.1 Offline Core Pack (~300 Words)

Complexity: Medium
Worker Engine: gemini-helium-high
Base SHA: 829ab39

## Goal
1. **True Web <-> macOS Popup Learning Sync (`backend/` + `frontend/`)**:
   - Right now `GET /api/stages/{code}/curriculum` orders `vocab_items` alphabetically (`ORDER BY lemma`), so every reload in Brave or the macOS popup starts back at `das Angebot` even after the user already remembered it!
   - **Backend (`backend/app/main.py`)**:
     - Upgrade `GET /api/stages/{code}/curriculum` so it LEFT JOINs `user_vocab_mastery` (`u.vocab_id = v.id`) and exposes `learned: bool` (`COALESCE(u.correct_count, 0) > 0`), `attempts: int`, `mastery_score: float`, `next_review_at: str | None` on each vocab item, AND orders by:
       1. Due-for-review words (`u.next_review_at IS NOT NULL AND u.next_review_at <= now_iso`) FIRST (SRS spaced repetition!),
       2. Unlearned words (`COALESCE(u.correct_count, 0) = 0`) NEXT (so neither Brave nor the macOS popup ever repeats words you just learned!),
       3. Already-remembered words (`COALESCE(u.correct_count, 0) > 0`) LAST (`ORDER BY COALESCE(u.next_review_at, '') ASC, v.lemma ASC`)!
     - Also return `learned_vocab_count` on `stage` (or top-level in curriculum response) so the UI can show real progress (`e.g. 5/300 learned`).
   - **Frontend (`frontend/src/pages/LearnStudio.tsx` & `frontend/src/pages/PopupMode.tsx` & `frontend/src/types.ts`)**:
     - Add optional `learned?: boolean`, `attempts?: number`, `mastery_score?: number` to `VocabItem` in `types.ts`.
     - In `LearnStudio.tsx` (`handleRemembered`): when the user clicks **"I remember it"** on a word in `2. Remember`, call `void completeHabitQuiz({ vocab_ids: [current.id], correct_count: 1, source: "learn" }).catch(() => undefined)` (in addition to `recordWordEncounter`!) so `user_vocab_mastery` is immediately updated in SQLite!
     - That way: if you learn `das Angebot`, `der Bahnhof`, `das Bett` in Brave, the very next time you open the macOS Break Popup (or refresh Brave), SQLite automatically puts the **next unlearned words** at index 0! And vice versa: if you learn 3 words in the macOS Break Popup, refreshing Brave skips right past them to the next new words!
     - Also sync `dc_write_rep_target` via a small backend setting OR keep localStorage (`WKWebView` and Brave have separate localStorage, so add optional `write_rep_target` integer column/field on `daemon_state` or keep localStorage fast — actually adding `GET/POST /api/prefs` or returning `write_rep_target` in `GET /api/stats` takes 10 lines and makes your chosen rep target (`3x` / `5x` / `10x` / `Unlimited`) sync seamlessly between Brave and the macOS popup too! Let's add `GET /api/prefs` and `PUT /api/prefs` storing `write_rep_target` in a tiny `user_prefs (key TEXT PRIMARY KEY, value TEXT)` SQLite table so rep target syncs across Brave and macOS `WKWebView`!).
2. **Full Official Goethe A1.1 Offline Core Pack (~300 Curated Trilingual Words)** (`backend/app/a11_core_seed.py` wired idempotently into `db.py` `seed_database`):
   - Create `backend/app/a11_core_seed.py` with **~260 additional high-frequency, accurate official Goethe-Zertifikat A1.1 words** (bringing `A1.1` from `42` to **~300 total unique words**!) organized cleanly by everyday beginner themes:
     - Greetings, pronouns & basic connectors/question words (*wer, was, wo, wann, warum, wie, heute, morgen, gestern, jetzt, immer, oft, manchmal, nie, schon, noch, hier, dort, bitte, danke, Entschuldigung*)
     - Numbers, time, days, months, seasons (*Montag..Sonntag, Woche, Monat, Jahr, Stunde, Minute, Uhr, Morgen, Abend, Nacht, Frühling, Sommer, Herbst, Winter*)
     - Family, people & personal info (*Familie, Vater, Eltern, Bruder, Schwester, Sohn, Tochter, Freund, Nachbar, Name, Vorname, Adresse, Geburtstag, Alter, Beruf, Land, Sprache*)
     - Food, drinks & supermarket (*Wasser, Tee, Milch, Saft, Bier, Wein, Brot, Brötchen, Käse, Ei, Fleisch, Fisch, Hähnchen, Reis, Nudeln, Kartoffel, Gemüse, Obst, Apfel, Banane, Tomate, Salat, Suppe, Zucker, Salz, Butter, Öl, Frühstück, Mittagessen, Abendessen, Restaurant, Speisekarte, Rechnung, Hunger, Durst*)
     - Home, furniture & daily objects (*Haus, Zimmer, Küche, Bad, Schlafzimmer, Balkon, Tisch, Stuhl, Schrank, Sofa, Lampe, Fenster, Schlüssel, Handy, Computer, Buch, Stift, Papier, Tasche, Brille, Kleidung, Jacke, Hose, Hemd, Schuhe*)
     - City, transport & directions (*Stadt, Straße, Platz, Ampel, Bus, U-Bahn, S-Bahn, Auto, Fahrrad, Taxi, Flughafen, Ticket, Fahrkarte, Richtung, links, rechts, geradeaus, nah, weit, Supermarkt, Bäckerei, Apotheke, Bank, Post, Krankenhaus, Polizei, Schule, Universität, Park*)
     - Body, health & weather (*Kopf, Auge, Ohr, Nase, Mund, Hand, Fuß, Bauch, Rücken, Arzt, Medizin, Schmerz, Fieber, gesund, krank, Wetter, Sonne, Regen, Schnee, Wind, Wolke, warm, kalt, heiß*)
     - Essential A1.1 Verbs & Adjectives (*sein, haben, werden, können, müssen, wollen, dürfen, sollen, mögen, gehen, kommen, fahren, fliegen, laufen, bleiben, wohnen, leben, arbeiten, lernen, studieren, lesen, schreiben, hören, sehen, sprechen, sagen, fragen, antworten, verstehen, wissen, kennen, denken, glauben, meinen, machen, tun, geben, nehmen, bringen, holen, kaufen, bezahlen, kosten, essen, trinken, kochen, schlafen, aufstehen, öffnen, schließen, beginnen, enden, suchen, finden, helfen, brauchen, warten, treffen, besuchen, anrufen, schicken, spielen, schwimmen, reisen, groß, klein, gut, schlecht, neu, alt, jung, schön, hässlich, teuer, billig, günstig, schnell, langsam, leicht, schwer, wichtig, richtig, falsch, voll, leer, offen, geschlossen, frei, besetzt, müde, froh, traurig, nett, freundlich, ruhig, laut*).
   - **Strict Quality Rules for Every Single Entry**:
     - Every noun MUST have its exact 100% verified German gender (`der`, `die`, or `das`) and accurate plural (`die ...` or `""` for uncountable mass nouns like `Wasser`, `Milch`, `Geld`).
     - Every entry MUST have natural English (`en`), natural Vietnamese (`vi`), AND a natural German A1 example sentence (`example_de`, `example_en`, `example_vi`).
     - Idempotent `INSERT OR IGNORE` keyed by stable `id` (`a11_core_<slug>`) AND deduplicated against existing `A1.1` `(lemma.lower(), article)` rows before inserting so ZERO duplicates ever enter `A1.1`!

## Tasks & Verification (Strict RED -> GREEN TDD)
1. **Backend (`backend/`)**:
   - Add `user_prefs` table in `db.py`, `GET /api/prefs` & `PUT /api/prefs` in `main.py`, smart unlearned-first ordering + `learned` flag in `GET /api/stages/{code}/curriculum`, and `a11_core_seed.py` wired into `seed_database`.
   - Write RED -> GREEN tests in `backend/tests/test_m5_sync_and_a11_pack.py` verifying:
     1. `A1.1` has `>= 280` unique, clean, trilingual words with zero `[DE]` placeholders, zero empty `en`/`vi`, valid `der/die/das` on every noun, and zero duplicate `(lemma.lower(), article)` within `A1.1`.
     2. Marking word #0 remembered via `POST /api/habit/complete` moves it behind unlearned words in `GET /api/stages/A1.1/curriculum` (`learned == True`), so both web and popup automatically advance to the next unlearned words!
     3. `PUT /api/prefs` persists `write_rep_target` and `GET /api/prefs` returns it across connections.
   - Run `cd backend && uv run ruff check --fix -q && uv run ruff format -q && uv run pytest -q --tb=short --no-header`.
2. **Frontend (`frontend/`)**:
   - Add `getPrefs` / `updatePrefs` in `frontend/src/api/client.ts` and `learned?` on `VocabItem` in `types.ts`.
   - In `LearnStudio.tsx`:
     - Call `completeHabitQuiz({ vocab_ids: [current.id], correct_count: 1, source: "learn" })` in `handleRemembered` so web progress immediately syncs to SQLite!
     - Hydrate `repTarget` from `getPrefs()` on mount and persist changes via `updatePrefs({ write_rep_target: next })` (with `localStorage` fallback).
     - Show `learned` count cleanly in the stage header (e.g. `42 words` -> `300 words · 5 learned`).
   - In `PopupMode.tsx`:
     - Hydrate & save `repTarget` via `getPrefs()` / `updatePrefs()` too so Brave and the macOS popup share the exact same rep count (`1x / 3x / 5x / 10x / Unlimited`)!
   - Update/add tests in `frontend/src/pages/LearnStudio.test.tsx` verifying `handleRemembered` calls `completeHabitQuiz` and rep target syncs via `getPrefs`/`updatePrefs`.
   - Run `cd frontend && npx --no-install vitest run && npx --no-install -p typescript tsc --noEmit --pretty false && npm run build && npx --no-install prettier --write src/` + `ui_audit.py frontend/src` + `impeccable detect frontend/src`.
3. Do NOT run `git commit` (Lead will restart `com.deutschcompanion.engine` via `launchctl kickstart -k`, verify live `A1.1` word count & sync on `:8765`, and commit).
