import AppKit
import CoreGraphics
import DeutschCompanionCore

@MainActor
final class AppDelegate: NSObject, NSApplicationDelegate {
    private let config: DaemonConfig
    private let client: BackendClient
    private var engine: TriggerEngine

    private var statusItem: NSStatusItem!
    private var cornerHUD: CornerHUDWindow!
    private var popupWindow: PopupWindow!

    private var hudToggleItem: NSMenuItem!
    private var quietModeItem: NSMenuItem!
    private var statusInfoItem: NSMenuItem!
    private var currentWordItem: NSMenuItem!
    private var speakWordItem: NSMenuItem!
    private var speakSlowItem: NSMenuItem!
    private var speakExampleItem: NSMenuItem!
    private var speechProcess: Process?

    private var pollTimer: Timer?
    private var tickerTimer: Timer?
    private var notificationObservers: [any NSObjectProtocol] = []

    private var currentWord: TickerWord?
    private var backendOnline = true
    private var hudEnabled = true
    private var gamingQuietMode = true
    private var lastSnapshot = AppSnapshot(bundleId: "", appName: "Unknown", isFullscreen: false)
    private var lastUnlockEventAt: Date?
    private var speechGeneration: Int = 0

    init(config: DaemonConfig = DaemonConfig()) {
        self.config = config
        self.client = BackendClient(baseURL: config.backendBaseURL)
        self.engine = TriggerEngine(config: config)
        super.init()
    }

    func applicationDidFinishLaunching(_ notification: Notification) {
        cornerHUD = CornerHUDWindow()
        popupWindow = PopupWindow(baseURL: config.backendBaseURL)
        popupWindow.onSnoozeReceived = { [weak self] snoozeDate in
            guard let self else { return }
            if let snoozeDate, snoozeDate > Date() {
                self.engine.applySnooze(until: snoozeDate)
            }
            self.updateStatusLabel(snapshot: self.lastSnapshot)
        }
        setupStatusBar()
        setupObservers()
        startTimers()

        Task { @MainActor [weak self] in
            await self?.refreshTickerWord()
            self?.pollFrontmostApp()
        }
    }

    func applicationWillTerminate(_ notification: Notification) {
        pollTimer?.invalidate()
        tickerTimer?.invalidate()
        if let process = speechProcess, process.isRunning {
            process.terminate()
        }
        speechProcess = nil
        for observer in notificationObservers {
            DistributedNotificationCenter.default().removeObserver(observer)
            NSWorkspace.shared.notificationCenter.removeObserver(observer)
        }
    }

