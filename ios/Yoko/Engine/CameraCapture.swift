@preconcurrency import AVFoundation
import CoreMedia
import CoreVideo
import Foundation
import os
import YokoCore

private let cameraLog = Logger(subsystem: "com.rathtakrit.yoko", category: "camera")

/// Raw BGRA frame delivered from either `CameraCapture` or `SyntheticCamera`.
struct CapturedVideoFrame: @unchecked Sendable {
    let pixelBuffer: CVPixelBuffer
    let presentationTime: CMTime
    let timestampMs: Double
    let orientation: FrameOrientation
}

/// Manages the iOS front camera `AVCaptureSession` and delivers raw BGRA sensor frames
/// on a dedicated high-priority serial queue.
final class CameraCapture: NSObject, @unchecked Sendable {
    typealias FrameHandler = @Sendable (CapturedVideoFrame) -> Void
    typealias FailureHandler = @Sendable (CameraFailure) -> Void

    let session = AVCaptureSession()
    let captureQueue: DispatchQueue

    private let onFrame: FrameHandler
    private let onStopped: FailureHandler

    private var videoInput: AVCaptureDeviceInput?
    private var videoOutput: AVCaptureVideoDataOutput?
    private var activeOrientation: FrameOrientation = .rotate90Clockwise
    private var observers: [any NSObjectProtocol] = []
    private var isStopping = false
    private var configured = false

    init(
        queue: DispatchQueue,
        onFrame: @escaping FrameHandler,
        onStopped: @escaping FailureHandler
    ) {
        self.captureQueue = queue
        self.onFrame = onFrame
        self.onStopped = onStopped
        super.init()
    }

    deinit {
        removeObservers()
    }

    /// Requests camera permission, selects a high-fps sharp front-camera format with capped
    /// exposure duration (to prevent low-light/fast-stroke motion blur), and starts capture.
    func start() async throws(CameraFailure) {
        let granted = await ensureAuthorization()
        guard granted else { throw .permissionDenied }

        let device = discoverFrontCamera()
        guard let device else { throw .notFound }

        let orientation = resolveSensorOrientation(for: device)

        do {
            try await withCheckedThrowingContinuation { (continuation: CheckedContinuation<Void, any Error>) in
                captureQueue.async { [self] in
                    do {
                        try configureAndStartLocked(device: device, orientation: orientation)
                        continuation.resume()
                    } catch {
                        continuation.resume(throwing: error)
                    }
                }
            }
        } catch let failure as CameraFailure {
            throw failure
        } catch {
            throw .unknown(error.localizedDescription)
        }
    }

    func stop() {
        captureQueue.async { [self] in
            isStopping = true
            removeObservers()
            if session.isRunning {
                session.stopRunning()
            }
        }
    }

    // MARK: - Private Setup

    private func ensureAuthorization() async -> Bool {
        switch AVCaptureDevice.authorizationStatus(for: .video) {
        case .authorized:
            return true
        case .notDetermined:
            return await AVCaptureDevice.requestAccess(for: .video)
        case .denied, .restricted:
            return false
        @unknown default:
            return false
        }
    }

    private func discoverFrontCamera() -> AVCaptureDevice? {
        if let wide = AVCaptureDevice.default(.builtInWideAngleCamera, for: .video, position: .front) {
            return wide
        }
        let discovery = AVCaptureDevice.DiscoverySession(
            deviceTypes: [.builtInWideAngleCamera, .builtInTrueDepthCamera],
            mediaType: .video,
            position: .front
        )
        return discovery.devices.first
    }

    private func resolveSensorOrientation(for device: AVCaptureDevice) -> FrameOrientation {
        let coordinator = AVCaptureDevice.RotationCoordinator(device: device, previewLayer: nil)
        let angle = Int(coordinator.videoRotationAngleForHorizonLevelCapture.rounded()) % 360
        switch angle {
        case 0: return .up
        case 90: return .rotate90Clockwise
        case 180: return .rotate180
        case 270: return .rotate270Clockwise
        default: return .rotate90Clockwise
        }
    }

