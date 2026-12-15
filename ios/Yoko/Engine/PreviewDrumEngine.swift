import CoreGraphics
import Foundation
import Synchronization
import YokoCore

/// A stand-in engine for SwiftUI previews and UI work. No camera, no audio, no tracking:
/// it animates two sticks over the current zones and plays a fixed 100 BPM rock beat
/// (hi-hat eighths, kick on 1 and 3, snare on 2 and 4).
/// Launch the app with `-YokoPreviewEngine` to use it on a simulator or device.
@MainActor
final class PreviewDrumEngine: DrumEngine {
    let events: AsyncStream<EngineEvent>
    private let continuation: AsyncStream<EngineEvent>.Continuation
    private(set) var previewSource: PreviewSource?
    let canRecord = false

    private let latest = Mutex(FrameSnapshot())
    private let frames = StaticFrameSource()
    private var settings = EngineSettings(
        calibration: .empty,
        zones: .default,
        kick: .default,
        hitsEnabled: true,
        soundEnabled: true
    )
    private var loop: Task<Void, Never>?
    private var startedAtMs = 0.0
    private var lastEighth = -1
    private var lastKickMs = -Double.infinity
    private var nextHitID = 1

    private static let eighthMs = 300.0

    init() {
        (events, continuation) = AsyncStream.makeStream(of: EngineEvent.self)
    }

    func start() async throws(CameraFailure) {
        guard loop == nil else { return }
        previewSource = .frames(frames)
        startedAtMs = EngineClock.now()
        lastEighth = -1
        continuation.yield(.visibleSticksChanged(2))
        loop = Task { [weak self] in
            while !Task.isCancelled {
                self?.tick()
                try? await Task.sleep(for: .milliseconds(16))
            }
        }
    }

    func stop() {
        loop?.cancel()
        loop = nil
        previewSource = nil
        latest.withLock { $0 = FrameSnapshot() }
    }

    func apply(_ settings: EngineSettings) {
        self.settings = settings
    }

    func setStageSize(_ size: CGSize) {}

    func resetDetectors() {
        lastKickMs = -Double.infinity
    }

    func preview(_ zone: ZoneID) {}

    func sampleColor(at point: CGPoint, hueTolerance: Double) async -> ColorRange? {
        ColorRange(
            hueCenter: 24,
            hueTolerance: hueTolerance,
            minSaturation: 0.4,
            minValue: 0.35,
            sampleHex: "#ff7a1a"
        )
    }

    nonisolated func snapshot() -> FrameSnapshot {
        latest.withLock { $0 }
    }

    func startRecording() throws {
        throw CameraFailure.unknown("Recording needs the camera engine.")
    }

    func stopRecording() async -> RecordingResult? { nil }

    private func tick() {
        let now = EngineClock.now()
        let elapsed = now - startedAtMs
        let zones = settings.zones

        let hatPhase = elapsed.truncatingRemainder(dividingBy: Self.eighthMs) / Self.eighthMs
        let snarePhase = (elapsed + 600).truncatingRemainder(dividingBy: 1200) / 1200
        let hat = zones.hihat
        let snare = zones.snare
        let hatY = hat.y + hat.height * 0.5 - 0.16 * sin(.pi * hatPhase)
        let snareY = snare.y + snare.height * 0.5 - 0.2 * sin(.pi * snarePhase)

        var markers = MarkerSet.initial
        markers.stick0 = marker(.stick0, x: hat.x + hat.width * 0.5, y: hatY, now: now)
        markers.stick1 = marker(.stick1, x: snare.x + snare.width * 0.5, y: snareY, now: now)

        let eighth = Int(elapsed / Self.eighthMs)
        var hits: [HitEvent] = []
        if eighth != lastEighth, settings.hitsEnabled {
            lastEighth = eighth
            hits.append(hit(.hihat, .stick0, markers.stick0, now))
            if eighth % 2 == 0 {
                let beat = (eighth / 2) % 4
                if beat == 0 || beat == 2 {
                    let kick = zones.kick
                    lastKickMs = now
                    hits.append(HitEvent(
                        id: nextID(), zone: .kick, tracker: .kickMotion, timestampMs: now,
                        x: kick.x + kick.width * 0.5, y: kick.y + kick.height * 0.5, vy: 0.5
                    ))
                } else {
                    hits.append(hit(.snare, .stick1, markers.stick1, now))
                }
            }
        }

        let kickLevel = settings.kick.mode == .color ? 0 : max(0, 1 - (now - lastKickMs) / 260)
        latest.withLock {
            $0 = FrameSnapshot(markers: markers, kickMotionLevel: kickLevel, framesPerSecond: 60, processMs: 0.4)
        }
        if !hits.isEmpty {
            continuation.yield(.hits(hits))
        }
    }

    private func marker(_ id: ColorTrackerID, x: Double, y: Double, now: Double) -> TrackedMarker {
        var marker = TrackedMarker.empty(id)
        marker.visible = true
        marker.x = x
        marker.y = y
        marker.area = 24
        marker.lastSeenMs = now
        return marker
    }

    private func hit(_ zone: ZoneID, _ id: ColorTrackerID, _ marker: TrackedMarker, _ now: Double) -> HitEvent {
        HitEvent(id: nextID(), zone: zone, tracker: TrackerID(id), timestampMs: now, x: marker.x, y: marker.y, vy: 1.6)
    }

    private func nextID() -> Int {
        defer { nextHitID += 1 }
        return nextHitID
    }
}

/// A dim room with a seated player, drawn once.
private final class StaticFrameSource: FrameImageSource, @unchecked Sendable {
    private let image: CGImage? = StaticFrameSource.render()

    func latestImage() -> CGImage? { image }

    private static func render() -> CGImage? {
        let width = 720
        let height = 1280
        guard
            let space = CGColorSpace(name: CGColorSpace.sRGB),
            let ctx = CGContext(
                data: nil, width: width, height: height, bitsPerComponent: 8, bytesPerRow: 0,
                space: space,
                bitmapInfo: CGImageAlphaInfo.premultipliedFirst.rawValue | CGBitmapInfo.byteOrder32Little.rawValue
            )
        else { return nil }

        let colors = [
            CGColor(srgbRed: 0.22, green: 0.21, blue: 0.19, alpha: 1),
            CGColor(srgbRed: 0.09, green: 0.09, blue: 0.09, alpha: 1),
        ] as CFArray
        if let gradient = CGGradient(colorsSpace: space, colors: colors, locations: [0, 1]) {
            ctx.drawRadialGradient(
                gradient,
                startCenter: CGPoint(x: 360, y: 760), startRadius: 0,
                endCenter: CGPoint(x: 360, y: 760), endRadius: 900,
                options: [.drawsAfterEndLocation]
            )
        }

        // Head, torso, and thighs of a seated player (CoreGraphics origin is bottom left).
        ctx.setFillColor(CGColor(srgbRed: 0.31, green: 0.29, blue: 0.27, alpha: 1))
        ctx.fillEllipse(in: CGRect(x: 290, y: 980, width: 140, height: 170))
        ctx.addPath(CGPath(roundedRect: CGRect(x: 205, y: 560, width: 310, height: 420), cornerWidth: 90, cornerHeight: 90, transform: nil))
        ctx.fillPath()
        ctx.addPath(CGPath(roundedRect: CGRect(x: 170, y: 300, width: 380, height: 290), cornerWidth: 70, cornerHeight: 70, transform: nil))
        ctx.fillPath()
        return ctx.makeImage()
    }
}