    private func setupStatusBar() {
        statusItem = NSStatusBar.system.statusItem(withLength: NSStatusItem.variableLength)
        statusItem.button?.title = "DE"
        statusItem.button?.toolTip = "DeutschCompanion"

        let menu = NSMenu()
        currentWordItem = NSMenuItem(title: "Loading word…", action: nil, keyEquivalent: "")
        currentWordItem.isEnabled = false
        menu.addItem(currentWordItem)

        speakWordItem = NSMenuItem(title: "Speak Word", action: #selector(speakWord), keyEquivalent: "s")
        speakWordItem.isEnabled = false
        menu.addItem(speakWordItem)

        speakSlowItem = NSMenuItem(title: "Speak Slowly", action: #selector(speakWordSlow), keyEquivalent: "S")
        speakSlowItem.isEnabled = false
        menu.addItem(speakSlowItem)

        speakExampleItem = NSMenuItem(title: "Speak Example", action: #selector(speakExample), keyEquivalent: "e")
        speakExampleItem.isEnabled = false
        menu.addItem(speakExampleItem)

        menu.addItem(.separator())
        menu.addItem(withTitle: "Practice Now (Popup)", action: #selector(practiceNow), keyEquivalent: "p")
        menu.addItem(withTitle: "Open Full Studio", action: #selector(openStudio), keyEquivalent: "o")
        menu.addItem(withTitle: "Next Word", action: #selector(nextWord), keyEquivalent: "n")
        menu.addItem(.separator())

        hudToggleItem = NSMenuItem(title: "Corner HUD", action: #selector(toggleCornerHUD), keyEquivalent: "h")
        hudToggleItem.state = hudEnabled ? .on : .off
        menu.addItem(hudToggleItem)

        quietModeItem = NSMenuItem(title: "Gaming Quiet Mode", action: #selector(toggleQuietMode), keyEquivalent: "g")
        quietModeItem.state = gamingQuietMode ? .on : .off
        menu.addItem(quietModeItem)

        menu.addItem(.separator())
        statusInfoItem = NSMenuItem(title: "Status: Starting…", action: nil, keyEquivalent: "")
        statusInfoItem.isEnabled = false
        menu.addItem(statusInfoItem)

        menu.addItem(.separator())
        menu.addItem(withTitle: "Quit (LaunchAgent relaunches if installed)", action: #selector(quitDaemon), keyEquivalent: "q")

        for item in menu.items where item.action != nil {
            item.target = self
        }
        statusItem.menu = menu
    }

    private func setupObservers() {
        let unlockObserver = DistributedNotificationCenter.default().addObserver(
            forName: NSNotification.Name("com.apple.screenIsUnlocked"),
            object: nil,
            queue: .main
        ) { [weak self] _ in
            Task { @MainActor [weak self] in
                self?.handleUnlockEvent()
            }
        }
        notificationObservers.append(unlockObserver)

        let wakeObserver = NSWorkspace.shared.notificationCenter.addObserver(
            forName: NSWorkspace.screensDidWakeNotification,
            object: nil,
            queue: .main
        ) { [weak self] _ in
            Task { @MainActor [weak self] in
                self?.handleUnlockEvent()
            }
        }
        notificationObservers.append(wakeObserver)
    }

    private func startTimers() {
        pollTimer = Timer.scheduledTimer(withTimeInterval: config.pollIntervalSeconds, repeats: true) { [weak self] _ in
            Task { @MainActor [weak self] in
                self?.pollFrontmostApp()
            }
        }

        tickerTimer = Timer.scheduledTimer(withTimeInterval: config.tickerIntervalSeconds, repeats: true) { [weak self] _ in
            Task { @MainActor [weak self] in
                await self?.refreshTickerWord()
            }
        }
    }

    private func captureFrontmostSnapshot() -> AppSnapshot {
        guard let app = NSWorkspace.shared.frontmostApplication else {
            return AppSnapshot(bundleId: "", appName: "Unknown", isFullscreen: false)
        }
        let bundleId = app.bundleIdentifier ?? ""
        let appName = app.localizedName ?? "Unknown"
        let isFullscreen = Self.isAppFullscreen(pid: app.processIdentifier)
        return AppSnapshot(bundleId: bundleId, appName: appName, isFullscreen: isFullscreen)
    }

    private static func isAppFullscreen(pid: pid_t) -> Bool {
        let screens = NSScreen.screens.filter { $0.frame.width > 0 && $0.frame.height > 0 }
        guard let primaryHeight = NSScreen.screens.first?.frame.height, !screens.isEmpty else {
            return false
        }
        // Convert AppKit bottom-left screen frames into CoreGraphics top-left window coordinates.
        let cgFrames = screens.map { screen in
            CGRect(
                x: screen.frame.origin.x,
                y: primaryHeight - screen.frame.origin.y - screen.frame.height,
                width: screen.frame.width,
                height: screen.frame.height
            )
        }
        let options: CGWindowListOption = [.optionOnScreenOnly, .excludeDesktopElements]
        guard let infoList = CGWindowListCopyWindowInfo(options, kCGNullWindowID) as? [[String: Any]] else {
            return false
        }
        for info in infoList {
            guard let ownerPID = info[kCGWindowOwnerPID as String] as? pid_t, ownerPID == pid else {
                continue
            }
            if let layer = info[kCGWindowLayer as String] as? Int, layer != 0 {
                continue
            }
            guard let boundsDict = info[kCGWindowBounds as String] as? NSDictionary,
                  let bounds = CGRect(dictionaryRepresentation: boundsDict)
            else {
                continue
            }
            for screenFrame in cgFrames {
                let overlap = bounds.intersection(screenFrame)
                if !overlap.isNull
                    && overlap.width >= screenFrame.width - 4
                    && overlap.height >= screenFrame.height - 4
                {
                    return true
                }
            }
        }
        return false
    }

    private func effectiveSnapshot(for snapshot: AppSnapshot) -> AppSnapshot {
        gamingQuietMode
            ? snapshot
            : AppSnapshot(bundleId: snapshot.bundleId, appName: snapshot.appName, isFullscreen: false)
    }

    private func pollFrontmostApp() {
        let snapshot = captureFrontmostSnapshot()
        lastSnapshot = snapshot
        let action = engine.tick(now: Date(), snapshot: effectiveSnapshot(for: snapshot))
        if case .showPopup(let reason) = action {
            popupWindow.show(reason: reason)
        }
        updateHUDVisibility(snapshot: snapshot)
        updateStatusLabel(snapshot: snapshot)
    }

    private func handleUnlockEvent() {
        let now = Date()
        if let last = lastUnlockEventAt, now.timeIntervalSince(last) < 8 {
            return
        }
        lastUnlockEventAt = now

        let snapshot = captureFrontmostSnapshot()
        lastSnapshot = snapshot
        let action = engine.handleScreenUnlock(now: now, snapshot: effectiveSnapshot(for: snapshot))
        if case .showPopup(let reason) = action {
            popupWindow.show(reason: reason)
        }
        updateHUDVisibility(snapshot: snapshot)
        updateStatusLabel(snapshot: snapshot)
    }

    private func refreshTickerWord() async {
        do {
            let word = try await client.fetchTicker()
            backendOnline = true
            currentWord = word
            let now = Date()
            if let snoozeDate = word.snoozedUntilDate(), snoozeDate > now {
                engine.applySnooze(until: snoozeDate)
                if popupWindow.isVisible {
                    popupWindow.hide()
                }
            }
            statusItem.button?.title = word.menuBarTitle
            cornerHUD.update(word: word)
            updateWordMenuItems()
            updateHUDVisibility(snapshot: lastSnapshot)
            updateStatusLabel(snapshot: lastSnapshot)
        } catch {
            backendOnline = false
            if currentWord == nil {
                statusItem.button?.title = "DE (offline)"
            }
            statusInfoItem.title = "Status: Backend offline"
            updateWordMenuItems()
        }
    }

    private func updateWordMenuItems() {
        guard let word = currentWord else {
            currentWordItem.title = "Loading word…"
            speakWordItem.isEnabled = false
            speakSlowItem.isEnabled = false
            speakExampleItem.isEnabled = false
            return
        }
        currentWordItem.title = word.menuSummaryTitle
        let hasPhrase = !word.spokenPhrase.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
        speakWordItem.isEnabled = hasPhrase
        speakSlowItem.isEnabled = hasPhrase
        speakExampleItem.isEnabled = !word.exampleDe.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    }

    private func speakGerman(_ text: String, rate: Int) {
        let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return }

        speechGeneration += 1
        let gen = speechGeneration

        if let process = speechProcess, process.isRunning {
            process.terminate()
        }

        let process = Process()
        process.executableURL = URL(fileURLWithPath: "/usr/bin/say")
        process.arguments = ["-v", "Anna", "-r", String(rate), "--", trimmed]
        process.terminationHandler = { [weak self] proc in
            guard proc.terminationReason == .exit && proc.terminationStatus != 0 else {
                return
            }
            Task { @MainActor [weak self] in
                guard let self, self.speechGeneration == gen else { return }
                let fallback = Process()
                fallback.executableURL = URL(fileURLWithPath: "/usr/bin/say")
                fallback.arguments = ["-r", String(rate), "--", trimmed]
                do {
                    try fallback.run()
                    self.speechProcess = fallback
                } catch {
                    self.speechProcess = nil
                }
            }
        }
        do {
            try process.run()
            speechProcess = process
        } catch {
            speechProcess = nil
        }
    }

    private func updateHUDVisibility(snapshot: AppSnapshot) {
        let isGame = engine.detector.isGameActive(effectiveSnapshot(for: snapshot))
        let shouldShow = hudEnabled && currentWord != nil && (!gamingQuietMode || !isGame)
        cornerHUD.setVisible(shouldShow)
    }

    private func updateStatusLabel(snapshot: AppSnapshot) {
        if !backendOnline {
            statusInfoItem.title = "Status: Backend offline"
            return
        }
        let isGame = engine.detector.isGameActive(effectiveSnapshot(for: snapshot))
        let stateText: String
        if isGame {
            stateText = "Quiet (Game: \(snapshot.appName))"
        } else if engine.isSnoozed(at: Date()) {
            stateText = "Snoozed"
        } else if engine.detector.isBrowserActive(snapshot) {
            let mins = Int(engine.browserAccumulatedSeconds / 60)
            let targetMins = Int(config.browserTriggerSeconds / 60)
            stateText = "Browser (\(mins)/\(targetMins)m)"
        } else {
            stateText = "Active (\(snapshot.appName))"
        }
        statusInfoItem.title = "Status: \(stateText)"
    }

    @objc private func speakWord() {
        guard let word = currentWord else { return }
        speakGerman(word.spokenPhrase, rate: 180)
    }

    @objc private func speakWordSlow() {
        guard let word = currentWord else { return }
        speakGerman(word.spokenPhrase, rate: 130)
    }

    @objc private func speakExample() {
        guard let example = currentWord?.exampleDe else { return }
        speakGerman(example, rate: 165)
    }

    @objc private func practiceNow() {
        popupWindow.show(reason: nil, activateApp: true)
    }

    @objc private func openStudio() {
        PopupWindow.openFullStudio(baseURL: config.backendBaseURL)
    }

    @objc private func nextWord() {
        Task { @MainActor [weak self] in
            await self?.refreshTickerWord()
        }
    }

    @objc private func toggleCornerHUD() {
        hudEnabled.toggle()
        hudToggleItem.state = hudEnabled ? .on : .off
        updateHUDVisibility(snapshot: lastSnapshot)
    }

    @objc private func toggleQuietMode() {
        gamingQuietMode.toggle()
        quietModeItem.state = gamingQuietMode ? .on : .off
        updateHUDVisibility(snapshot: lastSnapshot)
    }

    @objc private func quitDaemon() {
        NSApp.terminate(nil)
    }
}
