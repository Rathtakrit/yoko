@preconcurrency import AVFoundation
import CoreGraphics
import CoreVideo
import Foundation
import os
import Synchronization
import YokoCore

private let engineLog = Logger(subsystem: "com.rathtakrit.yoko", category: "engine")

/// Real-time drum tracking and audio engine backing the `DrumEngine` contract.
///
/// Runs frame scanning, HSV blob tracking, track association, hit detection, tape-free kick
/// motion detection, and drum audio triggering entirely on a dedicated high-priority serial queue,
/// with zero per-frame allocations in steady state and zero main-thread hop before audio playback.
@MainActor
final class LiveDrumEngine: DrumEngine {
    let events: AsyncStream<EngineEvent>
    private let continuation: AsyncStream<EngineEvent>.Continuation
    private(set) var previewSource: PreviewSource?
    let canRecord = true

    private let processingQueue = DispatchQueue(label: "com.rathtakrit.yoko.pipeline", qos: .userInteractive)
    private let audio = DrumAudio()
    private let pipeline: FramePipeline
    private let useSyntheticCamera: Bool

    private var cameraCapture: CameraCapture?
    private var syntheticCamera: SyntheticCamera?
    private var autoRecordTask: Task<Void, Never>?
    private var isRunning = false
    private var audioStarted = false

    init(useSyntheticCamera: Bool? = nil) {
        (events, continuation) = AsyncStream.makeStream(of: EngineEvent.self)

        #if targetEnvironment(simulator)
        let defaultSynthetic = true
        #else
        let defaultSynthetic = UserDefaults.standard.bool(forKey: "YokoSyntheticCamera")
        #endif
        self.useSyntheticCamera = useSyntheticCamera ?? defaultSynthetic
        self.pipeline = FramePipeline(audio: audio, continuation: continuation)
    }

    func start() async throws(CameraFailure) {
        guard !isRunning else { return }

        ensureAudioStarted()
        pipeline.resetForStart()

        if useSyntheticCamera {
            let synthetic = SyntheticCamera(deliveryQueue: processingQueue) { [pipeline] frame in
                pipeline.process(frame)
            }
            let currentStage = pipeline.currentStageSize()
            if currentStage.width > 0 && currentStage.height > 0 {
                synthetic.setStageSize(currentStage)
            }
            syntheticCamera = synthetic
            previewSource = .frames(synthetic)
            isRunning = true
            synthetic.start()
            engineLog.info("LiveDrumEngine started (synthetic camera 1280x720@60fps)")
            scheduleAutoRecordIfRequested()
            return
        }

        let capture = CameraCapture(
            queue: processingQueue,
            onFrame: { [pipeline] frame in
                pipeline.process(frame)
            },
            onStopped: { [weak self] failure in
                Task { @MainActor [weak self] in
                    self?.handleUnexpectedStop(failure)
                }
            }
        )
        try await capture.start()
        cameraCapture = capture
        previewSource = .capture(capture.session)
        isRunning = true
        engineLog.info("LiveDrumEngine started (front camera)")
        scheduleAutoRecordIfRequested()
    }

    func stop() {
        autoRecordTask?.cancel()
        autoRecordTask = nil
        guard isRunning else { return }
        isRunning = false
        syntheticCamera?.stop()
        syntheticCamera = nil
        cameraCapture?.stop()
        cameraCapture = nil
        previewSource = nil
        audio.stop()
        audioStarted = false

        let pipeline = self.pipeline
        processingQueue.async {
            pipeline.resetAll()
        }
        engineLog.info("LiveDrumEngine stopped")
    }

    func apply(_ settings: EngineSettings) {
        pipeline.updateSettings(settings)
    }

    func setStageSize(_ size: CGSize) {
        guard size.width > 0, size.height > 0 else { return }
        pipeline.updateStageSize(size)
        syntheticCamera?.setStageSize(size)
    }

    func resetDetectors() {
        let pipeline = self.pipeline
        processingQueue.async {
            pipeline.resetDetectors()
        }
    }

    func preview(_ zone: ZoneID) {
        ensureAudioStarted()
        audio.play(zone, intensity: 0.85)
    }

