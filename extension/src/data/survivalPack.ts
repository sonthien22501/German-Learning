import type {
  HabitQuizCard,
  HabitWordlistEntry,
  WordLookupResponse,
} from "../types";

export const OFFLINE_SURVIVAL_PACK: readonly HabitWordlistEntry[] = [
  {
    lemma: "Termin",
    article: "der",
    plural: "die Termine",
    en: "appointment",
    vi: "lịch hẹn",
    example_de: "Ich habe morgen einen wichtigen Termin.",
    example_en: "I have an important appointment tomorrow.",
    example_vi: "Ngày mai tôi có một lịch hẹn quan trọng.",
  },
  {
    lemma: "Nachricht",
    article: "die",
    plural: "die Nachrichten",
    en: "message",
    vi: "tin nhắn",
    example_de: "Danke für deine schnelle Nachricht.",
    example_en: "Thanks for your quick message.",
    example_vi: "Cảm ơn tin nhắn nhanh của bạn.",
  },
  {
    lemma: "Bahnhof",
    article: "der",
    plural: "die Bahnhöfe",
    en: "station",
    vi: "nhà ga",
    example_de: "Wir treffen uns vor dem Bahnhof.",
    example_en: "We are meeting in front of the station.",
    example_vi: "Chúng ta gặp nhau trước nhà ga.",
  },
  {
    lemma: "Zeit",
    article: "die",
    plural: "die Zeiten",
    en: "time",
    vi: "thời gian",
    example_de: "Hast du heute Abend kurz Zeit?",
    example_en: "Do you have a little time this evening?",
    example_vi: "Tối nay bạn có rảnh một chút không?",
  },
  {
    lemma: "Frage",
    article: "die",
    plural: "die Fragen",
    en: "question",
    vi: "câu hỏi",
    example_de: "Darf ich eine kurze Frage stellen?",
    example_en: "May I ask a quick question?",
    example_vi: "Tôi có thể hỏi một câu ngắn không?",
  },
  {
    lemma: "Antwort",
    article: "die",
    plural: "die Antworten",
    en: "answer",
    vi: "câu trả lời",
    example_de: "Ich warte noch auf die Antwort.",
    example_en: "I am still waiting for the answer.",
    example_vi: "Tôi vẫn đang chờ câu trả lời.",
  },
  {
    lemma: "Arbeit",
    article: "die",
    plural: "die Arbeiten",
    en: "work",
    vi: "công việc",
    example_de: "Nach der Arbeit gehe ich spazieren.",
    example_en: "After work I go for a walk.",
    example_vi: "Sau giờ làm tôi đi dạo.",
  },
  {
    lemma: "Wohnung",
    article: "die",
    plural: "die Wohnungen",
    en: "apartment",
    vi: "căn hộ",
    example_de: "Die Wohnung liegt ruhig und hell.",
    example_en: "The apartment is quiet and bright.",
    example_vi: "Căn hộ yên tĩnh và sáng sủa.",
  },
  {
    lemma: "Rechnung",
    article: "die",
    plural: "die Rechnungen",
    en: "bill",
    vi: "hóa đơn",
    example_de: "Die Rechnung, bitte.",
    example_en: "The bill, please.",
    example_vi: "Cho tôi xin hóa đơn.",
  },
  {
    lemma: "Schlüssel",
    article: "der",
    plural: "die Schlüssel",
    en: "key",
    vi: "chìa khóa",
    example_de: "Wo liegt mein Schlüssel?",
    example_en: "Where is my key?",
    example_vi: "Chìa khóa của tôi để ở đâu?",
  },
  {
    lemma: "Hilfe",
    article: "die",
    plural: "",
    en: "help",
    vi: "sự giúp đỡ",
    example_de: "Vielen Dank für deine Hilfe.",
    example_en: "Thank you very much for your help.",
    example_vi: "Cảm ơn bạn rất nhiều vì đã giúp đỡ.",
  },
  {
    lemma: "Problem",
    article: "das",
    plural: "die Probleme",
    en: "problem",
    vi: "vấn đề",
    example_de: "Das ist überhaupt kein Problem.",
    example_en: "That is not a problem at all.",
    example_vi: "Điều đó hoàn toàn không thành vấn đề.",
  },
  {
    lemma: "Ergebnis",
    article: "das",
    plural: "die Ergebnisse",
    en: "result",
    vi: "kết quả",
    example_de: "Das Ergebnis kommt am Freitag.",
    example_en: "The result comes on Friday.",
    example_vi: "Kết quả sẽ có vào thứ Sáu.",
  },
  {
    lemma: "Plan",
    article: "der",
    plural: "die Pläne",
    en: "plan",
    vi: "kế hoạch",
    example_de: "Hast du schon einen Plan für das Wochenende?",
    example_en: "Do you already have a plan for the weekend?",
    example_vi: "Bạn đã có kế hoạch cuối tuần chưa?",
  },
  {
    lemma: "Besprechung",
    article: "die",
    plural: "die Besprechungen",
    en: "meeting",
    vi: "cuộc họp",
    example_de: "Die Besprechung beginnt um zehn Uhr.",
    example_en: "The meeting starts at ten o'clock.",
    example_vi: "Cuộc họp bắt đầu lúc mười giờ.",
  },
  {
    lemma: "Alltag",
    article: "der",
    plural: "",
    en: "everyday",
    vi: "đời sống hằng ngày",
    example_de: "Ich übe Deutsch im Alltag.",
    example_en: "I practice German in everyday life.",
    example_vi: "Tôi luyện tiếng Đức trong đời sống hằng ngày.",
  },
  {
    lemma: "Erfahrung",
    article: "die",
    plural: "die Erfahrungen",
    en: "experience",
    vi: "kinh nghiệm",
    example_de: "Das war eine gute Erfahrung.",
    example_en: "That was a good experience.",
    example_vi: "Đó là một trải nghiệm tốt.",
  },
  {
    lemma: "Vertrag",
    article: "der",
    plural: "die Verträge",
    en: "contract",
    vi: "hợp đồng",
    example_de: "Bitte lies den Vertrag genau durch.",
    example_en: "Please read the contract carefully.",
    example_vi: "Vui lòng đọc kỹ hợp đồng.",
  },
  {
    lemma: "Gesundheit",
    article: "die",
    plural: "",
    en: "health",
    vi: "sức khỏe",
    example_de: "Gesundheit ist am wichtigsten.",
    example_en: "Health is most important.",
    example_vi: "Sức khỏe là quan trọng nhất.",
  },
  {
    lemma: "Entscheidung",
    article: "die",
    plural: "die Entscheidungen",
    en: "decision",
    vi: "quyết định",
    example_de: "Das war eine kluge Entscheidung.",
    example_en: "That was a smart decision.",
    example_vi: "Đó là một quyết định sáng suốt.",
  },
];

