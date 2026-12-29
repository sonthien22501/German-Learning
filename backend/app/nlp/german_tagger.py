from __future__ import annotations

import re
import sqlite3
from typing import Any

from app.seed_data import VOCAB_ITEMS

TOKEN_RE = re.compile(r"_{2,}|[A-Za-zÄÖÜäöüß]+|\d+|[^\s\w]")

CASE_ARTICLES = {
    "der",
    "die",
    "das",
    "den",
    "dem",
    "des",
    "ein",
    "eine",
    "einen",
    "einem",
    "einer",
    "eines",
    "kein",
    "keine",
    "keinen",
    "keinem",
    "keiner",
    "keines",
    "mein",
    "meine",
    "meinen",
    "meinem",
    "meiner",
    "dein",
    "deine",
    "deinen",
    "deinem",
    "deiner",
    "sein",
    "seine",
    "seinen",
    "seinem",
    "seiner",
    "ihr",
    "ihre",
    "ihren",
    "ihrem",
    "ihrer",
    "unser",
    "unsere",
    "unseren",
    "unserem",
    "unserer",
    "dieser",
    "diese",
    "dieses",
    "diesen",
    "diesem",
    "jeder",
    "jede",
    "jedes",
    "jeden",
    "jedem",
    "zum",
    "zur",
    "im",
    "am",
    "vom",
    "beim",
    "ins",
    "ans",
    "aufs",
    "fürs",
}

CONNECTORS = {
    "weil",
    "dass",
    "obwohl",
    "trotzdem",
    "wenn",
    "als",
    "ob",
    "während",
    "sobald",
    "solange",
    "damit",
    "falls",
    "bevor",
    "nachdem",
    "seit",
    "seitdem",
    "sodass",
    "indem",
    "deshalb",
    "deswegen",
    "daher",
    "außerdem",
    "jedoch",
    "denn",
    "aber",
    "sondern",
    "oder",
    "und",
    "sowohl",
    "weder",
    "noch",
    "zwar",
}

MODAL_VERBS = {
    "kann",
    "kannst",
    "können",
    "könnt",
    "konnte",
    "konnten",
    "könnte",
    "könnten",
    "muss",
    "musst",
    "müssen",
    "müsst",
    "musste",
    "mussten",
    "müsste",
    "müssten",
    "will",
    "willst",
    "wollen",
    "wollt",
    "wollte",
    "wollten",
    "soll",
    "sollst",
    "sollen",
    "sollt",
    "sollte",
    "sollten",
    "darf",
    "darfst",
    "dürfen",
    "dürft",
    "durfte",
    "durften",
    "dürfte",
    "dürften",
    "mag",
    "magst",
    "mögen",
    "mögt",
    "möchte",
    "möchtest",
    "möchten",
    "möchtet",
}

SEPARABLE_PREFIXES = {
    "ab",
    "an",
    "auf",
    "aus",
    "bei",
    "ein",
    "fest",
    "her",
    "hin",
    "los",
    "mit",
    "nach",
    "vor",
    "weg",
    "zu",
    "zurück",
    "zusammen",
}

NON_NOUN_WORDS = (
    CASE_ARTICLES
    | CONNECTORS
    | MODAL_VERBS
    | {
        "ich",
        "du",
        "er",
        "sie",
        "es",
        "wir",
        "ihr",
        "man",
        "mich",
        "dich",
        "sich",
        "uns",
        "euch",
        "mir",
        "dir",
        "ihm",
        "ihn",
        "ihnen",
        "wer",
        "was",
        "wo",
        "wohin",
        "woher",
        "wann",
        "warum",
        "wie",
        "welche",
        "welcher",
        "welches",
        "heute",
        "morgen",
        "gestern",
        "jetzt",
        "hier",
        "dort",
        "da",
        "bitte",
        "danke",
        "hallo",
        "ja",
        "nein",
        "nicht",
        "nur",
        "auch",
        "schon",
        "sehr",
        "gut",
        "schlecht",
        "offen",
        "neu",
        "alt",
        "groß",
        "klein",
        "schnell",
        "langsam",
        "spät",
        "früh",
        "gern",
        "leider",
        "viele",
        "alle",
        "wissen",
        "sagen",
        "ordnen",
        "laut",
        "nach",
        "dank",
        "wegen",
        "trotz",
    }
)

