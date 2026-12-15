import Foundation

/// Launch arguments that put the app in a known state for simulator checks and screenshots,
/// because a headless simulator cannot be tapped. They land in the UserDefaults argument
/// domain and are never saved. Example:
///
///     xcrun simctl launch <udid> com.rathtakrit.yoko -YokoAutoStart YES -YokoPickStickAt 0.23,0.3
struct LaunchOptions {
    /// `-YokoPreviewEngine YES`: use `PreviewDrumEngine` instead of the camera engine.
    var previewEngine: Bool
    /// `-YokoSyntheticCamera YES`: feed the camera engine synthetic frames on a device.
    /// The simulator always uses them.
    var syntheticCamera: Bool
    /// `-YokoAutoStart YES`: start the camera on launch.
    var autoStart: Bool
    /// `-YokoPickStickAt x,y`: after the camera starts, sample the stick color at this
    /// normalized stage point, exactly as a tap in the Stick color editor would.
    var pickStickAt: CGPoint?
    /// `-YokoMode play|pickStick|kick|zones`: open an editor on launch.
    var mode: UIMode?
    /// `-YokoRecordSeconds n`: record for `n` seconds through the Record button's path,
    /// which ends on the share sheet.
    var recordSeconds: Double?

    init(defaults: UserDefaults = .standard) {
        previewEngine = defaults.bool(forKey: "YokoPreviewEngine")
        syntheticCamera = defaults.bool(forKey: "YokoSyntheticCamera")
        autoStart = defaults.bool(forKey: "YokoAutoStart")
        pickStickAt = defaults.string(forKey: "YokoPickStickAt").flatMap(Self.point)
        mode = switch defaults.string(forKey: "YokoMode") {
        case "play": .play
        case "pickStick": .pickStick
        case "kick": .kick
        case "zones": .zones
        default: nil
        }
        let seconds = defaults.double(forKey: "YokoRecordSeconds")
        recordSeconds = seconds > 0 ? seconds : nil
    }

    private static func point(_ text: String) -> CGPoint? {
        let parts = text.split(separator: ",").compactMap { Double($0.trimmingCharacters(in: .whitespaces)) }
        guard parts.count == 2 else { return nil }
        return CGPoint(x: parts[0], y: parts[1])
    }
}

extension StudioModel {
    /// Applies `LaunchOptions`. Call once from the root view's `.task`.
    func applyLaunchOptions(_ options: LaunchOptions = LaunchOptions()) async {
        if options.autoStart || options.pickStickAt != nil {
            await startCamera()
        }
        if let point = options.pickStickAt, isLive {
            setMode(.pickStick)
            // Give the pipeline time to scan its first frames.
            try? await Task.sleep(for: .milliseconds(800))
            await tapStage(at: point)
            setMode(.play)
        }
        if let mode = options.mode {
            setMode(mode)
        }
        if let seconds = options.recordSeconds, isLive {
            await toggleRecording()
            try? await Task.sleep(for: .seconds(seconds))
            await toggleRecording()
        }
    }
}
