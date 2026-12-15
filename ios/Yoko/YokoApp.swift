import SwiftUI

@main
struct YokoApp: App {
    @State private var model = StudioModel(engine: EngineFactory.make())

    var body: some Scene {
        WindowGroup {
            StudioView(model: model)
                .task { await model.applyLaunchOptions() }
        }
    }
}
