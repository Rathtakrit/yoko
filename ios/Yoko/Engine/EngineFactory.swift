import Foundation

@MainActor
enum EngineFactory {
    /// The engine the app runs with. `-YokoPreviewEngine YES` forces the stand-in engine.
    static func make(options: LaunchOptions = LaunchOptions()) -> any DrumEngine {
        if options.previewEngine {
            return PreviewDrumEngine()
        }
        // The camera engine replaces this line once it lands.
        return PreviewDrumEngine()
    }
}
