import SwiftUI
import YokoCore

struct CameraStage: View {
    let model: StudioModel

    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.scenePhase) private var scenePhase
    @Environment(\.openURL) private var openURL
    @Environment(\.dynamicTypeSize) private var type
    @State private var liveSince = EngineClock.now()

    private var cameraFailure: CameraFailure? {
        if case .failed(let error) = model.camera { return error }
        #if DEBUG
        if model.camera == .idle, StudioPreview.screen == "permission" { return .permissionDenied }
        #endif
        return nil
    }

    var body: some View {
        Group {
            if type >= .xxLarge && !model.isLive && model.mode != .zones {
                message(nil)
                    .padding(.horizontal, 22)
                    .padding(.top, 58)
                    .padding(.bottom, 24)
                    .frame(maxWidth: .infinity, minHeight: 350)
                    .background(StageBackground(viewfinder: false))
                    .overlay(alignment: .topLeading) {
                        status(FrameSnapshot(), now: EngineClock.now())
                            .dynamicTypeSize(...DynamicTypeSize.xxLarge)
                            .padding(14)
                    }
            } else {
                stage
            }
        }
        .onGeometryChange(for: CGSize.self, of: \.size) { model.stageSizeChanged($0) }
        .onChange(of: model.isLive) { liveSince = EngineClock.now() }
        .foregroundStyle(.white)
        .clipShape(.rect(cornerRadius: 20))
        .accessibilityElement(children: .contain)
        .accessibilityLabel("Camera view")
    }

    private var stage: some View {
        GeometryReader { geometry in
            let size = geometry.size
            ZStack {
                if model.isLive, let source = model.engine.previewSource {
                    StagePreviewView(source: source)
                } else {
                    StageBackground(viewfinder: model.mode != .zones)
                }
                TimelineView(.animation(paused: !model.isLive || scenePhase != .active)) { _ in
                    let now = EngineClock.now()
                    let frame = model.isLive ? model.engine.snapshot() : FrameSnapshot()
                    ZStack {
                        if model.isLive || model.mode == .zones {
                            StageOverlay(model: model, frame: frame, now: now, reduceMotion: reduceMotion)
                        }
                        if model.isLive, model.mode != .zones, let hit = model.lastHit,
                           hit.timestampMs >= liveSince, now - hit.timestampMs < 2200 {
                            banner(hit, age: now - hit.timestampMs)
                                .position(x: size.width / 2, y: max(77, size.height * 0.17 + 20))
                                .allowsHitTesting(false)
                        }
                        status(frame, now: now)
                            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
                            .padding(14)
                            .allowsHitTesting(false)
                    }
                }
                .dynamicTypeSize(...DynamicTypeSize.xxLarge)

                if model.isLive {
                    if model.mode != .zones && model.recording == .idle {
                        Button { Task { await model.stopCamera() } } label: {
                            Image(systemName: "video.slash")
                                .font(.system(size: 19, weight: .medium))
                                .frame(width: 44, height: 44)
                                .background(Color.hud, in: .rect(cornerRadius: 12))
                        }
                        .accessibilityLabel("Stop camera")
                        .padding(9)
                        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topTrailing)
                    }
                } else if model.mode != .zones {
                    ScrollView {
                        message(size)
                            .frame(maxWidth: .infinity, minHeight: max(0, size.height - 66))
                            .padding(.horizontal, 22)
                    }
                    .scrollBounceBehavior(.basedOnSize)
                    .padding(.top, 46)
                    .padding(.bottom, 20)
                }
            }
            .frame(width: size.width, height: size.height)
        }
    }

    private func message(_ size: CGSize?) -> some View {
        Group {
            if let error = cameraFailure {
                failure(error)
            } else {
                welcome(size)
            }
        }
        .multilineTextAlignment(.center)
    }

    private func welcome(_ size: CGSize?) -> some View {
        let short = (size?.height ?? 0) < 365
        let artWidth = size.map { min($0.width * 0.59, $0.height * (short ? 0.45 : 0.48)) } ?? 150
        let starting = model.camera == .starting
        return VStack(spacing: 0) {
            Image(decorative: "WelcomeSnare")
                .resizable().scaledToFit()
                .frame(width: artWidth)
                .padding(.bottom, short ? 6 : 10)
            Text("Ready to play?")
                .font(.studio(short ? 26 : 29, .bold))
                .tracking(-1.2)
                .accessibilityAddTraits(.isHeader)
            if !short {
                Text("Play air drums with your sticks and camera.")
                    .font(.studio(14))
                    .foregroundStyle(Color(rgb: 0xc2c1bb))
                    .frame(maxWidth: 260)
                    .padding(.top, 5)
            }
            Button { Task { await model.startCamera() } } label: {
                HStack(spacing: 10) {
                    if starting {
                        ProgressView().tint(Color.ink)
                    } else {
                        Image(systemName: "video").font(.system(size: 19, weight: .semibold))
                    }
                    Text(starting ? "Starting…" : "Start camera")
                }
            }
            .buttonStyle(StudioAction(expand: false))
            .disabled(starting)
            .padding(.top, short ? 12 : 18)
            Label("Video stays on this device", systemImage: "lock")
                .font(.studio(12))
                .foregroundStyle(Color(rgb: 0xb9b9b1))
                .padding(.top, 10)
        }
    }

    private func failure(_ error: CameraFailure) -> some View {
        VStack(spacing: 9) {
            Image(systemName: "video.slash")
                .font(.system(size: 30, weight: .medium))
                .foregroundStyle(Color(rgb: 0xff885d))
                .accessibilityHidden(true)
            Text(error.title)
                .font(.studio(22, .bold)).tracking(-0.7)
                .accessibilityAddTraits(.isHeader)
            Text(error.message)
                .font(.studio(14))
                .foregroundStyle(Color(rgb: 0xd4d3cb))
            Button("Retry camera") { Task { await model.startCamera() } }
                .buttonStyle(StudioAction(expand: false))
                .padding(.top, 6)
            if error == .permissionDenied, let url = URL(string: UIApplication.openSettingsURLString) {
                Button("Open Settings") { openURL(url) }
                    .font(.studio(15, .semibold))
                    .frame(minHeight: 44)
            }
        }
    }

    private func status(_ frame: FrameSnapshot, now: Double) -> some View {
        let starting = model.camera == .starting
        let warn = now - liveSince > 1000 && frame.framesPerSecond < 25
        return HStack(spacing: 7) {
            Circle()
                .fill(model.isLive ? ZoneID.kick.color : starting ? ZoneID.hihat.color : Color(rgb: 0xa5a59f))
                .frame(width: 8, height: 8)
            Text(model.isLive ? "Live" : starting ? "Connecting" : "Camera off")
                .font(.studio(12, .semibold))
            if model.isLive {
                Text("\(frame.framesPerSecond) fps · \(frame.processMs, specifier: "%.1f") ms")
                    .font(.studio(11, .semibold))
                    .foregroundStyle(warn ? Color(rgb: 0xffdc80) : Color(rgb: 0xcfcec9))
                    .padding(.leading, 4)
            }
        }
        .padding(.horizontal, 10).padding(.vertical, 7)
        .background(Color.hud, in: .rect(cornerRadius: 10))
        .accessibilityElement(children: .combine)
    }

    private func banner(_ hit: HitEvent, age: Double) -> some View {
        Text("\(hit.zone.name.uppercased())  ×\(model.counts[hit.zone, default: 0])")
            .font(.studio(19, .bold))
            .foregroundStyle(hit.zone.color)
            .padding(.horizontal, 16).padding(.vertical, 9)
            .background(Color.hud, in: .rect(cornerRadius: 11))
            .scaleEffect(reduceMotion ? 1 : 1 + 0.06 * max(0, 1 - age / 150))
    }
}