    func sampleColor(at point: CGPoint, hueTolerance: Double) async -> ColorRange? {
        let nx = Double(min(1, max(0, point.x)))
        let ny = Double(min(1, max(0, point.y)))
        let pipeline = self.pipeline

        return await withCheckedContinuation { continuation in
            processingQueue.async {
                let sampled = pipeline.sampleColorLocked(nx: nx, ny: ny, hueTolerance: hueTolerance)
                continuation.resume(returning: sampled)
            }
        }
    }

    nonisolated func snapshot() -> FrameSnapshot {
        pipeline.latestSnapshot()
    }

    func startRecording() throws {
        guard isRunning else {
            throw CameraFailure.unknown("Start the camera before recording.")
        }
        try processingQueue.sync {
            try pipeline.startRecordingLocked()
        }
    }

    func stopRecording() async -> RecordingResult? {
        await pipeline.stopRecording(on: processingQueue)
    }

    // MARK: - Private

    private func scheduleAutoRecordIfRequested() {
        let seconds = UserDefaults.standard.double(forKey: "YokoRecordSeconds")
        guard seconds > 0 else { return }
        autoRecordTask?.cancel()
        autoRecordTask = Task { @MainActor [weak self] in
            // Wait for any initial stick-pick calibration launch option before arming capture.
            try? await Task.sleep(for: .milliseconds(1200))
            guard !Task.isCancelled, let self, self.isRunning else { return }
            do {
                try self.startRecording()
            } catch {
                engineLog.error("AutoRecord failed to start: \(error.localizedDescription, privacy: .public)")
                return
            }
            try? await Task.sleep(for: .milliseconds(Int(seconds * 1000.0)))
            guard !Task.isCancelled else { return }
            if let result = await self.stopRecording() {
                engineLog.info(
                    "AutoRecord complete: video=\(result.videoURL.path, privacy: .public) json=\(result.dataURL.path, privacy: .public) durationMs=\(result.durationMs, format: .fixed(precision: 1)) frames=\(result.frameCount) hits=\(result.hitCount)"
                )
            } else {
                engineLog.error("AutoRecord produced no result")
            }
        }
    }

    private func ensureAudioStarted() {
        guard !audioStarted else { return }
        audioStarted = true
        audio.start()
    }

    private func handleUnexpectedStop(_ failure: CameraFailure) {
        guard isRunning else { return }
        isRunning = false
        cameraCapture?.stop()
        cameraCapture = nil
        previewSource = nil
        let pipeline = self.pipeline
        processingQueue.async {
            pipeline.resetAll()
        }
        continuation.yield(.cameraStopped(failure))
    }
}

// MARK: - Serial Pipeline State (owned by processingQueue)

private final class FramePipeline: @unchecked Sendable {
    private let audio: DrumAudio
    private let continuation: AsyncStream<EngineEvent>.Continuation

    private let settingsLock = Mutex(EngineSettings(
        calibration: .empty,
        zones: .default,
        kick: .default,
        hitsEnabled: true,
        soundEnabled: true
    ))
    private let stageSizeLock = Mutex(CGSize(width: 393, height: 852))
    private let snapshotLock = Mutex(FrameSnapshot())

    // Preallocated tracking state (exclusively touched on processingQueue).
    private let scanner = FrameScanner()
    private let blobTracker = BlobTracker()
    private let trackManager = MarkerTrackManager()
    private let hitDetector = HitDetector()
    private let kickMotion = KickMotionDetector()
    private let recorder = DatasetRecorder()

    private var hasScannedFrame = false
    private var lastVisibleStickCount = 0
    private var smoothedProcessMs = 0.0

    // Fixed-capacity timestamp ring for 1-second rolling FPS (zero per-frame allocations).
    private static let fpsRingCapacity = 256
    private static let fpsRingMask = 255
    private var fpsRing = [Double](repeating: 0, count: fpsRingCapacity)
    private var fpsHead = 0
    private var fpsCount = 0

    // Diagnostic telemetry (1 Hz summary log).
    private var lastPerfLogMs = -Double.infinity
    private var loggedHihat = 0
    private var loggedSnare = 0
    private var loggedKick = 0

