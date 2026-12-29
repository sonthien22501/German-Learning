import Foundation
import Testing
@testable import DeutschCompanionCore

@Suite("TickerWord formatting tests")
struct TickerWordTests {
    @Test("decodes optional snoozed_until ISO-8601 string and suppresses TriggerEngine until expiry")
    func decodesSnoozedUntilAndSuppressesEngine() throws {
        let futureDate = Date(timeIntervalSince1970: 1_800_000_600)
        let formatter = ISO8601DateFormatter()
        formatter.formatOptions = [.withInternetDateTime]
        let iso = formatter.string(from: futureDate)

        let json = """
        {
          "vocab_id": "v_1",
          "article": "die",
          "lemma": "Frist",
          "plural": "Fristen",
          "en": "deadline",
          "vi": "hạn chót",
          "stage": "B1.1",
          "example_de": "Die Frist endet morgen.",
          "example_en": "The deadline ends tomorrow.",
          "example_vi": "Hạn chót kết thúc vào ngày mai.",
          "snoozed_until": "\(iso)"
        }
        """.data(using: .utf8)!

        let word = try JSONDecoder().decode(TickerWord.self, from: json)
        #expect(word.snoozedUntil == iso)
        let parsed = try #require(word.snoozedUntilDate())
        #expect(abs(parsed.timeIntervalSince(futureDate)) < 1)

        var engine = TriggerEngine(config: DaemonConfig(postGameCooldownSeconds: 5, browserTriggerSeconds: 60))
        engine.applySnooze(until: parsed)
        let brave = AppSnapshot(bundleId: "com.brave.Browser", appName: "Brave", isFullscreen: false)
        #expect(engine.isSnoozed(at: futureDate.addingTimeInterval(-30)))
        #expect(engine.handleScreenUnlock(now: futureDate.addingTimeInterval(-30), snapshot: brave) == .none)
        #expect(!engine.isSnoozed(at: futureDate.addingTimeInterval(1)))
    }

    @Test("decodes fractional-second ISO-8601 snoozed_until and handles missing field")
    func decodesFractionalAndMissingSnoozedUntil() throws {
        let withFractional = """
        {
          "vocab_id": "v_2",
          "article": "der",
          "lemma": "Bescheid",
          "plural": "Bescheide",
          "en": "notice",
          "vi": "thông báo",
          "stage": "B1.1",
          "example_de": "",
          "example_en": "",
          "example_vi": "",
          "snoozed_until": "2027-01-01T12:00:00.123456+00:00"
        }
        """.data(using: .utf8)!

        let decoded = try JSONDecoder().decode(TickerWord.self, from: withFractional)
        #expect(decoded.snoozedUntilDate() != nil)

        let withoutField = """
        {
          "vocab_id": "v_3",
          "article": "das",
          "lemma": "Haus",
          "plural": "Häuser",
          "en": "house",
          "vi": "ngôi nhà",
          "stage": "A1.1",
          "example_de": "",
          "example_en": "",
          "example_vi": ""
        }
        """.data(using: .utf8)!

        let decodedMissing = try JSONDecoder().decode(TickerWord.self, from: withoutField)
        #expect(decodedMissing.snoozedUntil == nil)
        #expect(decodedMissing.snoozedUntilDate() == nil)
    }

    @Test("spokenPhrase includes trimmed article when present")
    func spokenPhraseWithArticle() {
        let word = TickerWord(
            vocabId: "1",
            article: " die ",
            lemma: "Entscheidung",
            plural: "Entscheidungen",
            en: "decision",
            vi: "quyết định",
            stage: "B1",
            exampleDe: "Das ist eine wichtige Entscheidung.",
            exampleEn: "That is an important decision.",
            exampleVi: "Đó là một quyết định quan trọng."
        )
        #expect(word.spokenPhrase == "die Entscheidung")
        #expect(word.menuSummaryTitle == "[die] Entscheidung · quyết định — decision")
    }

    @Test("spokenPhrase omits article when empty or whitespace")
    func spokenPhraseWithoutArticle() {
        let word = TickerWord(
            vocabId: "2",
            article: "   ",
            lemma: "entscheiden",
            plural: "",
            en: "to decide",
            vi: "quyết định",
            stage: "B1",
            exampleDe: "Wir müssen schnell entscheiden.",
            exampleEn: "We must decide quickly.",
            exampleVi: "Chúng ta phải quyết định nhanh."
        )
        #expect(word.spokenPhrase == "entscheiden")
        #expect(word.menuSummaryTitle == "entscheiden · quyết định — to decide")
    }

    @Test("menuSummaryTitle falls back to menuBarTitle when en is empty")
    func menuSummaryTitleWithoutEnglish() {
        let word = TickerWord(
            vocabId: "3",
            article: "der",
            lemma: "Tisch",
            plural: "Tische",
            en: "",
            vi: "cái bàn",
            stage: "A1",
            exampleDe: "",
            exampleEn: "",
            exampleVi: ""
        )
        #expect(word.spokenPhrase == "der Tisch")
        #expect(word.menuSummaryTitle == "[der] Tisch · cái bàn")
    }
}
