// swift-tools-version: 5.9
import PackageDescription

// The product name must be the one the Capacitor CLI derives from the npm
// package name ("madgigz-instagram-stories" -> "MadgigzInstagramStories"):
// `cap sync` writes that into ios/App/CapApp-SPM/Package.swift.
let package = Package(
    name: "MadgigzInstagramStories",
    platforms: [.iOS(.v15)],
    products: [
        .library(
            name: "MadgigzInstagramStories",
            targets: ["InstagramStoriesPlugin"])
    ],
    dependencies: [
        .package(url: "https://github.com/ionic-team/capacitor-swift-pm.git", from: "8.0.0")
    ],
    targets: [
        .target(
            name: "InstagramStoriesPlugin",
            dependencies: [
                .product(name: "Capacitor", package: "capacitor-swift-pm"),
                .product(name: "Cordova", package: "capacitor-swift-pm")
            ],
            path: "ios/Sources/InstagramStoriesPlugin")
    ]
)
