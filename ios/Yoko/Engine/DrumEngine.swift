import AVFoundation
import CoreGraphics
import QuartzCore
import YokoCore

// The seam between the capture pipeline and the UI.
//
// Threading: the engine runs camera frames, tracking, hit detection, and drum audio off the
// main thread. The UI talks to it only through `StudioModel`, which lives on the main actor.
// Per-frame state is pulled with `snapshot()` once per display frame; discrete events
// (hits, tracking changes, failures) are pushed through `events`.

/// Milliseconds on the host clock. Capture timestamps, hit timestamps, and UI animation
/// all use this clock, so the overlay can compare a hit's `timestampMs` with `now()`.
enum EngineClock {
    static func now() -> Double { CACurrentMediaTime() * 1000 }
}

/// Everything the pipeline reads at the start of each frame. Applied as one value.
struct EngineSettings: Equatable, Sendable {
    var calibration: CalibrationConfig
    var zones: ZoneLayout
    var kick: KickConfig
    /// False while the player edits zones, so drags never trigger drums.
    var hitsEnabled: Bool
    var soundEnabled: Bool
}

/// What the pipeline produced for the newest frame.
struct FrameSnapshot: Equatable, Sendable {
    var markers: MarkerSet = .initial
    /// Live tape-free kick meter [0, 1]. Zero in color kick mode.
    var kickMotionLevel: Double = 0
    /// Frames processed in the last second.
    var framesPerSecond: Int = 0
    /// Smoothed processing time per frame in milliseconds.
    var processMs: Double = 0
}

enum CameraFailure: Error, Equatable, Sendable {
    case permissionDenied
    case notFound
    case inUse
    case interrupted
    case unknown(String)

    var title: String {
        switch self {
        case .permissionDenied: "Camera permission needed"
        case .notFound: "No front camera found"
        case .inUse: "Camera is busy"
        case .interrupted: "Camera paused"
        case .unknown: "Could not start camera"
        }
    }

    var message: String {
        switch self {
        case .permissionDenied:
            "Allow camera access for YOKO in Settings, then tap Retry camera. Video stays on this device."
        case .notFound:
            "This device has no front camera YOKO can use."
        case .inUse:
            "Another app is using the camera. Close it and tap Retry camera."
        case .interrupted:
            "The camera stopped while YOKO was in the background or another app took it. Tap Retry camera."
        case .unknown(let detail):
            detail.isEmpty ? "Unexpected camera error. Tap Retry camera." : detail
        }
    }
}

/// Discrete things the pipeline reports. Delivered to one consumer on the main actor.
enum EngineEvent: Sendable {
    /// Hits from one frame in detection order. The engine has already played their sound.
    case hits([HitEvent])
    /// The number of visible stick tips changed (0, 1, or 2).
    case visibleSticksChanged(Int)
    /// Capture stopped without the player asking.
    case cameraStopped(CameraFailure)
}

/// Generated frames for the stage when there is no capture session.
protocol FrameImageSource: AnyObject, Sendable {
    /// The newest frame, upright and unmirrored, as the camera would see it. Nil before the first frame.
    func latestImage() -> CGImage?
}

/// What the stage draws under the overlay. Both cases are shown aspect-filled and mirrored,
/// which matches the scanner's cover crop and mirror (see AGENTS.md, Coordinate Contract).
enum PreviewSource {
    case capture(AVCaptureSession)
    case frames(any FrameImageSource)
}

struct RecordingResult: Equatable, Sendable {
    var videoURL: URL
    var dataURL: URL
    var durationMs: Double
    var frameCount: Int
    var hitCount: Int
}

@MainActor
protocol DrumEngine: AnyObject {
    /// Discrete engine events. Exactly one consumer: `StudioModel`.
    var events: AsyncStream<EngineEvent> { get }
    /// Non-nil while the camera runs.
    var previewSource: PreviewSource? { get }
    /// Whether `startRecording()` can work on this engine and device.
    var canRecord: Bool { get }

    /// Asks for camera permission if needed, then starts capture and processing.
    func start() async throws(CameraFailure)
    func stop()

    func apply(_ settings: EngineSettings)
    /// The stage size in points. The scanner crops each frame to this aspect before scaling to 160x120.
    func setStageSize(_ size: CGSize)
    /// Clears hit cooldowns, arming, and the kick detector's previous frame.
    func resetDetectors()
    /// Plays a drum without counting a hit.
    func preview(_ zone: ZoneID)
    /// Samples a color from the newest scan frame around a normalized stage point.
    func sampleColor(at point: CGPoint, hueTolerance: Double) async -> ColorRange?
    /// A copy of the newest frame state. Safe from any thread; call it once per display frame.
    nonisolated func snapshot() -> FrameSnapshot

    func startRecording() throws
    /// Finishes the video and the hit-data JSON. Nil if nothing was recording.
    func stopRecording() async -> RecordingResult?
}
