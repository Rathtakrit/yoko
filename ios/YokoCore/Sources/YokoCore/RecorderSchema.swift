import Foundation

// Dataset recording schema. Ported from src/core/recorderSchema.ts.

public typealias RecordingCropRect = CoverCropRect

public struct RecordingDimensions: Codable, Equatable, Sendable {
    public var width: Int
    public var height: Int

    public init(width: Int, height: Int) {
        self.width = width
        self.height = height
    }
}

public struct RecordedStickPoint: Codable, Equatable, Sendable {
    public var id: ColorTrackerID
    public var visible: Bool
    public var x: Double
    public var y: Double
    public var vx: Double
    public var vy: Double
    public var area: Int

    public init(
        id: ColorTrackerID,
        visible: Bool,
        x: Double,
        y: Double,
        vx: Double,
        vy: Double,
        area: Int
    ) {
        self.id = id
        self.visible = visible
        self.x = x
        self.y = y
        self.vx = vx
        self.vy = vy
        self.area = area
    }
}

public struct RecordedFootPoint: Codable, Equatable, Sendable {
    public var visible: Bool
    public var x: Double
    public var y: Double
    public var vx: Double
    public var vy: Double
    public var area: Int

    public init(visible: Bool, x: Double, y: Double, vx: Double, vy: Double, area: Int) {
        self.visible = visible
        self.x = x
        self.y = y
        self.vx = vx
        self.vy = vy
        self.area = area
    }
}

public struct RecordedFrame: Codable, Equatable, Sendable {
    public var index: Int
    public var tMs: Double
    public var processMs: Double
    public var sticks: [RecordedStickPoint]
    public var foot: RecordedFootPoint

    public init(
        index: Int,
        tMs: Double,
        processMs: Double,
        sticks: [RecordedStickPoint],
        foot: RecordedFootPoint
    ) {
        self.index = index
        self.tMs = tMs
        self.processMs = processMs
        self.sticks = sticks
        self.foot = foot
    }
}

public struct RecordedHit: Codable, Equatable, Sendable {
    public var id: Int
    public var tMs: Double
    public var zone: ZoneID
    public var tracker: TrackerID
    public var x: Double
    public var y: Double
    public var vy: Double

    public init(
        id: Int,
        tMs: Double,
        zone: ZoneID,
        tracker: TrackerID,
        x: Double,
        y: Double,
        vy: Double
    ) {
        self.id = id
        self.tMs = tMs
        self.zone = zone
        self.tracker = tracker
        self.x = x
        self.y = y
        self.vy = vy
    }
}

public struct RecordingMetadata: Codable, Equatable, Sendable {
    public var version: Int
    public var buildVersion: String
    public var createdAtIso: String
    public var videoFilename: String
    public var mimeType: String
    public var mirrored: Bool
    public var scanResolution: RecordingDimensions
    public var videoResolution: RecordingDimensions
    public var stageSize: RecordingDimensions
    public var crop: RecordingCropRect
    public var durationMs: Double
    public var frameCount: Int
    public var hitCount: Int
    public var avgFps: Double

    public init(
        version: Int = 1,
        buildVersion: String,
        createdAtIso: String,
        videoFilename: String,
        mimeType: String,
        mirrored: Bool = true,
        scanResolution: RecordingDimensions,
        videoResolution: RecordingDimensions,
        stageSize: RecordingDimensions,
        crop: RecordingCropRect,
        durationMs: Double,
        frameCount: Int,
        hitCount: Int,
        avgFps: Double
    ) {
        self.version = version
        self.buildVersion = buildVersion
        self.createdAtIso = createdAtIso
        self.videoFilename = videoFilename
        self.mimeType = mimeType
        self.mirrored = mirrored
        self.scanResolution = scanResolution
        self.videoResolution = videoResolution
        self.stageSize = stageSize
        self.crop = crop
        self.durationMs = durationMs
        self.frameCount = frameCount
        self.hitCount = hitCount
        self.avgFps = avgFps
    }
}

public struct RecordingExport: Codable, Equatable, Sendable {
    public var metadata: RecordingMetadata
    public var calibration: CalibrationConfig
    public var kick: KickConfig
    public var zones: ZoneLayout
    public var frames: [RecordedFrame]
    public var hits: [RecordedHit]

    public init(
        metadata: RecordingMetadata,
        calibration: CalibrationConfig,
        kick: KickConfig,
        zones: ZoneLayout,
        frames: [RecordedFrame],
        hits: [RecordedHit]
    ) {
        self.metadata = metadata
        self.calibration = calibration
        self.kick = kick
        self.zones = zones
        self.frames = frames
        self.hits = hits
    }
}

public struct RecordingMetadataInit: Equatable, Sendable {
    public var buildVersion: String?
    public var createdAtIso: String
    public var scanResolution: RecordingDimensions
    public var videoResolution: RecordingDimensions
    public var stageSize: RecordingDimensions
    public var crop: RecordingCropRect

