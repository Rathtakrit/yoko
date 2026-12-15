import SwiftUI

private struct SheetHeader: View {
    let title: String
    let closeLabel: String
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        HStack {
            Text(title)
                .font(.studio(23, .bold))
                .tracking(-0.8)
                .accessibilityAddTraits(.isHeader)
            Spacer(minLength: 4)
            Button { dismiss() } label: {
                Image(systemName: "xmark")
                    .font(.system(size: 15, weight: .semibold))
                    .frame(width: 32, height: 32)
                    .background(Color.paper, in: Circle())
                    .frame(width: 44, height: 44)
                    .contentShape(Rectangle())
            }
            .accessibilityLabel(closeLabel)
        }
        .foregroundStyle(Color.ink)
    }
}

struct GuideSheet: View {
    @Environment(\.dismiss) private var dismiss
    @Environment(\.dynamicTypeSize) private var type

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 17) {
                SheetHeader(title: "How to play", closeLabel: "Close guide")
                step(1, "Get in frame",
                     "Face the camera with your head near the top of the view and both knees visible.")
                step(2, "Pick a stick color",
                     "Wrap both stick tips in the same bright tape. Start the camera, choose Stick color and tap a taped tip in the video.")
                step(3, "Line up the zones",
                     "Choose Hit zones. Drag the hi-hat and snare where your sticks land. Use the corners to resize. Your layout saves on this device.")
                step(4, "Play the kick",
                     "Drag the kick zone over your knee or foot. Stomp down to play, or choose Shake in the Kick settings.")
                Text("Record saves camera video and a separate file with hit data. Drum sounds and microphone audio are excluded.")
                    .font(.studio(14))
                    .padding(13)
                    .background(Color.paper, in: .rect(cornerRadius: 13))
                Button("Got it") { dismiss() }.buttonStyle(StudioAction())
                if let version = Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String,
                   let build = Bundle.main.object(forInfoDictionaryKey: "CFBundleVersion") as? String {
                    Text("YOKO \(version) · Build \(build)")
                        .font(.studio(12))
                        .frame(maxWidth: .infinity)
                }
            }
            .padding(22)
        }
        .scrollBounceBehavior(.basedOnSize)
        .foregroundStyle(Color.muted)
        .buttonStyle(.plain)
        .presentationBackground(.white)
        .presentationDragIndicator(.visible)
        .presentationDetents(type > .large ? [.large] : [.height(710), .large])
    }

    private func step(_ number: Int, _ title: String, _ detail: String) -> some View {
        HStack(alignment: .top, spacing: 12) {
            Text("\(number)")
                .font(.studio(14, .bold))
                .foregroundStyle(Color.orangeInk)
                .frame(minWidth: 27, minHeight: 27)
                .background(Color(rgb: 0xffe4d9), in: Circle())
            VStack(alignment: .leading, spacing: 3) {
                Text(title).font(.studio(16, .bold)).foregroundStyle(Color.ink)
                Text(detail).font(.studio(15)).lineSpacing(2)
            }
        }
        .accessibilityElement(children: .combine)
    }
}

struct RecordingSheet: View {
    let result: RecordingResult
    @Environment(\.dynamicTypeSize) private var type

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 13) {
                SheetHeader(title: "Recording complete", closeLabel: "Close recording")
                Text("\(result.durationMs / 1000, specifier: "%.1f")s · \(result.frameCount) frames · \(result.hitCount) hits")
                    .font(.studio(16, .bold))
                Text("Share the video and hit data separately, or save them to Files.")
                    .font(.studio(15))
                    .foregroundStyle(Color.muted)
                    .padding(.bottom, 5)
                ShareLink(item: result.videoURL) {
                    Label("Share video", systemImage: "square.and.arrow.up")
                }
                .buttonStyle(StudioAction())
                ShareLink(item: result.dataURL) {
                    Label("Share hit data", systemImage: "square.and.arrow.up")
                }
                .buttonStyle(StudioAction(primary: false))
            }
            .padding(22)
        }
        .scrollBounceBehavior(.basedOnSize)
        .foregroundStyle(Color.ink)
        .buttonStyle(.plain)
        .presentationBackground(.white)
        .presentationDragIndicator(.visible)
        .presentationDetents(type > .large ? [.large] : [.height(300), .large])
    }
}
