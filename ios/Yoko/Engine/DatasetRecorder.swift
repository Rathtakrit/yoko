@preconcurrency import AVFoundation
import CoreGraphics
import CoreMedia
import CoreVideo
import Foundation
import os
import YokoCore

private let recordLog = Logger(subsystem: "com.rathtakrit.yoko", category: "recording")

enum DatasetRecorderError: Error, LocalizedError {
    case alreadyRecording
    case writerCreationFailed(String)

    var errorDescription: String? {
        switch self {
        case .alreadyRecording:
            "A recording is already in progress."
        case .writerCreationFailed(let detail):
            "Could not start MP4 writer: \(detail)"
        }
    }
}

/// Records raw camera frames to an H.264 MP4 (no audio) via `AVAssetWriter` alongside
/// synchronized tracking/hit JSON built by `RecordingSessionBuilder`.
///
/// All frame/hit appends happen on the engine's serial `processingQueue`.
final class DatasetRecorder: @unchecked Sendable {
    private struct ActiveSession {
        let startedAtDate: Date
        let videoURL: URL
        let dataURL: URL
        let videoFilename: String
        let calibration: CalibrationConfig
        let zones: ZoneLayout
        let kick: KickConfig
        let stageSize: CGSize
        let buildVersion: String
        let createdAtIso: String
        let builder: RecordingSessionBuilder

        var writer: AVAssetWriter?
        var input: AVAssetWriterInput?
        var adaptor: AVAssetWriterInputPixelBufferAdaptor?
        var hasStartedWriter = false
        var lastTimestampMs: Double = 0
        var appendedVideoFrames = 0
    }

    private var active: ActiveSession?

    var isRecording: Bool { active != nil }

    static func buildVersionString() -> String {
        let shortVersion = Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "0.0.0"
        let buildNumber = Bundle.main.object(forInfoDictionaryKey: "CFBundleVersion") as? String ?? "0"
        return "v\(shortVersion) (\(buildNumber))"
    }

    /// Prepares output paths in the temporary directory. Must be called on the pipeline queue.
    func startLocked(
        settings: EngineSettings,
        stageSize: CGSize
    ) throws {
        guard active == nil else {
            throw DatasetRecorderError.alreadyRecording
        }

        let directory = FileManager.default.temporaryDirectory
            .appendingPathComponent("yoko-recordings", isDirectory: true)
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)

        let now = Date()
        let videoFilename = buildRecordingFilename(prefix: "yoko", date: now, ext: "mp4")
        let jsonFilename = buildRecordingFilename(prefix: "yoko", date: now, ext: "json")
        let videoURL = directory.appendingPathComponent(videoFilename)
        let dataURL = directory.appendingPathComponent(jsonFilename)

        try? FileManager.default.removeItem(at: videoURL)
        try? FileManager.default.removeItem(at: dataURL)

