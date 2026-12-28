import Foundation

public enum TriggerReason: String, Equatable, Sendable {
    case postGame
    case screenUnlock
    case browserBreak
}

public enum TriggerAction: Equatable, Sendable {
    case none
    case showPopup(reason: TriggerReason)
}

public struct TriggerEngine: Sendable {
    public let config: DaemonConfig
    public let detector: GameDetector

    public private(set) var wasPlayingGame: Bool = false
    public private(set) var postGameReadyAt: Date?
    public private(set) var browserAccumulatedSeconds: TimeInterval = 0
    public private(set) var snoozedUntil: Date?
    private var lastTickAt: Date?

    public init(config: DaemonConfig = DaemonConfig(), detector: GameDetector? = nil) {
        self.config = config
        self.detector = detector ?? GameDetector(config: config)
    }

    public mutating func applySnooze(until date: Date) {
        snoozedUntil = date
        postGameReadyAt = nil
        browserAccumulatedSeconds = 0
    }

    public func isSnoozed(at now: Date) -> Bool {
        guard let snoozedUntil else { return false }
        return now < snoozedUntil
    }

    public mutating func tick(now: Date, snapshot: AppSnapshot) -> TriggerAction {
        let elapsed = lastTickAt.map { max(0, now.timeIntervalSince($0)) } ?? 0
        lastTickAt = now

        let playingGame = detector.isGameActive(snapshot)
        let snoozed = isSnoozed(at: now)

        if playingGame {
            wasPlayingGame = true
            postGameReadyAt = nil
            return .none
        }

        if wasPlayingGame {
            wasPlayingGame = false
            if config.postGameCooldownSeconds <= 0 {
                postGameReadyAt = nil
                if !snoozed {
                    browserAccumulatedSeconds = 0
                    return .showPopup(reason: .postGame)
                }
                return .none
            }
            postGameReadyAt = now.addingTimeInterval(config.postGameCooldownSeconds)
            return .none
        }

        if let readyAt = postGameReadyAt, now >= readyAt {
            postGameReadyAt = nil
            if !snoozed {
                browserAccumulatedSeconds = 0
                return .showPopup(reason: .postGame)
            }
        }

        if !snoozed && detector.isBrowserActive(snapshot) {
            browserAccumulatedSeconds += elapsed
            if browserAccumulatedSeconds >= config.browserTriggerSeconds {
                browserAccumulatedSeconds = 0
                return .showPopup(reason: .browserBreak)
            }
        }

        return .none
    }

    public mutating func handleScreenUnlock(now: Date, snapshot: AppSnapshot) -> TriggerAction {
        // Reset tick clock so Mac sleep duration does not inflate the next browser poll.
        lastTickAt = now

        if detector.isGameActive(snapshot) {
            wasPlayingGame = true
            postGameReadyAt = nil
            return .none
        }

        if isSnoozed(at: now) {
            return .none
        }

        postGameReadyAt = nil
        return .showPopup(reason: .screenUnlock)
    }
}
