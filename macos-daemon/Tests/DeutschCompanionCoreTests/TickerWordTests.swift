import Testing
@testable import DeutschCompanionCore

@Suite("TickerWord formatting tests")
struct TickerWordTests {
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
