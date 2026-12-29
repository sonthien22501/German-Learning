import Foundation
import Testing
@testable import DeutschCompanionCore

@Suite("GameDetector, TriggerEngine, and TickerWord")
struct TriggerAndGameTests {
    private let baseTime = Date(timeIntervalSince1970: 1_700_000_000)

    @Test("Recognizes known games and non-browser fullscreen while excluding browsers")
    func gameDetectorRecognizesKnownGamesAndNonBrowserFullscreen() {
        let detector = GameDetector(config: DaemonConfig())

        let knownGames: [AppSnapshot] = [
            AppSnapshot(bundleId: "com.valvesoftware.steam", appName: "Steam", isFullscreen: false),
            AppSnapshot(bundleId: "com.riotgames.LeagueofLegends.GameClient", appName: "League of Legends", isFullscreen: false),
            AppSnapshot(bundleId: "com.riotgames.valorant", appName: "VALORANT", isFullscreen: false),
            AppSnapshot(bundleId: "com.roblox.RobloxPlayer", appName: "Roblox", isFullscreen: false),
            AppSnapshot(bundleId: "com.mojang.minecraftlauncher", appName: "Minecraft", isFullscreen: false),
            AppSnapshot(bundleId: "com.example.SomeIndieGame", appName: "SomeIndieGame", isFullscreen: true),
        ]

        for snapshot in knownGames {
            #expect(detector.isGameActive(snapshot), "Expected game active for \(snapshot.appName)")
            #expect(!detector.isBrowserActive(snapshot), "Expected browser inactive for \(snapshot.appName)")
        }

        let braveFullscreen = AppSnapshot(bundleId: "com.brave.Browser", appName: "Brave Browser", isFullscreen: true)
        #expect(detector.isBrowserActive(braveFullscreen))
        #expect(!detector.isGameActive(braveFullscreen))

        let safari = AppSnapshot(bundleId: "com.apple.Safari", appName: "Safari", isFullscreen: false)
        let chrome = AppSnapshot(bundleId: "com.google.Chrome", appName: "Google Chrome", isFullscreen: false)
        let arc = AppSnapshot(bundleId: "company.thebrowser.Browser", appName: "Arc", isFullscreen: true)
        #expect(detector.isBrowserActive(safari))
        #expect(detector.isBrowserActive(chrome))
        #expect(detector.isBrowserActive(arc))
        #expect(!detector.isGameActive(arc))

        let finder = AppSnapshot(bundleId: "com.apple.finder", appName: "Finder", isFullscreen: false)
        #expect(!detector.isGameActive(finder))
        #expect(!detector.isBrowserActive(finder))
    }

    @Test("Emits no interruptions while playing a game")
    func zeroInterruptionsDuringActiveGame() {
        var engine = TriggerEngine(config: DaemonConfig(postGameCooldownSeconds: 5, browserTriggerSeconds: 60))
        let game = AppSnapshot(bundleId: "com.riotgames.LeagueofLegends.GameClient", appName: "League of Legends", isFullscreen: true)

        #expect(engine.tick(now: baseTime, snapshot: game) == .none)
        #expect(engine.tick(now: baseTime.addingTimeInterval(3600), snapshot: game) == .none)
        #expect(engine.handleScreenUnlock(now: baseTime.addingTimeInterval(3605), snapshot: game) == .none)
    }

    @Test("Post-game cooldown triggers once without spamming idle ticks")
    func postGameCooldownTriggersOnceWithoutSpamming() {
        var engine = TriggerEngine(config: DaemonConfig(postGameCooldownSeconds: 5, browserTriggerSeconds: 1200))
        let game = AppSnapshot(bundleId: "com.valvesoftware.steam", appName: "Steam", isFullscreen: true)
        let finder = AppSnapshot(bundleId: "com.apple.finder", appName: "Finder", isFullscreen: false)

        #expect(engine.tick(now: baseTime, snapshot: game) == .none)
        #expect(engine.tick(now: baseTime.addingTimeInterval(100), snapshot: finder) == .none)
        #expect(engine.tick(now: baseTime.addingTimeInterval(104), snapshot: finder) == .none)
        #expect(engine.tick(now: baseTime.addingTimeInterval(105), snapshot: finder) == .showPopup(reason: .postGame))
        #expect(engine.tick(now: baseTime.addingTimeInterval(110), snapshot: finder) == .none)
        #expect(engine.tick(now: baseTime.addingTimeInterval(300), snapshot: finder) == .none)
    }

