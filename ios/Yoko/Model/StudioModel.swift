import Foundation
import Observation
import UIKit
import YokoCore

/// Which editor the kit panel shows. `play` shows none.
enum UIMode: Equatable, Sendable {
    case play
    case pickStick
    case kick
    case zones
}

enum CameraState: Equatable, Sendable {
    case idle
    case starting
    case live
    case failed(CameraFailure)
}

enum RecordingState: Equatable, Sendable {
    case idle
    case capturing(startedAt: Date)
    case stopping
}

/// The ring that expands where the player tapped to sample a color.
struct PickReticle: Equatable, Sendable {
    /// Normalized stage point.
    var x: Double
    var y: Double
    var hex: String
    var startedAtMs: Double
}

/// App state and every player intent. Ported from src/main.ts.
/// Views read state and call intents; they never talk to the engine directly.
@MainActor
@Observable
final class StudioModel {
    // Saved on this device.
    private(set) var calibration: CalibrationConfig
    private(set) var zones: ZoneLayout
    private(set) var kick: KickConfig
    private(set) var soundEnabled: Bool

    // Session.
    private(set) var mode: UIMode = .play
    private(set) var camera: CameraState = .idle
    private(set) var counts: [ZoneID: Int] = [.hihat: 0, .snare: 0, .kick: 0]
    /// The newest counted hit. Drives the hit banner.
    private(set) var lastHit: HitEvent?
    private(set) var visibleSticks = 0
    private(set) var recording: RecordingState = .idle
    /// Set when a recording finishes; the UI presents it and clears it.
    var completedRecording: RecordingResult?
    private(set) var pickReticle: PickReticle?

    /// When each zone was last hit, in `EngineClock` milliseconds. The overlay reads this
    /// every display frame, so changes skip observation.
    @ObservationIgnored private(set) var zoneFlashMs: [ZoneID: Double] = [:]

    @ObservationIgnored let engine: any DrumEngine
    @ObservationIgnored private let defaults: UserDefaults
    @ObservationIgnored private var eventTask: Task<Void, Never>?

    init(engine: any DrumEngine, defaults: UserDefaults = .standard) {
        self.engine = engine
        self.defaults = defaults
        let saved = PersistedState.parse(defaults.data(forKey: PersistedState.storageKey))
        calibration = saved.calibration
        zones = saved.zones
        kick = saved.kick
        soundEnabled = saved.soundEnabled
        pushSettings()

        eventTask = Task { [weak self, events = engine.events] in
            for await event in events {
                self?.handle(event)
            }
        }
    }

    // MARK: Derived state

    var isLive: Bool { camera == .live }

    /// The color the current editor samples: stick color, or foot tape in color kick mode.
    var activeColorRole: ColorRole? {
        switch mode {
        case .pickStick: .stick
        case .kick where kick.mode == .color: .foot
        default: nil
        }
    }

    var activeColorRange: ColorRange? {
        activeColorRole.flatMap { calibration[$0] }
    }

    /// Stick and foot tape are too close in hue to tell apart.
    var colorsTooClose: Bool {
        guard let stick = calibration.stick, let foot = calibration.foot else { return false }
        return hueDistance(stick.hueCenter, foot.hueCenter) < 20
    }

    var showsTrackingPrompt: Bool {
        isLive && mode == .play && calibration.stick == nil
    }

    var canRecord: Bool { isLive && engine.canRecord }

    var isRecording: Bool {
        if case .capturing = recording { true } else { false }
    }

    // MARK: Camera

    func startCamera() async {
        guard camera != .starting, camera != .live else { return }
        camera = .starting
        do {
            try await engine.start()
            camera = .live
            UIApplication.shared.isIdleTimerDisabled = true
        } catch {
            camera = .failed(error)
        }
    }

    func stopCamera() async {
        if isRecording { await toggleRecording() }
        engine.stop()
        camera = .idle
        visibleSticks = 0
        pickReticle = nil
        UIApplication.shared.isIdleTimerDisabled = false
        engine.resetDetectors()
        setMode(.play)
    }