    private func configureAndStartLocked(device: AVCaptureDevice, orientation: FrameOrientation) throws(CameraFailure) {
        isStopping = false
        activeOrientation = orientation

        if !configured {
            session.beginConfiguration()
            session.sessionPreset = .inputPriority

            let input: AVCaptureDeviceInput
            do {
                input = try AVCaptureDeviceInput(device: device)
            } catch {
                session.commitConfiguration()
                throw mapError(error as NSError)
            }

            guard session.canAddInput(input) else {
                session.commitConfiguration()
                throw .unknown("Could not attach front camera input.")
            }
            session.addInput(input)
            videoInput = input

            let output = AVCaptureVideoDataOutput()
            output.videoSettings = [
                kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_32BGRA,
            ]
            output.alwaysDiscardsLateVideoFrames = true
            output.setSampleBufferDelegate(self, queue: captureQueue)

            guard session.canAddOutput(output) else {
                session.commitConfiguration()
                throw .unknown("Could not attach video data output.")
            }
            session.addOutput(output)
            videoOutput = output

            session.commitConfiguration()
            configured = true
        }

        configureFormatAndExposure(device: device)
        registerObservers()

        if !session.isRunning {
            session.startRunning()
        }
    }

    /// Selects a format sustaining >= 60 fps (preferring 120 fps) at the smallest resolution
    /// with at least 720px on the short side for a crisp preview, locks frame duration, and caps
    /// maximum exposure duration so fast drumstick strokes stay sharp in low light (Issue 6).
    private func configureFormatAndExposure(device: AVCaptureDevice) {
        let selection = selectBestFormat(for: device)
        do {
            try device.lockForConfiguration()
            defer { device.unlockForConfiguration() }

            if let selection {
                device.activeFormat = selection.format
                let frameDuration = CMTime(value: 1, timescale: Int32(selection.targetFps))
                device.activeVideoMinFrameDuration = frameDuration
                device.activeVideoMaxFrameDuration = frameDuration

                // Cap shutter time to prevent motion-blur smearing on fast strokes while allowing
                // auto-exposure to raise ISO in dim rooms: 1/200s at 120fps, 1/125s at 60fps.
                let desiredMaxExposure = CMTime(
                    value: 1,
                    timescale: selection.targetFps >= 120 ? 200 : 125
                )
                let minExp = selection.format.minExposureDuration
                let maxExp = selection.format.maxExposureDuration
                let clampedExp = CMTimeClampToRange(
                    desiredMaxExposure,
                    range: CMTimeRange(start: minExp, end: maxExp)
                )
                device.activeMaxExposureDuration = clampedExp

                if device.isExposureModeSupported(.continuousAutoExposure) {
                    device.exposureMode = .continuousAutoExposure
                }
                if device.isLowLightBoostSupported {
                    device.automaticallyEnablesLowLightBoostWhenAvailable = true
                }

                let dims = CMVideoFormatDescriptionGetDimensions(selection.format.formatDescription)
                let capMs = CMTimeGetSeconds(clampedExp) * 1000.0
                cameraLog.info(
                    "Camera format: \(dims.width)x\(dims.height) @ \(selection.targetFps)fps maxExposure=\(capMs, format: .fixed(precision: 2))ms orientation=\(self.activeOrientation.rawValue)"
                )
            }
        } catch {
            cameraLog.error("Failed to configure camera format/exposure: \(error.localizedDescription, privacy: .public)")
        }
    }

    private struct FormatSelection {
        let format: AVCaptureDevice.Format
        let targetFps: Int
    }

