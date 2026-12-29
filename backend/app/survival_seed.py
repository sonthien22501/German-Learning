from __future__ import annotations

import json
import sqlite3
from datetime import datetime, timezone
from typing import Any

# Practical daily survival, email/chat, Behördendeutsch, and B2 job-ready vocabulary.
# Tuples: (id, stage_code, lemma, article, plural, pos, en, vi, example_de, example_en, example_vi)
SURVIVAL_VOCAB_ITEMS: list[tuple[Any, ...]] = [
    # --- A1.1 / A1.2 Daily Survival & Shopping ---
    (
        "surv_a11_pfand",
        "A1.1",
        "Pfand",
        "das",
        "die Pfänder",
        "noun",
        "bottle deposit",
        "tiền cược vỏ chai",
        "Auf dieser Flasche ist Pfand.",
        "There is a bottle deposit on this bottle.",
        "Chai này có tiền cược vỏ chai.",
    ),
    (
        "surv_a11_kassenbon",
        "A1.1",
        "Kassenbon",
        "der",
        "die Kassenbons",
        "noun",
        "receipt",
        "hóa đơn tính tiền",
        "Brauchen Sie den Kassenbon?",
        "Do you need the receipt?",
        "Bạn có cần hóa đơn không?",
    ),
    (
        "surv_a11_kasse",
        "A1.1",
        "Kasse",
        "die",
        "die Kassen",
        "noun",
        "checkout / register",
        "quầy thu ngân",
        "Wo ist die Kasse, bitte?",
        "Where is the checkout, please?",
        "Quầy thu ngân ở đâu vậy?",
    ),
    (
        "surv_a11_bargeld",
        "A1.1",
        "Bargeld",
        "das",
        "",
        "noun",
        "cash",
        "tiền mặt",
        "Ich habe leider kein Bargeld dabei.",
        "Unfortunately I have no cash with me.",
        "Tiếc quá tôi không mang theo tiền mặt.",
    ),
    (
        "surv_a11_ec_karte",
        "A1.1",
        "EC-Karte",
        "die",
        "die EC-Karten",
        "noun",
        "debit card",
        "thẻ ghi nợ (thẻ ngân hàng)",
        "Kann ich mit EC-Karte zahlen?",
        "Can I pay by debit card?",
        "Tôi có thể trả bằng thẻ ngân hàng không?",
    ),
    (
        "surv_a11_angebot",
        "A1.1",
        "Angebot",
        "das",
        "die Angebote",
        "noun",
        "special offer / deal",
        "khuyến mãi / ưu đãi",
        "Der Kaffee ist heute im Angebot.",
        "Coffee is on special offer today.",
        "Hôm nay cà phê đang khuyến mãi.",
    ),
    (
        "surv_a11_tuete",
        "A1.1",
        "Tüte",
        "die",
        "die Tüten",
        "noun",
        "shopping bag",
        "túi đựng đồ",
        "Möchten Sie eine Tüte dazu?",
        "Would you like a bag with that?",
        "Bạn có muốn lấy thêm túi không?",
    ),
    (
        "surv_a12_einkaufswagen",
        "A1.2",
        "Einkaufswagen",
        "der",
        "die Einkaufswagen",
        "noun",
        "shopping cart",
        "xe đẩy siêu thị",
        "Ich brauche einen Euro für den Einkaufswagen.",
        "I need one euro for the shopping cart.",
        "Tôi cần một đồng euro cho xe đẩy siêu thị.",
    ),
    (
        "surv_a12_haltestelle",
        "A1.2",
        "Haltestelle",
        "die",
        "die Haltestellen",
        "noun",
        "transit stop",
        "trạm dừng xe buýt/tàu",
        "An der nächsten Haltestelle steige ich aus.",
        "I get off at the next stop.",
        "Tôi xuống ở trạm tiếp theo.",
    ),
    # --- A2.1 / A2.2 Emails, WhatsApp/Slack Messages & Appointments ---
    (
        "surv_a21_krankmeldung",
        "A2.1",
        "Krankmeldung",
        "die",
        "die Krankmeldungen",
        "noun",
        "sick leave notice",
        "giấy/thông báo nghỉ ốm",
        "Ich muss mich heute krankmelden und schicke die Krankmeldung.",
        "I have to call in sick today and will send the sick note.",
        "Hôm nay tôi phải báo nghỉ ốm và sẽ gửi giấy nghỉ ốm.",
    ),
    (
        "surv_a21_anhang",
        "A2.1",
        "Anhang",
        "der",
        "die Anhänge",
        "noun",
        "email attachment",
        "tệp đính kèm",
        "Im Anhang finden Sie das Dokument.",
        "You will find the document in the attachment.",
        "Trong tệp đính kèm có tài liệu ạ.",
    ),
    (
        "surv_a22_rueckmeldung",
        "A2.2",
        "Rückmeldung",
        "die",
        "die Rückmeldungen",
        "noun",
        "reply / feedback",
        "phản hồi",
        "Vielen Dank für die schnelle Rückmeldung.",
        "Many thanks for the quick reply.",
        "Cảm ơn rất nhiều vì đã phản hồi nhanh.",
    ),
    (
        "surv_a22_feierabend",
        "A2.2",
        "Feierabend",
        "der",
        "die Feierabende",
        "noun",
        "end of workday",
        "giờ tan làm",
        "Ich mache gleich Feierabend und gebe dir Bescheid.",
        "I am wrapping up work soon and will let you know.",
        "Tôi sắp tan làm rồi và sẽ báo cho bạn ngay.",
    ),
    (
        "surv_a22_ueberstunde",
        "A2.2",
        "Überstunde",
        "die",
        "die Überstunden",
        "noun",
        "overtime hour",
        "giờ làm thêm",
        "Diese Woche mache ich keine Überstunden.",
        "I am not working overtime this week.",
        "Tuần này tôi không làm thêm giờ.",
    ),
    # --- B1.1 / B1.2 Behördendeutsch & Everyday Official Letters ---
    (
        "surv_b11_anmeldung",
        "B1.1",
        "Anmeldung",
        "die",
        "die Anmeldungen",
        "noun",
        "city registration",
        "đăng ký tạm trú",
        "Für die Anmeldung brauchen Sie einen Termin im Bürgeramt.",
        "For city registration you need an appointment at the citizens office.",
        "Để đăng ký tạm trú bạn cần lịch hẹn ở văn phòng công dân.",
    ),
    (
        "surv_b11_bescheid",
        "B1.1",
        "Bescheid",
        "der",
        "die Bescheide",
        "noun",
        "official notice / decision",
        "quyết định hành chính / thông báo",
        "Ich gebe dir gleich Bescheid, sobald der Bescheid da ist.",
        "I will let you know as soon as the official notice arrives.",
        "Tôi sẽ báo bạn ngay khi có thông báo chính thức.",
    ),
    (
        "surv_b11_aktenzeichen",
        "B1.1",
        "Aktenzeichen",
        "das",
        "die Aktenzeichen",
        "noun",
        "reference / file number",
        "mã hồ sơ",
        "Bitte geben Sie das Aktenzeichen in der E-Mail an.",
        "Please include the reference number in your email.",
        "Vui lòng ghi rõ mã hồ sơ trong email.",
    ),
    (
        "surv_b11_ueberweisung",
        "B1.1",
        "Überweisung",
        "die",
        "die Überweisungen",
        "noun",
        "bank transfer / medical referral",
        "chuyển khoản / giấy chuyển viện",
        "Die Miete bezahle ich per Überweisung.",
        "I pay the rent by bank transfer.",
        "Tôi trả tiền thuê nhà bằng chuyển khoản.",
    ),
    (
        "surv_b12_mietvertrag",
        "B1.2",
        "Mietvertrag",
        "der",
        "die Mietverträge",
        "noun",
        "rental contract / lease",
        "hợp đồng thuê nhà",
        "Lesen Sie den Mietvertrag vor der Unterschrift genau.",
        "Read the lease carefully before signing.",
        "Hãy đọc kỹ hợp đồng thuê nhà trước khi ký.",
    ),
    (
        "surv_b12_kuendigung",
        "B1.2",
        "Kündigung",
        "die",
        "die Kündigungen",
        "noun",
        "cancellation / termination notice",
        "thông báo hủy / chấm dứt hợp đồng",
        "Die Kündigung muss schriftlich und fristgerecht erfolgen.",
        "The termination notice must be submitted in writing and on time.",
        "Thông báo hủy hợp đồng phải bằng văn bản và đúng thời hạn.",
    ),
    (
        "surv_b12_krankenversicherung",
        "B1.2",
        "Krankenversicherung",
        "die",
        "die Krankenversicherungen",
        "noun",
        "health insurance",
        "bảo hiểm y tế",
        "Meine Krankenversicherung deckt diesen Arztbesuch ab.",
        "My health insurance covers this doctor visit.",
        "Bảo hiểm y tế của tôi chi trả cho lần khám này.",
    ),
    # --- B2.1 / B2.2 Job Application, Interviews & Tech/Office German ---
    (
        "surv_b21_gehaltsvorstellung",
        "B2.1",
        "Gehaltsvorstellung",
        "die",
        "die Gehaltsvorstellungen",
        "noun",
        "salary expectation",
        "mức lương mong muốn",
        "Bitte nennen Sie Ihre Gehaltsvorstellung in der Bewerbung.",
        "Please state your salary expectation in the application.",
        "Vui lòng nêu mức lương mong muốn trong hồ sơ ứng tuyển.",
    ),
    (
        "surv_b21_berufserfahrung",
        "B2.1",
        "Berufserfahrung",
        "die",
        "die Berufserfahrungen",
        "noun",
        "work experience",
        "kinh nghiệm làm việc",
        "Ich habe drei Jahre Berufserfahrung in der Softwareentwicklung.",
        "I have three years of work experience in software development.",
        "Tôi có ba năm kinh nghiệm làm việc trong phát triển phần mềm.",
    ),
    (
        "surv_b22_zusammenarbeit",
        "B2.2",
        "Zusammenarbeit",
        "die",
        "",
        "noun",
        "collaboration / teamwork",
        "sự hợp tác / làm việc nhóm",
        "Ich freue mich auf die gute Zusammenarbeit im Team.",
        "I look forward to strong collaboration in the team.",
        "Tôi rất mong được hợp tác tốt cùng mọi người trong nhóm.",
    ),
    (
        "surv_b22_arbeitsvertrag",
        "B2.2",
        "Arbeitsvertrag",
        "der",
        "die Arbeitsverträge",
        "noun",
        "employment contract",
        "hợp đồng lao động",
        "Der Arbeitsvertrag regelt Urlaubstage und Kündigungsfrist.",
        "The employment contract sets out vacation days and notice period.",
        "Hợp đồng lao động quy định số ngày nghỉ phép và thời hạn báo trước.",
    ),
]

