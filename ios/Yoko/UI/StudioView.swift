import SwiftUI

struct StudioView: View {
    let model: StudioModel
    @Environment(\.dynamicTypeSize) private var type
    @State private var showGuide = false

    var body: some View {
        VStack(spacing: 0) {
            StudioHeader(model: model) { showGuide = true }
            GeometryReader { geometry in
                let compact = geometry.size.height < 630
                let gap: CGFloat = compact ? 8 : 12
                Group {
                    if type >= .xxLarge && !model.isLive && model.mode != .zones {
                        ScrollView {
                            VStack(spacing: gap) {
                                CameraStage(model: model)
                                controls(gap: gap)
                            }
                        }
                    } else {
                        VStack(spacing: gap) {
                            CameraStage(model: model)
                            if type >= .xxLarge || geometry.size.height < 555 {
                                ScrollView { controls(gap: gap) }
                                    .scrollBounceBehavior(.basedOnSize)
                                    .frame(height: geometry.size.height * 0.49)
                                    .id(model.mode)
                            } else {
                                controls(gap: gap)
                                    .fixedSize(horizontal: false, vertical: true)
                            }
                        }
                    }
                }
                .padding(.vertical, gap)
                .padding(.horizontal, 14)
            }
        }
        .buttonStyle(.plain)
        .background(Color.paper)
        .foregroundStyle(Color.ink)
        #if DEBUG
        .onAppear {
            if StudioPreview.screen == "guide" { showGuide = true }
            if StudioPreview.screen == "recording" { model.completedRecording = StudioPreview.recording }
        }
        #endif
        .sheet(isPresented: $showGuide) { GuideSheet() }
        .sheet(isPresented: Binding(
            get: { model.completedRecording != nil && !showGuide },
            set: { if !$0 { model.completedRecording = nil } }
        )) {
            if let recording = model.completedRecording {
                RecordingSheet(result: recording)
            }
        }
    }

    @ViewBuilder
    private func controls(gap: CGFloat) -> some View {
        let panels = VStack(spacing: gap) {
            SessionPanel(model: model)
            KitPanel(model: model)
        }
        if model.mode == .play {
            panels
        } else if model.isLive && type < .xxLarge {
            // Keep the camera crop stable while the player aligns zones and samples colors.
            ZStack {
                panels.hidden()
                KitEditor(model: model, expanded: true)
            }
        } else {
            KitEditor(model: model)
        }
    }
}