    @Test("Browser timer triggers at threshold and resets")
    func browserTimerTriggersAndResets() {
        var engine = TriggerEngine(config: DaemonConfig(postGameCooldownSeconds: 5, browserTriggerSeconds: 1200))
        let brave = AppSnapshot(bundleId: "com.brave.Browser", appName: "Brave Browser", isFullscreen: true)

        #expect(engine.tick(now: baseTime, snapshot: brave) == .none)
        #expect(engine.tick(now: baseTime.addingTimeInterval(600), snapshot: brave) == .none)
        #expect(engine.tick(now: baseTime.addingTimeInterval(1199), snapshot: brave) == .none)
        #expect(engine.tick(now: baseTime.addingTimeInterval(1200), snapshot: brave) == .showPopup(reason: .browserBreak))

        #expect(engine.tick(now: baseTime.addingTimeInterval(1205), snapshot: brave) == .none)
        #expect(engine.tick(now: baseTime.addingTimeInterval(2399), snapshot: brave) == .none)
        #expect(engine.tick(now: baseTime.addingTimeInterval(2400), snapshot: brave) == .showPopup(reason: .browserBreak))
    }

    @Test("Snooze suppresses automatic triggers until expired")
    func snoozeSuppressesAutomaticTriggersUntilExpired() {
        var engine = TriggerEngine(config: DaemonConfig(postGameCooldownSeconds: 5, browserTriggerSeconds: 60))
        let brave = AppSnapshot(bundleId: "com.brave.Browser", appName: "Brave Browser", isFullscreen: false)
        let game = AppSnapshot(bundleId: "com.mojang.minecraftlauncher", appName: "Minecraft", isFullscreen: true)

        engine.applySnooze(until: baseTime.addingTimeInterval(600))

        #expect(engine.handleScreenUnlock(now: baseTime.addingTimeInterval(100), snapshot: brave) == .none)
        #expect(engine.tick(now: baseTime.addingTimeInterval(100), snapshot: game) == .none)
        #expect(engine.tick(now: baseTime.addingTimeInterval(200), snapshot: brave) == .none)
        #expect(engine.tick(now: baseTime.addingTimeInterval(300), snapshot: brave) == .none)

        #expect(engine.handleScreenUnlock(now: baseTime.addingTimeInterval(601), snapshot: brave) == .showPopup(reason: .screenUnlock))
        #expect(engine.tick(now: baseTime.addingTimeInterval(661), snapshot: brave) == .showPopup(reason: .browserBreak))
    }

    @Test("Screen unlock triggers outside games and resets sleep clock")
    func screenUnlockTriggersOutsideGamesAndResetsClock() {
        var engine = TriggerEngine(config: DaemonConfig())
        let finder = AppSnapshot(bundleId: "com.apple.finder", appName: "Finder", isFullscreen: false)
        let brave = AppSnapshot(bundleId: "com.brave.Browser", appName: "Brave Browser", isFullscreen: false)

        #expect(engine.tick(now: baseTime, snapshot: brave) == .none)
        let wakeTime = baseTime.addingTimeInterval(7200)
        #expect(engine.handleScreenUnlock(now: wakeTime, snapshot: finder) == .showPopup(reason: .screenUnlock))
        #expect(engine.tick(now: wakeTime.addingTimeInterval(5), snapshot: brave) == .none)
    }

