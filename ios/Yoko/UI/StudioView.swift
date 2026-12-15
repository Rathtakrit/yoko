import SwiftUI
import YokoCore

/// Placeholder studio: stage, overlay, and counters wired to `StudioModel`.
struct StudioView: View {
    let model: StudioModel

    var body: some View {
        VStack(spacing: 12) {
            stage
            HStack {
                ForEach(ZoneID.allCases, id: \.self) { zone in
                    Button {
                        model.previewPad(zone)
                    } label: {
                        VStack {
                            Text("\(model.counts[zone, default: 0])").font(.title.monospacedDigit().bold())
                            Text(zone.rawValue.capitalized).font(.caption)
                        }
                        .frame(maxWidth: .infinity)
                    }
                    .buttonStyle(.bordered)
                }
            }
            Button(model.isLive ? "Stop camera" : "Start camera") {
                Task { model.isLive ? await model.stopCamera() : await model.startCamera() }
            }
            .buttonStyle(.borderedProminent)
        }
        .padding()
    }

    private var stage: some View {
        ZStack {
            Color.black
            if let source = model.engine.previewSource, model.isLive {
                StagePreviewView(source: source)
            }
            TimelineView(.animation(paused: !model.isLive)) { context in
                Canvas { ctx, size in
                    drawZones(ctx, size)
                    drawMarkers(ctx, size, model.engine.snapshot())
                }
            }
        }
        .clipShape(.rect(cornerRadius: 20))
        .onGeometryChange(for: CGSize.self, of: \.size) { model.stageSizeChanged($0) }
    }

    private func drawZones(_ ctx: GraphicsContext, _ size: CGSize) {
        for zone in ZoneID.allCases {
            let z = model.zones[zone]
            let rect = CGRect(x: z.x * size.width, y: z.y * size.height, width: z.width * size.width, height: z.height * size.height)
            ctx.stroke(Path(roundedRect: rect, cornerRadius: 12), with: .color(.orange), lineWidth: 2)
        }
    }

    private func drawMarkers(_ ctx: GraphicsContext, _ size: CGSize, _ snapshot: FrameSnapshot) {
        for id in [ColorTrackerID.stick0, .stick1] where snapshot.markers[id].visible {
            let m = snapshot.markers[id]
            let center = CGPoint(x: m.x * size.width, y: m.y * size.height)
            ctx.fill(Path(ellipseIn: CGRect(x: center.x - 7, y: center.y - 7, width: 14, height: 14)), with: .color(.white))
        }
    }
}
