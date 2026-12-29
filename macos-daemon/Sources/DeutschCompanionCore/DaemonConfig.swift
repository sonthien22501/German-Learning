import Foundation

public struct DaemonConfig: Equatable, Sendable {
    public let backendBaseURL: URL
    public let pollIntervalSeconds: TimeInterval
    public let tickerIntervalSeconds: TimeInterval
    public let postGameCooldownSeconds: TimeInterval
    public let browserTriggerSeconds: TimeInterval
    public let gameBundleIds: Set<String>
    public let gameAppNameKeywords: [String]
    public let browserBundleIds: Set<String>
    public let excludedFullscreenBundleIds: Set<String>

    public static let defaultBackendURL = URL(string: "http://127.0.0.1:8765")!

    public static let defaultExcludedFullscreenBundleIds: Set<String> = [
        "com.microsoft.vscode",
        "com.microsoft.vscodeinsiders",
        "com.apple.dt.xcode",
        "com.apple.terminal",
        "com.googlecode.iterm2",
        "com.mitchellh.ghostty",
        "dev.warp.warp-stable",
        "us.zoom.xos",
        "com.tinyspeck.slackmacgap",
        "com.hnc.discord",
        "com.google.antigravity",
        "com.todesktop.230313mzl4w4u92",
    ]

    public static let defaultGameBundleIds: Set<String> = [
        "com.valvesoftware.steam",
        "com.valvesoftware.steam.helper",
        "com.riotgames.LeagueofLegends.GameClient",
        "com.riotgames.LeagueofLegends.LeagueClientUx",
        "com.riotgames.valorant",
        "com.roblox.RobloxPlayer",
        "com.mojang.minecraftlauncher",
        "com.mojang.mclauncher",
        "com.epicgames.EpicGamesLauncher",
        "com.blizzard.bnet",
        "com.miHoYo.GenshinImpact",
    ]

    public static let defaultGameAppNameKeywords: [String] = [
        "steam",
        "league of legends",
        "valorant",
        "roblox",
        "minecraft",
        "counter-strike",
        "dota",
        "fortnite",
        "genshin",
        "overwatch",
        "hl2_osx",
    ]

    public static let defaultBrowserBundleIds: Set<String> = [
        "com.brave.Browser",
        "com.apple.Safari",
        "com.google.Chrome",
        "company.thebrowser.Browser",
    ]

    public init(
        backendBaseURL: URL = DaemonConfig.defaultBackendURL,
        pollIntervalSeconds: TimeInterval = 5,
        tickerIntervalSeconds: TimeInterval = 60,
        postGameCooldownSeconds: TimeInterval = 5,
        browserTriggerSeconds: TimeInterval = 1200,
        gameBundleIds: Set<String> = DaemonConfig.defaultGameBundleIds,
        gameAppNameKeywords: [String] = DaemonConfig.defaultGameAppNameKeywords,
        browserBundleIds: Set<String> = DaemonConfig.defaultBrowserBundleIds,
        excludedFullscreenBundleIds: Set<String> = DaemonConfig.defaultExcludedFullscreenBundleIds
    ) {
        self.backendBaseURL = backendBaseURL
        self.pollIntervalSeconds = pollIntervalSeconds
        self.tickerIntervalSeconds = tickerIntervalSeconds
        self.postGameCooldownSeconds = postGameCooldownSeconds
        self.browserTriggerSeconds = browserTriggerSeconds
        self.gameBundleIds = Set(gameBundleIds.map { $0.lowercased() })
        self.gameAppNameKeywords = gameAppNameKeywords.map { $0.lowercased() }
        self.browserBundleIds = Set(browserBundleIds.map { $0.lowercased() })
        self.excludedFullscreenBundleIds = Set(excludedFullscreenBundleIds.map { $0.lowercased() })
    }
}