    @Test("TickerWord decodes exact backend JSON and formats titles")
    func tickerWordDecodesExactBackendJSONAndFormatsTitles() throws {
        let json = """
        {
          "vocab_id": "v_a11_tuer",
          "article": "die",
          "lemma": "Tür",
          "plural": "Türen",
          "en": "door",
          "vi": "cửa",
          "stage": "A1.1",
          "example_de": "Die Tür ist offen.",
          "example_en": "The door is open.",
          "example_vi": "Cánh cửa đang mở."
        }
        """.data(using: .utf8)!

        let word = try JSONDecoder().decode(TickerWord.self, from: json)
        #expect(word.vocabId == "v_a11_tuer")
        #expect(word.article == "die")
        #expect(word.lemma == "Tür")
        #expect(word.plural == "Türen")
        #expect(word.en == "door")
        #expect(word.vi == "cửa")
        #expect(word.stage == "A1.1")
        #expect(word.menuBarTitle == "[die] Tür · cửa")
        #expect(word.hudText == "[die] Tür · cửa · door")

        let noArticleWord = TickerWord(
            vocabId: "v_no_art",
            article: "",
            lemma: "lernen",
            plural: "",
            en: "to learn",
            vi: "học",
            stage: "A1.1",
            exampleDe: "Ich lerne Deutsch.",
            exampleEn: "I learn German.",
            exampleVi: "Tôi học tiếng Đức."
        )
        #expect(noArticleWord.menuBarTitle == "lernen · học")
        #expect(noArticleWord.hudText == "lernen · học · to learn")
    }

    @Test("Excludes IDEs, terminals, and meeting apps from fullscreen game detection while keeping real games")
    func excludesProductivityAppsFromFullscreenGameDetection() {
        let detector = GameDetector(config: DaemonConfig())

        let productivityFullscreen: [AppSnapshot] = [
            AppSnapshot(bundleId: "com.microsoft.VSCode", appName: "Visual Studio Code", isFullscreen: true),
            AppSnapshot(bundleId: "com.apple.dt.Xcode", appName: "Xcode", isFullscreen: true),
            AppSnapshot(bundleId: "com.apple.Terminal", appName: "Terminal", isFullscreen: true),
            AppSnapshot(bundleId: "com.googlecode.iterm2", appName: "iTerm2", isFullscreen: true),
            AppSnapshot(bundleId: "com.mitchellh.ghostty", appName: "Ghostty", isFullscreen: true),
            AppSnapshot(bundleId: "us.zoom.xos", appName: "zoom.us", isFullscreen: true),
            AppSnapshot(bundleId: "com.tinyspeck.slackmacgap", appName: "Slack", isFullscreen: true),
            AppSnapshot(bundleId: "com.hnc.Discord", appName: "Discord", isFullscreen: true),
            AppSnapshot(bundleId: "com.google.antigravity", appName: "Antigravity", isFullscreen: true),
        ]

        for app in productivityFullscreen {
            #expect(!detector.isGameActive(app), "Expected \(app.appName) fullscreen NOT to count as game")
        }

        // Exiting fullscreen VS Code must never trigger postGame warmup
        var engine = TriggerEngine(config: DaemonConfig(postGameCooldownSeconds: 5, browserTriggerSeconds: 1200))
        let vscode = AppSnapshot(bundleId: "com.microsoft.VSCode", appName: "Visual Studio Code", isFullscreen: true)
        let finder = AppSnapshot(bundleId: "com.apple.finder", appName: "Finder", isFullscreen: false)
        #expect(engine.tick(now: baseTime, snapshot: vscode) == .none)
        #expect(engine.tick(now: baseTime.addingTimeInterval(60), snapshot: finder) == .none)
        #expect(engine.tick(now: baseTime.addingTimeInterval(70), snapshot: finder) == .none)

        // Unknown fullscreen app still counts as game (existing heuristic)
        let indieGame = AppSnapshot(bundleId: "com.example.SomeIndieGame", appName: "SomeIndieGame", isFullscreen: true)
        #expect(detector.isGameActive(indieGame))

        // Shared ISO-8601 parser handles fractional and standard timestamps
        let parsed = TickerWord.parseISO8601("2027-01-01T12:00:00.123456+00:00")
        #expect(parsed != nil)
        #expect(TickerWord.parseISO8601("not-a-date") == nil)
    }
}
