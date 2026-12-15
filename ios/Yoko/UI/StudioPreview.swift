#if DEBUG
import Foundation
import YokoCore

/// Headless UI fixtures, enabled only with -YokoPreviewEngine YES.
enum StudioPreview {
    static var screen: String? {
        LaunchOptions().previewEngine ? UserDefaults.standard.string(forKey: "YokoScreen") : nil
    }

    /// -YokoPreviewKit empty|sticks|color|warning. Keep fixture saves separate from the player's kit.
    static func defaults() -> UserDefaults {
        guard LaunchOptions().previewEngine,
              let kit = UserDefaults.standard.string(forKey: "YokoPreviewKit"),
              let suite = UserDefaults(suiteName: "com.rathtakrit.yoko.preview") else { return .standard }
        var state = PersistedState.defaults
        let stick = ColorRange(hueCenter: 24, hueTolerance: 18, minSaturation: 0.4, minValue: 0.35, sampleHex: "#ff7a1a")
        if kit != "empty" { state.calibration.stick = stick }
        if kit == "color" || kit == "warning" {
            state.kick.mode = .color
            state.calibration.foot = kit == "warning" ? stick : ColorRange(
                hueCenter: 165, hueTolerance: 18, minSaturation: 0.4, minValue: 0.35, sampleHex: "#2ce0b4"
            )
        }
        suite.set(state.encoded(), forKey: PersistedState.storageKey)
        return suite
    }

    static var recording: RecordingResult {
        RecordingResult(
            videoURL: URL.temporaryDirectory.appending(path: "Yoko.mov"),
            dataURL: URL.temporaryDirectory.appending(path: "Yoko.json"),
            durationMs: 12_300, frameCount: 740, hitCount: 96
        )
    }
}
#endif