    init(audio: DrumAudio, continuation: AsyncStream<EngineEvent>.Continuation) {
        self.audio = audio
        self.continuation = continuation
    }

    func updateSettings(_ settings: EngineSettings) {
        settingsLock.withLock { $0 = settings }
    }

    func updateStageSize(_ size: CGSize) {
        stageSizeLock.withLock { $0 = size }
    }

    func currentStageSize() -> CGSize {
        stageSizeLock.withLock { $0 }
    }

    func latestSnapshot() -> FrameSnapshot {
        snapshotLock.withLock { $0 }
    }

    func resetForStart() {
        snapshotLock.withLock { $0 = FrameSnapshot() }
    }

    func resetDetectors() {
        hitDetector.reset()
        kickMotion.reset()
    }

    func startRecordingLocked() throws {
        let settings = settingsLock.withLock { $0 }
        let stageSize = stageSizeLock.withLock { $0 }
        try recorder.startLocked(settings: settings, stageSize: stageSize)
    }

    func stopRecording(on queue: DispatchQueue) async -> RecordingResult? {
        await recorder.stop(on: queue)
    }

    func resetAll() {
        trackManager.reset()
        hitDetector.reset()
        kickMotion.reset()
        hasScannedFrame = false
        lastVisibleStickCount = 0
        smoothedProcessMs = 0
        fpsHead = 0
        fpsCount = 0
        lastPerfLogMs = -Double.infinity
        loggedHihat = 0
        loggedSnare = 0
        loggedKick = 0
        snapshotLock.withLock { $0 = FrameSnapshot() }
    }

    func sampleColorLocked(nx: Double, ny: Double, hueTolerance: Double) -> ColorRange? {
        guard hasScannedFrame else { return nil }
        let range = sampleColorRangeFromPatch(
            rgba: scanner.rgba,
            width: scanner.width,
            height: scanner.height,
            nx: nx,
            ny: ny,
            radiusPx: 3,
            hueTolerance: hueTolerance
        )
        engineLog.info(
            "Sampled color at (\(nx, format: .fixed(precision: 2)), \(ny, format: .fixed(precision: 2))): hue=\(range.hueCenter, format: .fixed(precision: 1)) tol=\(range.hueTolerance, format: .fixed(precision: 0)) minS=\(range.minSaturation, format: .fixed(precision: 2)) minV=\(range.minValue, format: .fixed(precision: 2)) hex=\(range.sampleHex, privacy: .public)"
        )
        return range
    }

