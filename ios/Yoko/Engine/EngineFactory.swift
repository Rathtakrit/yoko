import Foundation

@MainActor
enum EngineFactory {
    /// The engine the app runs with. `-YokoPreviewEngine YES` forces the stand-in engine.
    static func make(options: LaunchOptions = LaunchOptions()) -> any DrumEngine {
        if options.previewEngine {
            return PreviewDrumEngine()
        }
        return LiveDrumEngine(useSyntheticCamera: options.syntheticCamera)
    }
}