# Extra core German nouns supplementing seed_data.VOCAB_ITEMS (150+ total coverage)
EXTRA_CORE_NOUNS: list[tuple[str, str, str, str, str]] = [
    # (lemma, article, plural, en, vi)
    ("Haus", "das", "die Häuser", "house", "ngôi nhà"),
    ("Zimmer", "das", "die Zimmer", "room", "căn phòng"),
    ("Stuhl", "der", "die Stühle", "chair", "cái ghế"),
    ("Bett", "das", "die Betten", "bed", "cái giường"),
    ("Sofa", "das", "die Sofas", "sofa", "ghế sofa"),
    ("Schrank", "der", "die Schränke", "wardrobe / cabinet", "tủ"),
    ("Bad", "das", "die Bäder", "bathroom", "phòng tắm"),
    ("Kühlschrank", "der", "die Kühlschränke", "fridge", "tủ lạnh"),
    ("Herd", "der", "die Herde", "stove", "bếp nấu"),
    ("Teller", "der", "die Teller", "plate", "cái đĩa"),
    ("Glas", "das", "die Gläser", "glass", "cái ly"),
    ("Tasse", "die", "die Tassen", "cup", "cái tách"),
    ("Messer", "das", "die Messer", "knife", "con dao"),
    ("Gabel", "die", "die Gabeln", "fork", "cái nĩa"),
    ("Löffel", "der", "die Löffel", "spoon", "cái thìa"),
    ("Tasche", "die", "die Taschen", "bag", "cái túi"),
    ("Rucksack", "der", "die Rucksäcke", "backpack", "ba lô"),
    ("Brille", "die", "die Brillen", "glasses", "kính mắt"),
    ("Uhr", "die", "die Uhren", "clock / watch", "đồng hồ"),
    ("Handy", "das", "die Handys", "mobile phone", "điện thoại di động"),
    ("Computer", "der", "die Computer", "computer", "máy tính"),
    ("Laptop", "der", "die Laptops", "laptop", "máy tính xách tay"),
    ("Drucker", "der", "die Drucker", "printer", "máy in"),
    ("Tastatur", "die", "die Tastaturen", "keyboard", "bàn phím"),
    ("Maus", "die", "die Mäuse", "mouse", "con chuột"),
    ("Kabel", "das", "die Kabel", "cable", "dây cáp"),
    ("Stecker", "der", "die Stecker", "plug", "phích cắm"),
    ("Straße", "die", "die Straßen", "street", "con đường"),
    ("Weg", "der", "die Wege", "path / way", "lối đi"),
    ("Platz", "der", "die Plätze", "square / place", "quảng trường / chỗ"),
    ("Ecke", "die", "die Ecken", "corner", "góc phố"),
    ("Brücke", "die", "die Brücken", "bridge", "cây cầu"),
    ("Ampel", "die", "die Ampeln", "traffic light", "đèn giao thông"),
    ("Bus", "der", "die Busse", "bus", "xe buýt"),
    ("Auto", "das", "die Autos", "car", "ô tô"),
    ("Taxi", "das", "die Taxis", "taxi", "taxi"),
    ("U-Bahn", "die", "die U-Bahnen", "subway", "tàu điện ngầm"),
    ("Flugzeug", "das", "die Flugzeuge", "airplane", "máy bay"),
    ("Schiff", "das", "die Schiffe", "ship", "con tàu thủy"),
    ("Haltestelle", "die", "die Haltestellen", "bus/tram stop", "trạm dừng"),
    ("Ausgang", "der", "die Ausgänge", "exit", "lối ra"),
    ("Eingang", "der", "die Eingänge", "entrance", "lối vào"),
    ("Treppe", "die", "die Treppen", "stairs", "cầu thang bộ"),
    ("Stock", "der", "die Stockwerke", "floor / story", "tầng lầu"),
    ("Keller", "der", "die Keller", "basement", "tầng hầm"),
    ("Balkon", "der", "die Balkone", "balcony", "ban công"),
    ("Garten", "der", "die Gärten", "garden", "khu vườn"),
    ("Wald", "der", "die Wälder", "forest", "khu rừng"),
    ("Fluss", "der", "die Flüsse", "river", "con sông"),
    ("See", "der", "die Seen", "lake", "cái hồ"),
    ("Meer", "das", "die Meere", "sea", "biển"),
    ("Berg", "der", "die Berge", "mountain", "ngọn núi"),
    ("Sonne", "die", "die Sonnen", "sun", "mặt trời"),
    ("Regen", "der", "die Regen", "rain", "mưa"),
    ("Schnee", "der", "", "snow", "tuyết"),
    ("Wind", "der", "die Winde", "wind", "gió"),
    ("Mann", "der", "die Männer", "man", "người đàn ông"),
    ("Frau", "die", "die Frauen", "woman / wife", "người phụ nữ"),
    ("Kind", "das", "die Kinder", "child", "đứa trẻ"),
    ("Mädchen", "das", "die Mädchen", "girl", "cô bé"),
    ("Junge", "der", "die Jungen", "boy", "cậu bé"),
    ("Freund", "der", "die Freunde", "friend (male)", "bạn nam"),
    ("Freundin", "die", "die Freundinnen", "friend (female)", "bạn nữ"),
    ("Familie", "die", "die Familien", "family", "gia đình"),
    ("Vater", "der", "die Väter", "father", "bố"),
    ("Mutter", "die", "die Mütter", "mother", "mẹ"),
    ("Bruder", "der", "die Brüder", "brother", "anh/em trai"),
    ("Schwester", "die", "die Schwestern", "sister", "chị/em gái"),
    ("Lehrer", "der", "die Lehrer", "teacher", "giáo viên"),
    ("Student", "der", "die Studenten", "student", "sinh viên"),
    ("Arzt", "der", "die Ärzte", "doctor", "bác sĩ"),
    ("Chef", "der", "die Chefs", "boss", "sếp"),
    ("Team", "das", "die Teams", "team", "nhóm làm việc"),
    ("Mensch", "der", "die Menschen", "human / person", "con người"),
    ("Leute", "die", "die Leute", "people", "mọi người"),
    ("Name", "der", "die Namen", "name", "tên"),
    ("Sprache", "die", "die Sprachen", "language", "ngôn ngữ"),
    ("Wort", "das", "die Wörter", "word", "từ vựng"),
    ("Satz", "der", "die Sätze", "sentence", "câu"),
    ("Frage", "die", "die Fragen", "question", "câu hỏi"),
    ("Antwort", "die", "die Antworten", "answer", "câu trả lời"),
    ("Brief", "der", "die Briefe", "letter", "bức thư"),
    ("E-Mail", "die", "die E-Mails", "email", "email"),
    ("Zeitung", "die", "die Zeitungen", "newspaper", "tờ báo"),
    ("Text", "der", "die Texte", "text", "văn bản"),
    ("Heft", "das", "die Hefte", "notebook", "quyển vở"),
    ("Stift", "der", "die Stifte", "pen", "cây bút"),
    ("Papier", "das", "die Papiere", "paper", "giấy"),
    ("Schule", "die", "die Schulen", "school", "trường học"),
    ("Universität", "die", "die Universitäten", "university", "đại học"),
    ("Kurs", "der", "die Kurse", "course", "khóa học"),
    ("Unterricht", "der", "die Unterrichte", "class / lesson", "buổi học"),
    ("Geld", "das", "die Gelder", "money", "tiền"),
    ("Euro", "der", "die Euros", "euro", "đồng euro"),
    ("Preis", "der", "die Preise", "price", "giá cả"),
    ("Bank", "die", "die Banken", "bank", "ngân hàng"),
    ("Karte", "die", "die Karten", "card / map", "thẻ / bản đồ"),
    ("Supermarkt", "der", "die Supermärkte", "supermarket", "siêu thị"),
    ("Laden", "der", "die Läden", "shop", "cửa hàng"),
    ("Markt", "der", "die Märkte", "market", "chợ"),
    ("Essen", "das", "die Essen", "food / meal", "đồ ăn"),
    ("Brot", "das", "die Brote", "bread", "bánh mì"),
    ("Käse", "der", "die Käse", "cheese", "phô mai"),
    ("Milch", "die", "", "milk", "sữa"),
    ("Tee", "der", "die Tees", "tea", "trà"),
    ("Bier", "das", "die Biere", "beer", "bia"),
    ("Apfel", "der", "die Äpfel", "apple", "quả táo"),
    ("Fleisch", "das", "", "meat", "thịt"),
    ("Fisch", "der", "die Fische", "fish", "cá"),
    ("Reis", "der", "", "rice", "cơm / gạo"),
    ("Suppe", "die", "die Suppen", "soup", "súp / canh"),
    ("Salat", "der", "die Salate", "salad", "rau trộn"),
    ("Kuchen", "der", "die Kuchen", "cake", "bánh ngọt"),
    ("Zucker", "der", "", "sugar", "đường"),
    ("Salz", "das", "die Salze", "salt", "muối"),
    ("Hotel", "das", "die Hotels", "hotel", "khách sạn"),
    ("Restaurant", "das", "die Restaurants", "restaurant", "nhà hàng"),
    ("Café", "das", "die Cafés", "café", "quán cà phê"),
    ("Krankenhaus", "das", "die Krankenhäuser", "hospital", "bệnh viện"),
    ("Kino", "das", "die Kinos", "cinema", "rạp chiếu phim"),
    ("Museum", "das", "die Museen", "museum", "bảo tàng"),
    ("Musik", "die", "", "music", "âm nhạc"),
    ("Film", "der", "die Filme", "film / movie", "bộ phim"),
    ("Spiel", "das", "die Spiele", "game", "trò chơi"),
    ("Sport", "der", "", "sport", "thể thao"),
    ("Tag", "der", "die Tage", "day", "ngày"),
    ("Woche", "die", "die Wochen", "week", "tuần"),
    ("Monat", "der", "die Monate", "month", "tháng"),
    ("Jahr", "das", "die Jahre", "year", "năm"),
    ("Stunde", "die", "die Stunden", "hour", "giờ"),
    ("Minute", "die", "die Minuten", "minute", "phút"),
    ("Morgen", "der", "die Morgen", "morning", "buổi sáng"),
    ("Abend", "der", "die Abende", "evening", "buổi tối"),
    ("Nacht", "die", "die Nächte", "night", "ban đêm"),
    ("Montag", "der", "die Montage", "Monday", "thứ Hai"),
    ("Dienstag", "der", "die Dienstage", "Tuesday", "thứ Ba"),
    ("Mittwoch", "der", "die Mittwoche", "Wednesday", "thứ Tư"),
    ("Donnerstag", "der", "die Donnerstage", "Thursday", "thứ Năm"),
    ("Freitag", "der", "die Freitage", "Friday", "thứ Sáu"),
    ("Samstag", "der", "die Samstage", "Saturday", "thứ Bảy"),
    ("Sonntag", "der", "die Sonntage", "Sunday", "chủ Nhật"),
    ("Land", "das", "die Länder", "country", "đất nước"),
    ("Welt", "die", "die Welten", "world", "thế giới"),
    ("Stelle", "die", "die Stellen", "position / job opening", "vị trí tuyển dụng"),
    ("Projekt", "das", "die Projekte", "project", "dự án"),
    ("Meeting", "das", "die Meetings", "meeting", "cuộc họp"),
    ("Problem", "das", "die Probleme", "problem", "vấn đề"),
    ("Idee", "die", "die Ideen", "idea", "ý tưởng"),
    ("Fehler", "der", "die Fehler", "mistake / bug", "lỗi"),
    ("Plan", "der", "die Pläne", "plan", "kế hoạch"),
    ("Regel", "die", "die Regeln", "rule", "quy tắc"),
    ("Chance", "die", "die Chancen", "chance", "cơ hội"),
    ("Erfolg", "der", "die Erfolge", "success", "thành công"),
    ("Start", "der", "die Starts", "start", "sự khởi đầu"),
    ("Ende", "das", "die Enden", "end", "kết thúc"),
    ("Stau", "der", "die Staus", "traffic jam", "tắc đường"),
    ("Kraft", "die", "die Kräfte", "strength / force", "sức mạnh"),
    ("Betracht", "der", "", "consideration", "sự cân nhắc"),
    ("Schritt", "der", "die Schritte", "step", "bước"),
    ("Link", "der", "die Links", "link", "đường dẫn"),
    ("Bericht", "der", "die Berichte", "report", "bản báo cáo"),
    ("Studie", "die", "die Studien", "study", "nghiên cứu"),
    ("Strategie", "die", "die Strategien", "strategy", "chiến lược"),
    ("Qualität", "die", "die Qualitäten", "quality", "chất lượng"),
    ("Version", "die", "die Versionen", "version", "phiên bản"),
    ("Daten", "die", "die Daten", "data", "dữ liệu"),
    ("Katze", "die", "die Katzen", "cat", "con mèo"),
    ("Tier", "das", "die Tiere", "animal", "động vật"),
    ("Kopf", "der", "die Köpfe", "head", "cái đầu"),
    ("Hand", "die", "die Hände", "hand", "bàn tay"),
    ("Herz", "das", "die Herzen", "heart", "trái tim"),
    ("Pass", "der", "die Pässe", "passport", "hộ chiếu"),
    ("Optimismus", "der", "", "optimism", "sự lạc quan"),
]