    /// Ports `processVideoFrame` from `src/main.ts` onto the dedicated capture/pipeline queue.
    func process(_ frame: CapturedVideoFrame) {
        let start = ContinuousClock.now
        let settings = settingsLock.withLock { $0 }
        let stageSize = stageSizeLock.withLock { $0 }
        let nowMs = frame.timestampMs

        let pixelBuffer = frame.pixelBuffer
        let width = CVPixelBufferGetWidth(pixelBuffer)
        let height = CVPixelBufferGetHeight(pixelBuffer)
        let bytesPerRow = CVPixelBufferGetBytesPerRow(pixelBuffer)

        CVPixelBufferLockBaseAddress(pixelBuffer, .readOnly)
        let crop: CoverCropRect?
        if let base = CVPixelBufferGetBaseAddress(pixelBuffer)?.assumingMemoryBound(to: UInt8.self) {
            crop = scanner.scanBGRA(
                baseAddress: base,
                width: width,
                height: height,
                bytesPerRow: bytesPerRow,
                orientation: frame.orientation,
                stageWidth: Double(stageSize.width),
                stageHeight: Double(stageSize.height),
                mirrored: true
            )
        } else {
            crop = nil
        }
        CVPixelBufferUnlockBaseAddress(pixelBuffer, .readOnly)

        guard let crop else { return }
        hasScannedFrame = true

        let detection = blobTracker.detect(
            rgba: scanner.rgba,
            width: scanner.width,
            height: scanner.height,
            calibration: settings.calibration
        )
        let markers = trackManager.update(detection, nowMs: nowMs)

        let visibleSticks = settings.calibration.stick != nil ? markers.visibleStickCount : 0
        if visibleSticks != lastVisibleStickCount {
            lastVisibleStickCount = visibleSticks
            continuation.yield(.visibleSticksChanged(visibleSticks))
        }

        var hits: [HitEvent] = settings.hitsEnabled
            ? hitDetector.process(
                markers: markers,
                zones: settings.zones,
                nowMs: nowMs,
                options: HitProcessOptions(enableColorKick: settings.kick.mode == .color)
            )
            : []

        let kickMotionLevel: Double
        if settings.hitsEnabled && settings.kick.mode != .color {
            let stickMask: UnsafeBufferPointer<UInt8>? = settings.calibration.stick != nil ? blobTracker.mask : nil
            let motionSample = kickMotion.process(
                rgba: scanner.rgba,
                width: scanner.width,
                height: scanner.height,
                kickZone: settings.zones.kick,
                config: settings.kick,
                nowMs: nowMs,
                stickMask: stickMask
            )
            kickMotionLevel = motionSample.level
            if let kickHit = motionSample.hit {
                hits.append(kickHit)
            }
        } else {
            kickMotionLevel = 0
        }

        // Play hit sounds directly from the capture queue (no main-thread hop).
        if settings.soundEnabled && !hits.isEmpty {
            for hit in hits {
                audio.play(hit: hit)
            }
        }

        let elapsed = start.duration(to: .now)
        let processMs = Double(elapsed.components.seconds) * 1000.0
            + Double(elapsed.components.attoseconds) * 1e-15
        smoothedProcessMs = smoothedProcessMs == 0 ? processMs : smoothedProcessMs * 0.8 + processMs * 0.2

        if recorder.isRecording {
            recorder.appendFrameLocked(
                frame: frame,
                crop: crop,
                stageSize: stageSize,
                processMs: processMs,
                markers: markers,
                hits: hits
            )
        }

        let fps = recordFpsTimestamp(nowMs)

        let snapshot = FrameSnapshot(
            markers: markers,
            kickMotionLevel: kickMotionLevel,
            framesPerSecond: fps,
            processMs: smoothedProcessMs
        )
        snapshotLock.withLock { $0 = snapshot }

        if !hits.isEmpty {
            for hit in hits {
                switch hit.zone {
                case .hihat: loggedHihat += 1
                case .snare: loggedSnare += 1
                case .kick: loggedKick += 1
                }
                engineLog.info(
                    "Hit zone=\(hit.zone.rawValue, privacy: .public) tracker=\(hit.tracker.rawValue, privacy: .public) vy=\(hit.vy, format: .fixed(precision: 2)) x=\(hit.x, format: .fixed(precision: 2)) y=\(hit.y, format: .fixed(precision: 2)) totals=(\(self.loggedHihat),\(self.loggedSnare),\(self.loggedKick))"
                )
            }
            continuation.yield(.hits(hits))
        }

        if nowMs - lastPerfLogMs >= 1000.0 {
            lastPerfLogMs = nowMs
            engineLog.info(
                "Perf fps=\(fps) processMs=\(self.smoothedProcessMs, format: .fixed(precision: 2)) visibleSticks=\(visibleSticks) totals=(\(self.loggedHihat),\(self.loggedSnare),\(self.loggedKick)) audioRendered=\(self.audio.renderedTriggerCount)"
            )
        }
    }

    private func recordFpsTimestamp(_ nowMs: Double) -> Int {
        // Evict timestamps older than 1000 ms.
        while fpsCount > 0 && nowMs - fpsRing[fpsHead] > 1000.0 {
            fpsHead = (fpsHead &+ 1) & Self.fpsRingMask
            fpsCount &-= 1
        }
        if fpsCount == Self.fpsRingCapacity {
            fpsHead = (fpsHead &+ 1) & Self.fpsRingMask
            fpsCount &-= 1
        }
        let tail = (fpsHead &+ fpsCount) & Self.fpsRingMask
        fpsRing[tail] = nowMs
        fpsCount &+= 1
        return fpsCount
    }
}