    func stageSizeChanged(_ size: CGSize) {
        engine.setStageSize(size)
    }

    // MARK: Modes

    func setMode(_ next: UIMode) {
        if next == .zones, case .failed = camera {
            camera = .idle
        }
        mode = next
        pushSettings()
    }

    /// A tap on the stage at a normalized point. Samples a color in the stick or color-kick editor.
    func tapStage(at point: CGPoint) async {
        guard isLive, let role = activeColorRole else { return }
        let tolerance = calibration[role]?.hueTolerance ?? 18
        guard let range = await engine.sampleColor(at: point, hueTolerance: tolerance) else { return }
        calibration[role] = range
        pickReticle = PickReticle(x: point.x, y: point.y, hex: range.sampleHex, startedAtMs: EngineClock.now())
        saveAndPush()
    }

    func setHueTolerance(_ degrees: Double) {
        guard let role = activeColorRole, let current = calibration[role] else { return }
        calibration[role] = withHueTolerance(current, degrees)
        saveAndPush()
    }

    func clearActiveColor() {
        guard let role = activeColorRole else { return }
        calibration[role] = nil
        saveAndPush()
    }

    func setKickMode(_ next: KickMode) {
        guard kick.mode != next else { return }
        kick.mode = next
        engine.resetDetectors()
        saveAndPush()
    }

    func setKickSensitivity(_ value: Int) {
        let sensitivity = min(10, max(1, value))
        guard kick.sensitivity != sensitivity else { return }
        kick.sensitivity = sensitivity
        saveAndPush()
    }

    // MARK: Zones

    /// Live update while a drag is in progress. Not saved.
    func updateZones(_ layout: ZoneLayout) {
        zones = layout
        pushSettings()
    }

    /// The drag ended.
    func commitZones(_ layout: ZoneLayout) {
        zones = layout
        engine.resetDetectors()
        saveAndPush()
    }

    func resetZones() {
        commitZones(.default)
    }

    // MARK: Session

    func resetCounts() {
        counts = [.hihat: 0, .snare: 0, .kick: 0]
        lastHit = nil
        zoneFlashMs = [:]
        engine.resetDetectors()
    }

    func toggleSound() {
        soundEnabled.toggle()
        saveAndPush()
    }

    func previewPad(_ zone: ZoneID) {
        guard soundEnabled else { return }
        engine.preview(zone)
    }

    func toggleRecording() async {
        switch recording {
        case .idle:
            guard canRecord else { return }
            do {
                try engine.startRecording()
                recording = .capturing(startedAt: Date())
            } catch {
                recording = .idle
            }
        case .capturing:
            recording = .stopping
            completedRecording = await engine.stopRecording()
            recording = .idle
        case .stopping:
            return
        }
    }

    // MARK: Engine events

    private func handle(_ event: EngineEvent) {
        switch event {
        case .hits(let hits):
            for hit in hits {
                counts[hit.zone, default: 0] += 1
                zoneFlashMs[hit.zone] = hit.timestampMs
            }
            lastHit = hits.last
        case .visibleSticksChanged(let count):
            visibleSticks = count
        case .cameraStopped(let failure):
            if isRecording {
                Task { await toggleRecording() }
            }
            camera = .failed(failure)
            visibleSticks = 0
            UIApplication.shared.isIdleTimerDisabled = false
            setMode(.play)
        }
    }

    private func saveAndPush() {
        let state = PersistedState(calibration: calibration, zones: zones, kick: kick, soundEnabled: soundEnabled)
        defaults.set(state.encoded(), forKey: PersistedState.storageKey)
        pushSettings()
    }

    private func pushSettings() {
        engine.apply(EngineSettings(
            calibration: calibration,
            zones: zones,
            kick: kick,
            hitsEnabled: mode != .zones,
            soundEnabled: soundEnabled
        ))
    }
}