# Ordered longest-first inside each gender bucket so specific suffixes win
SUFFIX_RULES: list[tuple[str, str]] = [
    # Feminine (die)
    ("schaft", "die"),
    ("ung", "die"),
    ("heit", "die"),
    ("keit", "die"),
    ("tät", "die"),
    ("ion", "die"),
    ("enz", "die"),
    ("anz", "die"),
    ("ette", "die"),
    ("ine", "die"),
    ("ik", "die"),
    ("ie", "die"),
    ("ei", "die"),
    # Neuter (das)
    ("chen", "das"),
    ("lein", "das"),
    ("ment", "das"),
    ("tum", "das"),
    ("nis", "das"),
    ("ma", "das"),
    ("um", "das"),
    # Masculine (der)
    ("ismus", "der"),
    ("ling", "der"),
    ("eur", "der"),
    ("ant", "der"),
    ("ent", "der"),
    ("ist", "der"),
    ("ich", "der"),
    ("ig", "der"),
    ("or", "der"),
    ("är", "der"),
]


def _build_base_lexicon() -> tuple[dict[str, dict[str, Any]], dict[str, dict[str, Any]]]:
    lemmas: dict[str, dict[str, Any]] = {}
    forms: dict[str, dict[str, Any]] = {}

    def register(entry: dict[str, Any]) -> None:
        lemma = entry["lemma"]
        key = lemma.lower()
        lemmas[key] = entry
        forms[key] = entry
        plural = entry.get("plural", "")
        if plural:
            bare = re.sub(r"^(die|der|das)\s+", "", plural.strip(), flags=re.IGNORECASE)
            if bare:
                forms[bare.lower()] = entry
                forms[bare.lower() + "n"] = entry  # dative plural form
        # Common inflected variants
        if entry["article"] in ("der", "das"):
            forms[key + "s"] = entry
            forms[key + "es"] = entry
        if entry["article"] == "der" and key.endswith("e"):
            forms[key + "n"] = entry

    for item in VOCAB_ITEMS:
        if item.get("pos", "noun") == "noun" and item.get("article") in ("der", "die", "das"):
            register(
                {
                    "lemma": item["lemma"],
                    "article": item["article"],
                    "plural": item.get("plural", ""),
                    "en": item.get("en", ""),
                    "vi": item.get("vi", ""),
                }
            )

    for lemma, article, plural, en, vi in EXTRA_CORE_NOUNS:
        if lemma.lower() not in lemmas:
            register(
                {
                    "lemma": lemma,
                    "article": article,
                    "plural": plural,
                    "en": en,
                    "vi": vi,
                }
            )

    return lemmas, forms


