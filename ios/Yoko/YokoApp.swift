import SwiftUI

@main
struct YokoApp: App {
    #if DEBUG
    @State private var model = StudioModel(engine: EngineFactory.make(), defaults: StudioPreview.defaults())
    #else
    @State private var model = StudioModel(engine: EngineFactory.make())
    #endif

    init() {
        StudioFont.register()
    }

    var body: some Scene {
        WindowGroup {
            StudioView(model: model)
                .preferredColorScheme(.light)
                .task { await model.applyLaunchOptions() }
        }
    }
}
