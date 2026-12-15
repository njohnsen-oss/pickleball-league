// swift-tools-version:5.9
// LiveCore: the watch app's scoring engine, data models and league API client.
// Foundation only, so `swift test` runs it on a Mac (or Linux) without the
// watch SDK; the app and the watch-face widget both link it.
import PackageDescription

let package = Package(
    name: "LiveCore",
    platforms: [.watchOS(.v10), .macOS(.v13), .iOS(.v17)],
    products: [
        .library(name: "LiveCore", targets: ["LiveCore"])
    ],
    targets: [
        .target(name: "LiveCore"),
        .testTarget(
            name: "LiveCoreTests",
            dependencies: ["LiveCore"],
            resources: [.copy("Fixtures")]
        )
    ]
)