_BASE_LEMMAS, _BASE_FORMS = _build_base_lexicon()


def _load_lexicon(
    conn: sqlite3.Connection | None,
) -> tuple[dict[str, dict[str, Any]], dict[str, dict[str, Any]]]:
    if conn is None:
        return _BASE_LEMMAS, _BASE_FORMS

    lemmas = dict(_BASE_LEMMAS)
    forms = dict(_BASE_FORMS)
    rows = conn.execute(
        "SELECT lemma, article, plural, en, vi FROM vocab_items WHERE pos = 'noun' AND article IN ('der','die','das')"
    ).fetchall()
    for row in rows:
        lemma = row["lemma"]
        key = lemma.lower()
        entry = {
            "lemma": lemma,
            "article": row["article"],
            "plural": row["plural"] or "",
            "en": row["en"] or "",
            "vi": row["vi"] or "",
        }
        lemmas[key] = entry
        forms[key] = entry
        plural = entry["plural"]
        if plural:
            bare = re.sub(r"^(die|der|das)\s+", "", plural.strip(), flags=re.IGNORECASE)
            if bare:
                forms[bare.lower()] = entry
                forms[bare.lower() + "n"] = entry
        if entry["article"] in ("der", "das"):
            forms[key + "s"] = entry
            forms[key + "es"] = entry
        if entry["article"] == "der" and key.endswith("e"):
            forms[key + "n"] = entry
    return lemmas, forms