# Knowledge Hub survival guides using ONLY existing valid KNOWLEDGE_CATEGORIES.
SURVIVAL_KNOWLEDGE_ITEMS: list[dict[str, Any]] = [
    {
        "id": "surv_vi_phonetic_bridges",
        "category": "efficiency_tip",
        "stage_code": "ALL",
        "title_en": "Vietnamese-Speaker Phonetic Bridges for Clear German",
        "title_vi": "Cầu nối phát âm cho người Việt nói tiếng Đức rõ ràng",
        "body_en": (
            "1) Str-/Spr- clusters become 'shtr-'/'shpr-' (Straße, sprechen) — never add a vowel between consonants. "
            "2) Hit final -st/-t crisply (bist, gut, nicht) instead of dropping endings like in Vietnamese. "
            "3) Split ich-Laut [ç] (soft hiss after i/e/ä/ö/ü) from ach-Laut [x] (throat rasp after a/o/u). "
            "4) Stretch long vowels cleanly without rising/falling Vietnamese tones."
        ),
        "body_vi": (
            "1) Cụm Str-/Spr- đọc là 'shtr-'/'shpr-' (Straße, sprechen) — không chèn thêm nguyên âm giữa phụ âm. "
            "2) Bật rõ âm cuối -st/-t (bist, gut, nicht), tránh nuốt âm cuối như thói quen tiếng Việt. "
            "3) Phân biệt âm ich [ç] (xát nhẹ sau i/e/ä/ö/ü) và ach [x] (gằn nhẹ trong họng sau a/o/u). "
            "4) Giữ nguyên âm dài/ngắn phẳng và rõ, không gắn thanh điệu sắc/huyền/hỏi/ngã."
        ),
        "example_de": "Ich spreche Deutsch nicht schlecht, sondern richtig gut.",
        "example_en": "I speak German not badly, actually really well.",
        "example_vi": "Tôi nói tiếng Đức không tệ, mà khá tốt đấy.",
        "tags": ["phonetics", "vietnamese", "pronunciation"],
    },
    {
        "id": "surv_email_official_letters",
        "category": "culture_note",
        "stage_code": "A2.2",
        "title_en": "Reading German Emails & Official Letters (Behördenbriefe)",
        "title_vi": "Cách đọc nhanh email & thư hành chính Đức (Behördenbriefe)",
        "body_en": (
            "Start with the greeting: formal 'Sehr geehrte Damen und Herren' (official/HR) vs team 'Hallo zusammen'. "
            "Endings decode tone: MfG = Mit freundlichen Grüßen (formal), VG = Viele Grüße (coworkers), LG = Liebe Grüße (friends). "
            "When opening a Behördenbrief, scan immediately for three anchors: Aktenzeichen (reference number), Frist (deadline), and Betrag / IBAN (amount to pay)."
        ),
        "body_vi": (
            "Nhìn lời chào đầu tiên: trang trọng 'Sehr geehrte Damen und Herren' (cơ quan/nhân sự) hay thân thiện 'Hallo zusammen' (nhóm làm việc). "
            "Chữ viết tắt cuối thư: MfG = Mit freundlichen Grüßen (trang trọng), VG = Viele Grüße (đồng nghiệp), LG = Liebe Grüße (bạn bè). "
            "Với thư hành chính, quét ngay 3 điểm: Aktenzeichen (mã hồ sơ), Frist (hạn chót) và Betrag / IBAN (số tiền cần chuyển)."
        ),
        "example_de": "Sehr geehrte Damen und Herren, im Anhang sende ich mein Aktenzeichen vor der Frist.",
        "example_en": "Dear Sir or Madam, attached I am sending my reference number before the deadline.",
        "example_vi": "Kính gửi Quý cơ quan, trong tệp đính kèm tôi gửi mã hồ sơ trước hạn chót.",
        "tags": ["email", "behoerde", "letters"],
    },
    {
        "id": "surv_whatsapp_slack_decoder",
        "category": "culture_note",
        "stage_code": "A2.1",
        "title_en": "German WhatsApp & Slack Shorthand Decoder",
        "title_vi": "Giải mã viết tắt trên WhatsApp & Slack của người Đức",
        "body_en": (
            "Daily chats drop letters aggressively: vllt = vielleicht (maybe), kA = keine Ahnung (no idea), "
            "kp = kein Problem (no problem), bz = bis später (see you later), mMn = meiner Meinung nach (IMO). "
            "Memorize high-utility office phrases: 'Bescheid sagen' (let someone know) and 'Feierabend machen' (clock out / finish work)."
        ),
        "body_vi": (
            "Tin nhắn hằng ngày viết tắt rất nhiều: vllt = vielleicht (có lẽ), kA = keine Ahnung (chịu/không biết), "
            "kp = kein Problem (không có gì), mMn = meiner Meinung nach (theo ý tôi). "
            "Học thuộc 2 cụm siêu thông dụng nơi công sở: 'Bescheid sagen' (báo cho biết) và 'Feierabend machen' (tan làm)."
        ),
        "example_de": "kp! Ich geb dir nach Feierabend Bescheid, vllt um 18 Uhr.",
        "example_en": "No problem! I will let you know after work, maybe around 6 pm.",
        "example_vi": "Không có gì! Tan làm mình báo nhé, có lẽ khoảng 6 giờ tối.",
        "tags": ["whatsapp", "slack", "slang", "daily"],
    },
    {
        "id": "surv_gender_suffix_and_cases",
        "category": "grammar_hack",
        "stage_code": "A1.1",
        "title_en": "Gender Suffix 75% Rule + English Pronoun Case Bridge",
        "title_vi": "Quy tắc 75% hậu tố giống + cầu nối cách qua đại từ tiếng Anh",
        "body_en": (
            "Suffixes lock gender fast: -ung/-heit/-keit/-ion are almost always die (die Kündigung, die Wohnung); "
            "-chen/-ment/-um are das (das Mädchen, das Dokument); -ismus/-or/-ling are der (der Motor, der Frühling). "
            "For cases, map straight onto English pronouns: Nominativ = he (subject), Akkusativ = him (direct object), Dativ = to him (recipient)."
        ),
        "body_vi": (
            "Hậu tố giúp đoán giống rất nhanh: -ung/-heit/-keit/-ion hầu hết là die (die Kündigung, die Wohnung); "
            "-chen/-ment/-um là das (das Mädchen, das Dokument); -ismus/-or/-ling là der (der Motor, der Frühling). "
            "Để nhớ cách (case), nối thẳng sang đại từ tiếng Anh: Nominativ = he (chủ ngữ), Akkusativ = him (tân ngữ trực tiếp), Dativ = to him (người nhận)."
        ),
        "example_de": "Die Kündigung? Ich schicke sie dem Chef per E-Mail.",
        "example_en": "The termination notice? I send it (her) to the boss by email.",
        "example_vi": "Thông báo nghỉ việc? Tôi gửi nó cho sếp qua email.",
        "tags": ["gender", "suffix", "cases", "bridge"],
    },
]


def seed_survival_pack(conn: sqlite3.Connection) -> None:
    conn.executemany(
        """
        INSERT OR IGNORE INTO vocab_items (
            id, stage_code, lemma, article, plural, pos,
            en, vi, example_de, example_en, example_vi
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        SURVIVAL_VOCAB_ITEMS,
    )

    now = datetime.now(timezone.utc).isoformat()
    conn.executemany(
        """
        INSERT OR IGNORE INTO knowledge_items (
            id, category, stage_code, title_en, title_vi,
            body_en, body_vi, example_de, example_en, example_vi,
            tags_json, is_builtin, is_pinned, created_at, updated_at
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 0, ?, ?)
        """,
        [
            (
                item["id"],
                item["category"],
                item.get("stage_code", "ALL"),
                item["title_en"],
                item.get("title_vi", ""),
                item["body_en"],
                item.get("body_vi", ""),
                item.get("example_de", ""),
                item.get("example_en", ""),
                item.get("example_vi", ""),
                json.dumps(item.get("tags", []), ensure_ascii=False),
                now,
                now,
            )
            for item in SURVIVAL_KNOWLEDGE_ITEMS
        ],
    )
