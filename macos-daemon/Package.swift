// swift-tools-version: 6.0
import PackageDescription

let package = Package(
    name: "DeutschCompanion",
    platforms: [
        .macOS(.v13)
    ],
    products: [
        .library(
            name: "DeutschCompanionCore",
            targets: ["DeutschCompanionCore"]
        ),
        .executable(
            name: "DeutschCompanionDaemon",
            targets: ["DeutschCompanionDaemon"]
        ),
    ],
    targets: [
        .target(
            name: "DeutschCompanionCore",
            path: "Sources/DeutschCompanionCore"
        ),
        .executableTarget(
            name: "DeutschCompanionDaemon",
            dependencies: ["DeutschCompanionCore"],
            path: "Sources/DeutschCompanionDaemon",
            linkerSettings: [
                .linkedFramework("AppKit"),
                .linkedFramework("WebKit"),
                .linkedFramework("CoreGraphics"),
            ]
        ),
        .testTarget(
            name: "DeutschCompanionCoreTests",
            dependencies: ["DeutschCompanionCore"],
            path: "Tests/DeutschCompanionCoreTests"
        ),
    ]
)
