import SwiftUI

@main
struct YokoApp: App {
    @State private var model = StudioModel(engine: EngineFactory.make())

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