def _lookup_noun(
    word: str,
    lemmas: dict[str, dict[str, Any]],
    forms: dict[str, dict[str, Any]],
) -> dict[str, Any] | None:
    lower = word.lower()
    if lower in NON_NOUN_WORDS:
        return None

    # 1. Exact lemma or inflected/plural form
    if lower in forms:
        return forms[lower]

    # 2. Compound right-head match (longest matching known noun suffix >= 3 chars)
    best_match: dict[str, Any] | None = None
    best_len = 0
    for lemma_key, entry in lemmas.items():
        if len(lemma_key) >= 3 and lower.endswith(lemma_key) and len(lower) > len(lemma_key):
            if len(lemma_key) > best_len:
                best_len = len(lemma_key)
                best_match = {
                    "lemma": word,
                    "article": entry["article"],
                    "plural": "",
                    "en": entry["en"],
                    "vi": entry["vi"],
                }
    if best_match is not None:
        return best_match

    # 3. Only treat capitalized unknown words as nouns for suffix heuristics
    if not word[0].isupper() or len(word) < 4:
        return None

    for suffix, article in SUFFIX_RULES:
        if lower.endswith(suffix) and len(lower) > len(suffix) + 1:
            return {
                "lemma": word,
                "article": article,
                "plural": "",
                "en": "",
                "vi": "",
            }

    return None


