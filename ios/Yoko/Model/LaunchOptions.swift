import Foundation

/// Launch arguments that put the app in a known state for simulator checks and screenshots,
/// because a headless simulator cannot be tapped. They land in the UserDefaults argument
/// domain and are never saved. Example:
///
///     xcrun simctl launch <udid> com.rathtakrit.yoko -YokoPreviewEngine YES -YokoAutoStart YES -YokoMode zones
struct LaunchOptions {
    /// `-YokoPreviewEngine YES`: use `PreviewDrumEngine` instead of the camera engine.
    var previewEngine: Bool
    /// `-YokoAutoStart YES`: start the camera on launch.
    var autoStart: Bool
    /// `-YokoMode play|pickStick|kick|zones`: open an editor on launch.
    var mode: UIMode?

    init(defaults: UserDefaults = .standard) {
        previewEngine = defaults.bool(forKey: "YokoPreviewEngine")
        autoStart = defaults.bool(forKey: "YokoAutoStart")
        mode = switch defaults.string(forKey: "YokoMode") {
        case "play": .play
        case "pickStick": .pickStick
        case "kick": .kick
        case "zones": .zones
        default: nil
        }
    }
}

extension StudioModel {
    /// Applies `LaunchOptions`. Call once from the root view's `.task`.
    func applyLaunchOptions(_ options: LaunchOptions = LaunchOptions()) async {
        if options.autoStart {
            await startCamera()
        }
        if let mode = options.mode {
            setMode(mode)
        }
    }
}