    private func selectBestFormat(for device: AVCaptureDevice) -> FormatSelection? {
        struct Candidate {
            let format: AVCaptureDevice.Format
            let width: Int32
            let height: Int32
            let maxFps: Double
            let isPreferredPixelFormat: Bool
            var shortSide: Int32 { min(width, height) }
            var area: Int64 { Int64(width) * Int64(height) }
        }

        let candidates: [Candidate] = device.formats.compactMap { format in
            guard let maxRange = format.videoSupportedFrameRateRanges.max(by: { $0.maxFrameRate < $1.maxFrameRate }) else {
                return nil
            }
            let desc = format.formatDescription
            let dims = CMVideoFormatDescriptionGetDimensions(desc)
            let subType = CMFormatDescriptionGetMediaSubType(desc)
            // Standard 8-bit 4:2:0 video formats avoid HDR/10-bit conversion overhead.
            let is8Bit420 = subType == kCVPixelFormatType_420YpCbCr8BiPlanarFullRange
                || subType == kCVPixelFormatType_420YpCbCr8BiPlanarVideoRange
            return Candidate(
                format: format,
                width: dims.width,
                height: dims.height,
                maxFps: maxRange.maxFrameRate,
                isPreferredPixelFormat: is8Bit420
            )
        }

        func pickSmallestSharp(minFps: Double) -> Candidate? {
            let matching = candidates.filter { $0.maxFps >= minFps - 0.1 }
            guard !matching.isEmpty else { return nil }
            let sharp = matching.filter { $0.shortSide >= 720 }
            let pool = sharp.isEmpty ? matching : sharp
            return pool.min { a, b in
                if a.isPreferredPixelFormat != b.isPreferredPixelFormat {
                    return a.isPreferredPixelFormat
                }
                return a.area < b.area
            }
        }

        if let c120 = pickSmallestSharp(minFps: 120) {
            return FormatSelection(format: c120.format, targetFps: 120)
        }
        if let c60 = pickSmallestSharp(minFps: 60) {
            return FormatSelection(format: c60.format, targetFps: 60)
        }
        if let best = candidates.max(by: { $0.maxFps < $1.maxFps }) {
            return FormatSelection(format: best.format, targetFps: max(24, Int(best.maxFps.rounded(.down))))
        }
        return nil
    }

    private func registerObservers() {
        removeObservers()
        let center = NotificationCenter.default

        observers.append(center.addObserver(
            forName: AVCaptureSession.wasInterruptedNotification,
            object: session,
            queue: nil
        ) { [weak self] notification in
            guard let self else { return }
            let reasonRaw = notification.userInfo?[AVCaptureSessionInterruptionReasonKey] as? Int
            self.captureQueue.async {
                guard !self.isStopping else { return }
                let reason = reasonRaw.flatMap(AVCaptureSession.InterruptionReason.init(rawValue:))
                let failure: CameraFailure = (reason == .videoDeviceInUseByAnotherClient) ? .inUse : .interrupted
                cameraLog.warning("Capture session interrupted (reason=\(reasonRaw ?? -1))")
                self.onStopped(failure)
            }
        })

        observers.append(center.addObserver(
            forName: AVCaptureSession.runtimeErrorNotification,
            object: session,
            queue: nil
        ) { [weak self] notification in
            guard let self else { return }
            let error = notification.userInfo?[AVCaptureSessionErrorKey] as? NSError
            self.captureQueue.async {
                guard !self.isStopping else { return }
                let failure = error.map { self.mapError($0) } ?? .unknown("Camera runtime error.")
                cameraLog.error("Capture session runtime error: \(error?.localizedDescription ?? "unknown", privacy: .public)")
                self.onStopped(failure)
            }
        })
    }

    private func removeObservers() {
        for observer in observers {
            NotificationCenter.default.removeObserver(observer)
        }
        observers.removeAll()
    }

    private func mapError(_ error: NSError) -> CameraFailure {
        if error.domain == AVFoundationErrorDomain {
            switch AVError.Code(rawValue: error.code) {
            case .applicationIsNotAuthorizedToUseDevice:
                return .permissionDenied
            case .deviceNotConnected:
                return .notFound
            case .deviceAlreadyUsedByAnotherSession, .sessionWasInterrupted:
                return .inUse
            case .mediaServicesWereReset:
                return .interrupted
            default:
                break
            }
        }
        return .unknown(error.localizedDescription)
    }
}

extension CameraCapture: AVCaptureVideoDataOutputSampleBufferDelegate {
    func captureOutput(
        _ output: AVCaptureOutput,
        didOutput sampleBuffer: CMSampleBuffer,
        from connection: AVCaptureConnection
    ) {
        guard !isStopping, let pixelBuffer = CMSampleBufferGetImageBuffer(sampleBuffer) else { return }
        let pts = CMSampleBufferGetPresentationTimeStamp(sampleBuffer)
        let seconds = CMTimeGetSeconds(pts)
        let timestampMs = (pts.isValid && seconds.isFinite) ? seconds * 1000.0 : EngineClock.now()

        onFrame(CapturedVideoFrame(
            pixelBuffer: pixelBuffer,
            presentationTime: pts,
            timestampMs: timestampMs,
            orientation: activeOrientation
        ))
    }
}