def _has_preceding_determiner(tokens: list[str], index: int) -> bool:
    lookback = 0
    for j in range(index - 1, -1, -1):
        prev = tokens[j]
        if not prev.isalpha():
            break
        lookback += 1
        if prev.lower() in CASE_ARTICLES:
            return True
        if lookback >= 2:
            break
    return False


def _is_clause_final(tokens: list[str], index: int) -> bool:
    if index == len(tokens) - 1:
        return True
    nxt = tokens[index + 1]
    return nxt in {".", "!", "?", ",", ";", ":"}


def annotate_german_text(text: str, conn: sqlite3.Connection | None = None) -> dict[str, Any]:
    lemmas, forms = _load_lexicon(conn)
    raw_tokens = TOKEN_RE.findall(text)
    annotated: list[dict[str, Any]] = []

    for i, tok in enumerate(raw_tokens):
        lower = tok.lower()
        is_alpha = tok[0].isalpha()

        if is_alpha and lower in CASE_ARTICLES:
            annotated.append(
                {
                    "text": tok,
                    "is_noun": False,
                    "lemma": lower,
                    "article": None,
                    "plural": "",
                    "omitted_article": False,
                    "grammar_role": "case_article",
                    "en": "",
                    "vi": "",
                }
            )
            continue

        if is_alpha and lower in CONNECTORS:
            annotated.append(
                {
                    "text": tok,
                    "is_noun": False,
                    "lemma": lower,
                    "article": None,
                    "plural": "",
                    "omitted_article": False,
                    "grammar_role": "connector",
                    "en": "",
                    "vi": "",
                }
            )
            continue

        if is_alpha and lower in MODAL_VERBS:
            annotated.append(
                {
                    "text": tok,
                    "is_noun": False,
                    "lemma": lower,
                    "article": None,
                    "plural": "",
                    "omitted_article": False,
                    "grammar_role": "modal_verb",
                    "en": "",
                    "vi": "",
                }
            )
            continue

        if (
            is_alpha
            and not tok[0].isupper()
            and lower in SEPARABLE_PREFIXES
            and _is_clause_final(raw_tokens, i)
        ):
            annotated.append(
                {
                    "text": tok,
                    "is_noun": False,
                    "lemma": lower,
                    "article": None,
                    "plural": "",
                    "omitted_article": False,
                    "grammar_role": "separable_prefix",
                    "en": "",
                    "vi": "",
                }
            )
            continue

        noun_match = _lookup_noun(tok, lemmas, forms) if (is_alpha and tok[0].isupper()) else None
        if noun_match is not None:
            has_det = _has_preceding_determiner(raw_tokens, i)
            annotated.append(
                {
                    "text": tok,
                    "is_noun": True,
                    "lemma": noun_match["lemma"],
                    "article": noun_match["article"],
                    "plural": noun_match["plural"],
                    "omitted_article": not has_det,
                    "grammar_role": "noun",
                    "en": noun_match["en"],
                    "vi": noun_match["vi"],
                }
            )
            continue

        annotated.append(
            {
                "text": tok,
                "is_noun": False,
                "lemma": lower,
                "article": None,
                "plural": "",
                "omitted_article": False,
                "grammar_role": None,
                "en": "",
                "vi": "",
            }
        )

    return {"text": text, "tokens": annotated}