export function getOfflineWordlist(limit?: number): HabitWordlistEntry[] {
  const list = OFFLINE_SURVIVAL_PACK.map((item) => ({ ...item }));
  if (typeof limit === "number" && limit > 0) {
    return list.slice(0, limit);
  }
  return list;
}

export function buildOfflineQuizCards(
  count = 2,
  seed = Date.now(),
): HabitQuizCard[] {
  const pool = OFFLINE_SURVIVAL_PACK;
  const total = pool.length;
  const targetCount = Math.max(1, Math.min(count, total));
  const start = Math.abs(Math.floor(seed / 1000)) % total;
  const cards: HabitQuizCard[] = [];

  for (let i = 0; i < targetCount; i += 1) {
    const idx = (start + i * 3) % total;
    const item = pool[idx];
    const distractors: string[] = [];
    let step = 1;
    while (distractors.length < 3 && step < total) {
      const candidate = pool[(idx + step * 5) % total].en;
      if (candidate !== item.en && !distractors.includes(candidate)) {
        distractors.push(candidate);
      }
      step += 1;
    }

    const rawOptions = [item.en, ...distractors];
    const rotate = (idx + i) % rawOptions.length;
    const options = [
      ...rawOptions.slice(rotate),
      ...rawOptions.slice(0, rotate),
    ];

    const displayTerm = item.article
      ? `${item.article} ${item.lemma}`
      : item.lemma;

    cards.push({
      id: `offline-${item.lemma.toLowerCase()}`,
      lemma: item.lemma,
      article: item.article,
      plural: item.plural,
      en: item.en,
      vi: item.vi,
      example_de: item.example_de,
      example_en: item.example_en ?? "",
      example_vi: item.example_vi ?? "",
      prompt: `What does "${displayTerm}" mean?`,
      options,
      correct_answer: item.en,
      stage_code: "A1-B1",
    });
  }

  return cards;
}

export function lookupOfflineWord(word: string): WordLookupResponse | null {
  const trimmed = word.trim();
  if (!trimmed) return null;
  const lower = trimmed.toLowerCase();

  const match =
    OFFLINE_SURVIVAL_PACK.find((item) => item.lemma === trimmed) ??
    OFFLINE_SURVIVAL_PACK.find((item) => item.lemma.toLowerCase() === lower) ??
    OFFLINE_SURVIVAL_PACK.find((item) => item.en.toLowerCase() === lower);

  if (!match) return null;

  return {
    word: trimmed,
    lemma: match.lemma,
    pos: match.article ? "noun" : "",
    article: match.article,
    plural: match.plural,
    en: match.en,
    vi: match.vi,
    note_en: match.example_de,
    note_vi: match.example_vi ?? "",
    source: "offline",
  };
}
