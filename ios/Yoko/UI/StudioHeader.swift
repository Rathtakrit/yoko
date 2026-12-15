import SwiftUI

struct StudioHeader: View {
    let model: StudioModel
    let showGuide: () -> Void

    var body: some View {
        HStack(spacing: 4) {
            Image(decorative: "BrandMark").resizable().frame(width: 31, height: 31)
            Text("YOKO")
                .font(.custom(StudioFont.wordmark.name, fixedSize: 26))
                .tracking(-1.8)
                .transformEffect(CGAffineTransform(a: 1, b: 0, c: -0.12, d: 1, tx: 2, ty: 0))
                .accessibilityAddTraits(.isHeader)
            Spacer(minLength: 0)
            Button(action: showGuide) {
                Image(systemName: "questionmark.circle").frame(width: 44, height: 44).contentShape(Rectangle())
            }
            .accessibilityLabel("How to play")
            Button(action: model.toggleSound) {
                Image(systemName: model.soundEnabled ? "speaker.wave.2" : "speaker.slash")
                    .frame(width: 44, height: 44).contentShape(Rectangle())
            }
            .accessibilityLabel("Drum sound")
            .accessibilityValue(model.soundEnabled ? "Sound on" : "Sound off")
            record
        }
        .font(.system(size: 20, weight: .medium))
        .padding(.horizontal, 15)
        .frame(minHeight: 58)
        .background(Color(rgb: 0xfffefa))
        .overlay(alignment: .bottom) { Color.line.frame(height: 1) }
    }

    private var record: some View {
        let active = model.isRecording
        let enabled = model.canRecord && model.recording != .stopping
        let shape = RoundedRectangle(cornerRadius: 12)
        return Button { Task { await model.toggleRecording() } } label: {
            HStack(spacing: 7) {
                RoundedRectangle(cornerRadius: active ? 2 : 5)
                    .fill(active ? .white : Color(rgb: 0xed493d))
                    .frame(width: 10, height: 10)
                switch model.recording {
                case .capturing(let start):
                    TimelineView(.periodic(from: start, by: 1)) { tick in
                        let seconds = max(0, Int(tick.date.timeIntervalSince(start)))
                        Text(String(format: "Stop · %02d:%02d", seconds / 60, seconds % 60))
                    }
                case .stopping:
                    Text("Saving…")
                case .idle:
                    Text("Record")
                }
            }
            .font(.studio(14, .semibold))
            .dynamicTypeSize(...DynamicTypeSize.xLarge)
            .lineLimit(1).minimumScaleFactor(0.75)
            .foregroundStyle(active ? .white : enabled ? Color.ink : Color.muted)
            .padding(.horizontal, 12)
            .frame(minHeight: 38)
            .background(active ? Color(rgb: 0xa82619) : enabled ? .white : Color.paper, in: shape)
            .overlay(shape.strokeBorder(active ? .clear : Color.line))
            .frame(minHeight: 44).contentShape(Rectangle())
        }
        .disabled(!enabled)
        .accessibilityLabel(active ? "Stop recording" : "Start recording")
        .accessibilityHint(model.isLive ? "Record video and hit data" : "Start the camera to record")
    }
}