        let isoFormatter = ISO8601DateFormatter()
        isoFormatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]

        active = ActiveSession(
            startedAtDate: now,
            videoURL: videoURL,
            dataURL: dataURL,
            videoFilename: videoFilename,
            calibration: settings.calibration,
            zones: settings.zones,
            kick: settings.kick,
            stageSize: stageSize,
            buildVersion: Self.buildVersionString(),
            createdAtIso: isoFormatter.string(from: now),
            builder: RecordingSessionBuilder()
        )
        recordLog.info("Recording armed: video=\(videoURL.path, privacy: .public)")
    }

    /// Records one camera frame, its tracking snapshot, and any hits produced on that frame.
    /// Must be called on the pipeline queue.
    func appendFrameLocked(
        frame: CapturedVideoFrame,
        crop: CoverCropRect,
        stageSize: CGSize,
        processMs: Double,
        markers: MarkerSet,
        hits: [HitEvent]
    ) {
        guard var session = active else { return }

        if !session.hasStartedWriter {
            guard setupWriter(session: &session, firstFrame: frame, crop: crop, stageSize: stageSize) else {
                active = nil
                return
            }
        }

        if let input = session.input,
           let adaptor = session.adaptor,
           session.writer?.status == .writing,
           input.isReadyForMoreMediaData {
            if adaptor.append(frame.pixelBuffer, withPresentationTime: frame.presentationTime) {
                session.appendedVideoFrames += 1
            } else if let error = session.writer?.error {
                recordLog.error("AVAssetWriter append failed: \(error.localizedDescription, privacy: .public)")
            }
        }

        session.builder.addFrame(nowMs: frame.timestampMs, processMs: processMs, markers: markers)
        for hit in hits {
            session.builder.addHit(hit)
        }
        session.lastTimestampMs = frame.timestampMs
        active = session
    }

    /// Detaches the active session and finishes writing the MP4 and JSON files asynchronously.
    func stop(on queue: DispatchQueue) async -> RecordingResult? {
        let taken: ActiveSession? = await withCheckedContinuation { continuation in
            queue.async { [self] in
                let current = active
                active = nil
                continuation.resume(returning: current)
            }
        }

        guard let session = taken else { return nil }
        guard session.hasStartedWriter, let writer = session.writer, let input = session.input else {
            try? FileManager.default.removeItem(at: session.videoURL)
            recordLog.warning("Recording stopped before any frames were written")
            return nil
        }

        input.markAsFinished()
        await writer.finishWriting()

        if writer.status != .completed {
            let detail = writer.error?.localizedDescription ?? "status=\(writer.status.rawValue)"
            recordLog.error("AVAssetWriter did not complete cleanly: \(detail, privacy: .public)")
            return nil
        }

        do {
            let endMs = max(session.lastTimestampMs, EngineClock.now())
            let exported = try session.builder.finish(
                endNowMs: endMs,
                mimeType: "video/mp4",
                videoFilename: session.videoFilename
            )

            let encoder = JSONEncoder()
            encoder.outputFormatting = [.prettyPrinted]
            let jsonData = try encoder.encode(exported)
            try jsonData.write(to: session.dataURL, options: .atomic)

            let result = RecordingResult(
                videoURL: session.videoURL,
                dataURL: session.dataURL,
                durationMs: exported.metadata.durationMs,
                frameCount: exported.metadata.frameCount,
                hitCount: exported.metadata.hitCount
            )
            recordLog.info(
                "Recording saved: video=\(result.videoURL.path, privacy: .public) json=\(result.dataURL.path, privacy: .public) durationMs=\(result.durationMs, format: .fixed(precision: 1)) frames=\(result.frameCount) encodedFrames=\(session.appendedVideoFrames) hits=\(result.hitCount)"
            )
            return result
        } catch {
            recordLog.error("Failed to export recording JSON: \(error.localizedDescription, privacy: .public)")
            return nil
        }
    }

    // MARK: - Private

    private func setupWriter(
        session: inout ActiveSession,
        firstFrame: CapturedVideoFrame,
        crop: CoverCropRect,
        stageSize: CGSize
    ) -> Bool {
        let rawWidth = CVPixelBufferGetWidth(firstFrame.pixelBuffer)
        let rawHeight = CVPixelBufferGetHeight(firstFrame.pixelBuffer)
        let (uprightW, uprightH) = firstFrame.orientation.uprightDimensions(
            sourceWidth: rawWidth,
            sourceHeight: rawHeight
        )

        do {
            let writer = try AVAssetWriter(outputURL: session.videoURL, fileType: .mp4)
            let videoSettings: [String: Any] = [
                AVVideoCodecKey: AVVideoCodecType.h264,
                AVVideoWidthKey: rawWidth,
                AVVideoHeightKey: rawHeight,
                AVVideoCompressionPropertiesKey: [
                    AVVideoAverageBitRateKey: 4_500_000,
                    AVVideoExpectedSourceFrameRateKey: 60,
                    AVVideoProfileLevelKey: AVVideoProfileLevelH264HighAutoLevel,
                ],
            ]

            let input = AVAssetWriterInput(mediaType: .video, outputSettings: videoSettings)
            input.expectsMediaDataInRealTime = true
            input.transform = Self.videoTransform(for: firstFrame.orientation)

            let adaptorAttrs: [String: Any] = [
                kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_32BGRA,
                kCVPixelBufferWidthKey as String: rawWidth,
                kCVPixelBufferHeightKey as String: rawHeight,
            ]
            let adaptor = AVAssetWriterInputPixelBufferAdaptor(
                assetWriterInput: input,
                sourcePixelBufferAttributes: adaptorAttrs
            )

            guard writer.canAdd(input) else {
                recordLog.error("AVAssetWriter cannot add video input")
                return false
            }
            writer.add(input)

            guard writer.startWriting() else {
                recordLog.error("AVAssetWriter startWriting failed: \(writer.error?.localizedDescription ?? "unknown", privacy: .public)")
                return false
            }
            writer.startSession(atSourceTime: firstFrame.presentationTime)

            let resolvedStage = (stageSize.width > 0 && stageSize.height > 0) ? stageSize : session.stageSize
            let metaInit = RecordingMetadataInit(
                buildVersion: session.buildVersion,
                createdAtIso: session.createdAtIso,
                scanResolution: RecordingDimensions(width: ScanConstants.width, height: ScanConstants.height),
                videoResolution: RecordingDimensions(width: uprightW, height: uprightH),
                stageSize: RecordingDimensions(
                    width: Int(resolvedStage.width.rounded()),
                    height: Int(resolvedStage.height.rounded())
                ),
                crop: crop
            )
            session.builder.start(
                startNowMs: firstFrame.timestampMs,
                metaInit: metaInit,
                calibration: session.calibration,
                zones: session.zones,
                kick: session.kick
            )

            session.writer = writer
            session.input = input
            session.adaptor = adaptor
            session.hasStartedWriter = true
            session.lastTimestampMs = firstFrame.timestampMs
            return true
        } catch {
            recordLog.error("AVAssetWriter init failed: \(error.localizedDescription, privacy: .public)")
            return false
        }
    }

    private static func videoTransform(for orientation: FrameOrientation) -> CGAffineTransform {
        switch orientation {
        case .up:
            .identity
        case .rotate90Clockwise:
            CGAffineTransform(rotationAngle: .pi / 2)
        case .rotate180:
            CGAffineTransform(rotationAngle: .pi)
        case .rotate270Clockwise:
            CGAffineTransform(rotationAngle: -.pi / 2)
        }
    }
}
