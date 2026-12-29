import Foundation

public struct AppSnapshot: Equatable, Sendable {
    public let bundleId: String
    public let appName: String
    public let isFullscreen: Bool

    public init(bundleId: String, appName: String, isFullscreen: Bool) {
        self.bundleId = bundleId
        self.appName = appName
        self.isFullscreen = isFullscreen
    }
}

public struct GameDetector: Sendable {
    public let config: DaemonConfig

    public init(config: DaemonConfig = DaemonConfig()) {
        self.config = config
    }

    public func isBrowserActive(_ snapshot: AppSnapshot) -> Bool {
        let normalizedBundle = snapshot.bundleId.lowercased()
        return config.browserBundleIds.contains(normalizedBundle)
    }

    public func isGameActive(_ snapshot: AppSnapshot) -> Bool {
        if isBrowserActive(snapshot) {
            return false
        }

        let normalizedBundle = snapshot.bundleId.lowercased()
        if config.gameBundleIds.contains(normalizedBundle) {
            return true
        }

        let normalizedName = snapshot.appName.lowercased()
        if config.gameAppNameKeywords.contains(where: { normalizedName.contains($0) }) {
            return true
        }

        if config.excludedFullscreenBundleIds.contains(normalizedBundle)
            || normalizedBundle.contains("antigravity")
            || normalizedName.contains("antigravity")
        {
            return false
        }

        return snapshot.isFullscreen
    }
}