private struct StageBackground: View {
    let viewfinder: Bool

    var body: some View {
        Canvas { context, size in
            var dots = Path()
            for x in stride(from: (size.width / 2).truncatingRemainder(dividingBy: 19), to: size.width, by: 19) {
                for y in stride(from: (size.height / 2).truncatingRemainder(dividingBy: 19), to: size.height, by: 19) {
                    dots.addEllipse(in: CGRect(x: x - 1, y: y - 1, width: 2, height: 2))
                }
            }
            context.fill(dots, with: .color(.white.opacity(0.08)))
            if viewfinder {
                let rect = CGRect(x: size.width * 0.06, y: size.height * 0.16,
                                  width: size.width * 0.88, height: size.height * 0.77)
                var corners = Path()
                for x in [rect.minX, rect.maxX] {
                    for y in [rect.minY, rect.maxY] {
                        corners.addRect(CGRect(x: x - 34, y: y - 34, width: 68, height: 68))
                    }
                }
                context.clip(to: corners)
                context.stroke(Path(roundedRect: rect, cornerRadius: 18), with: .color(.white.opacity(0.29)), lineWidth: 2)
            }
        }
        .background(EllipticalGradient(colors: [Color(rgb: 0x30302d), .stage],
                                       center: UnitPoint(x: 0.5, y: 0.4), endRadiusFraction: 0.77))
        .accessibilityHidden(true)
    }
}