    public init(
        buildVersion: String? = nil,
        createdAtIso: String,
        scanResolution: RecordingDimensions,
        videoResolution: RecordingDimensions,
        stageSize: RecordingDimensions,
        crop: RecordingCropRect
    ) {
        self.buildVersion = buildVersion
        self.createdAtIso = createdAtIso
        self.scanResolution = scanResolution
        self.videoResolution = videoResolution
        self.stageSize = stageSize
        self.crop = crop
    }
}

public enum RecordingSessionError: Error, Equatable, Sendable {
    case finishBeforeStart
}

public func buildRecordingFilename(
    prefix: String,
    date: Date,
    ext: String,
    calendar: Calendar = .current
) -> String {
    let comps = calendar.dateComponents([.year, .month, .day, .hour, .minute, .second], from: date)
    let y = comps.year ?? 0
    let m = comps.month ?? 0
    let d = comps.day ?? 0
    let hh = comps.hour ?? 0
    let mm = comps.minute ?? 0
    let ss = comps.second ?? 0

    @inline(__always)
    func pad2(_ n: Int) -> String {
        n < 10 ? "0\(n)" : "\(n)"
    }

    return "\(prefix)-\(y)\(pad2(m))\(pad2(d))-\(pad2(hh))\(pad2(mm))\(pad2(ss)).\(ext)"
}

@inline(__always)
private func round4(_ n: Double) -> Double {
    jsRound(n * 10000.0) / 10000.0
}

@inline(__always)
private func round2(_ n: Double) -> Double {
    jsRound(n * 100.0) / 100.0
}

public final class RecordingSessionBuilder {
    private var startNowMs = 0.0
    private var metaInit: RecordingMetadataInit?
    private var calibration: CalibrationConfig = .empty
    private var kick: KickConfig = .default
    private var zones: ZoneLayout?
    private var frames: [RecordedFrame] = []
    private var hits: [RecordedHit] = []

    public init() {}

    public func start(
        startNowMs: Double,
        metaInit: RecordingMetadataInit,
        calibration: CalibrationConfig,
        zones: ZoneLayout,
        kick: KickConfig = .default
    ) {
        self.startNowMs = startNowMs
        self.metaInit = metaInit
        self.calibration = calibration
        self.kick = kick
        self.zones = zones
        self.frames = []
        self.hits = []
    }

    public func setStartAnchor(_ startNowMs: Double) {
        self.startNowMs = startNowMs
    }

    public func addFrame(nowMs: Double, processMs: Double, markers: MarkerSet) {
        guard metaInit != nil else { return }
        let tMs = max(0.0, round2(nowMs - startNowMs))
        let s0 = markers.stick0
        let s1 = markers.stick1
        let foot = markers.foot

        frames.append(RecordedFrame(
            index: frames.count,
            tMs: tMs,
            processMs: round2(processMs),
            sticks: [
                RecordedStickPoint(
                    id: .stick0,
                    visible: s0.visible,
                    x: round4(s0.x),
                    y: round4(s0.y),
                    vx: round4(s0.vx),
                    vy: round4(s0.vy),
                    area: s0.area
                ),
                RecordedStickPoint(
                    id: .stick1,
                    visible: s1.visible,
                    x: round4(s1.x),
                    y: round4(s1.y),
                    vx: round4(s1.vx),
                    vy: round4(s1.vy),
                    area: s1.area
                ),
            ],
            foot: RecordedFootPoint(
                visible: foot.visible,
                x: round4(foot.x),
                y: round4(foot.y),
                vx: round4(foot.vx),
                vy: round4(foot.vy),
                area: foot.area
            )
        ))
    }

    public func addHit(_ hit: HitEvent) {
        guard metaInit != nil else { return }
        hits.append(RecordedHit(
            id: hit.id,
            tMs: max(0.0, round2(hit.timestampMs - startNowMs)),
            zone: hit.zone,
            tracker: hit.tracker,
            x: round4(hit.x),
            y: round4(hit.y),
            vy: round4(hit.vy)
        ))
    }

    public var frameCount: Int { frames.count }
    public var hitCount: Int { hits.count }

    public func finish(
        endNowMs: Double,
        mimeType: String,
        videoFilename: String
    ) throws -> RecordingExport {
        guard let metaInit, let zones else {
            throw RecordingSessionError.finishBeforeStart
        }

        let durationMs = max(0.0, round2(endNowMs - startNowMs))
        let avgFps = durationMs > 0 ? round2((Double(frames.count) * 1000.0) / durationMs) : 0.0

        return RecordingExport(
            metadata: RecordingMetadata(
                version: 1,
                buildVersion: metaInit.buildVersion ?? "dev",
                createdAtIso: metaInit.createdAtIso,
                videoFilename: videoFilename,
                mimeType: mimeType,
                mirrored: true,
                scanResolution: metaInit.scanResolution,
                videoResolution: metaInit.videoResolution,
                stageSize: metaInit.stageSize,
                crop: metaInit.crop,
                durationMs: durationMs,
                frameCount: frames.count,
                hitCount: hits.count,
                avgFps: avgFps
            ),
            calibration: calibration,
            kick: kick,
            zones: zones,
            frames: frames,
            hits: hits
        )
    }
}
