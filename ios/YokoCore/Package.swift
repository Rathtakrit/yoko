// swift-tools-version: 6.0
import PackageDescription

let package = Package(
    name: "YokoCore",
    platforms: [.iOS(.v18), .macOS(.v15)],
    products: [
        .library(name: "YokoCore", targets: ["YokoCore"]),
    ],
    targets: [
        .target(
            name: "YokoCore",
            swiftSettings: [
                .unsafeFlags(["-O"], .when(configuration: .debug)),
            ]
        ),
        .testTarget(name: "YokoCoreTests", dependencies: ["YokoCore"]),
    ]
)
