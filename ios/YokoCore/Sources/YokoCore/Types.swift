// Shared vocabulary for tracking, hit detection, persistence, and recording.
// Ported from src/core/types.ts. YokoCore stays free of UIKit, AVFoundation, and app state.
//
// Coordinates are normalized [0, 1] stage coordinates in mirrored portrait space
// (x: 0 left, x: 1 right, y: 0 top, y: 1 bottom). Timestamps are milliseconds.

public enum ZoneID: String, Codable, CaseIterable, Sendable {
    case hihat, snare, kick
}

public enum ColorRole: String, Codable, CaseIterable, Sendable {
    case stick, foot
}

public enum ColorTrackerID: String, Codable, CaseIterable, Sendable {
    case stick0 = "stick-0"
    case stick1 = "stick-1"
    case foot

    public var role: ColorRole { self == .foot ? .foot : .stick }
}

public enum TrackerID: String, Codable, Sendable {
    case stick0 = "stick-0"
    case stick1 = "stick-1"
    case foot
    case kickMotion = "kick-motion"

    public init(_ id: ColorTrackerID) {
        switch id {
        case .stick0: self = .stick0
        case .stick1: self = .stick1
        case .foot: self = .foot
        }
    }
}

public enum KickMode: String, Codable, CaseIterable, Sendable {
    case stomp, shake, color
}

public struct KickConfig: Codable, Equatable, Sendable {
    public var mode: KickMode
    /// Integer 1 to 10.
    public var sensitivity: Int

    public init(mode: KickMode = .stomp, sensitivity: Int = 5) {
        self.mode = mode
        self.sensitivity = sensitivity
    }

    public static let `default` = KickConfig(mode: .stomp, sensitivity: 5)
}

public struct HSVColor: Equatable, Sendable {
    /// Hue in degrees [0, 360).
    public var h: Double
    /// Saturation in [0, 1].
    public var s: Double
    /// Value (brightness) in [0, 1].
    public var v: Double

    public init(h: Double, s: Double, v: Double) {
        self.h = h
        self.s = s
        self.v = v
    }
}

public struct ColorRange: Codable, Equatable, Sendable {
    public var hueCenter: Double
    public var hueTolerance: Double
    public var minSaturation: Double
    public var minValue: Double
    public var sampleHex: String

    public init(
        hueCenter: Double,
        hueTolerance: Double,
        minSaturation: Double,
        minValue: Double,
        sampleHex: String
    ) {
        self.hueCenter = hueCenter
        self.hueTolerance = hueTolerance
        self.minSaturation = minSaturation
        self.minValue = minValue
        self.sampleHex = sampleHex
    }
}

public struct CalibrationConfig: Codable, Equatable, Sendable {
    public var stick: ColorRange?
    public var foot: ColorRange?

    public init(stick: ColorRange? = nil, foot: ColorRange? = nil) {
        self.stick = stick
        self.foot = foot
    }

    public static let empty = CalibrationConfig()

    public subscript(role: ColorRole) -> ColorRange? {
        get { role == .stick ? stick : foot }
        set {
            switch role {
            case .stick: stick = newValue
            case .foot: foot = newValue
            }
        }
    }

    private enum CodingKeys: String, CodingKey { case stick, foot }

    // Encode missing colors as `null`, matching the web app's JSON.
    public func encode(to encoder: any Encoder) throws {
        var container = encoder.container(keyedBy: CodingKeys.self)
        try container.encode(stick, forKey: .stick)
        try container.encode(foot, forKey: .foot)
    }
}

public struct HitZone: Codable, Equatable, Sendable {
    public var id: ZoneID
    public var label: String
    /// Normalized left edge [0, 1].
    public var x: Double
    /// Normalized top edge [0, 1].
    public var y: Double
    /// Normalized width (0, 1].
    public var width: Double
    /// Normalized height (0, 1].
    public var height: Double

    public init(id: ZoneID, label: String, x: Double, y: Double, width: Double, height: Double) {
        self.id = id
        self.label = label
        self.x = x
        self.y = y
        self.width = width
        self.height = height
    }
}

/// One zone per drum. The TypeScript `Record<ZoneId, HitZone>`.
public struct ZoneLayout: Codable, Equatable, Sendable {
    public var hihat: HitZone
    public var snare: HitZone
    public var kick: HitZone

    public init(hihat: HitZone, snare: HitZone, kick: HitZone) {
        self.hihat = hihat
        self.snare = snare
        self.kick = kick
    }

    public subscript(id: ZoneID) -> HitZone {
        get {
            switch id {
            case .hihat: hihat
            case .snare: snare
            case .kick: kick
            }
        }
        set {
            switch id {
            case .hihat: hihat = newValue
            case .snare: snare = newValue
            case .kick: kick = newValue
            }
        }
    }

    /// Seated starting positions.
    public static let `default` = ZoneLayout(
        hihat: HitZone(id: .hihat, label: "HI-HAT", x: 0.08, y: 0.4, width: 0.3, height: 0.2),
        snare: HitZone(id: .snare, label: "SNARE", x: 0.4, y: 0.48, width: 0.32, height: 0.18),
        kick: HitZone(id: .kick, label: "KICK", x: 0.56, y: 0.7, width: 0.22, height: 0.18)
    )
}

public struct DetectedBlob: Equatable, Sendable {
    /// Normalized centroid X [0, 1].
    public var x: Double
    /// Normalized centroid Y [0, 1].
    public var y: Double
    /// Pixel count in the scan buffer.
    public var area: Int
    /// Normalized bounding box [0, 1].
    public var minX: Double
    public var minY: Double
    public var maxX: Double
    public var maxY: Double

    public init(
        x: Double,
        y: Double,
        area: Int,
        minX: Double,
        minY: Double,
        maxX: Double,
        maxY: Double
    ) {
        self.x = x
        self.y = y
        self.area = area
        self.minX = minX
        self.minY = minY
        self.maxX = maxX
        self.maxY = maxY
    }
}

public struct BlobDetectionResult: Equatable, Sendable {
    public var sticks: [DetectedBlob]
    public var foot: DetectedBlob?
    public var durationMs: Double

    public init(sticks: [DetectedBlob], foot: DetectedBlob?, durationMs: Double) {
        self.sticks = sticks
        self.foot = foot
        self.durationMs = durationMs
    }
}

public struct TrackedMarker: Equatable, Sendable {
    public var id: ColorTrackerID
    public var role: ColorRole
    public var visible: Bool
    public var x: Double
    public var y: Double
    public var prevX: Double?
    public var prevY: Double?
    /// Horizontal velocity in normalized screen-widths per second.
    public var vx: Double
    /// Vertical velocity in normalized screen-heights per second (+ = downward).
    public var vy: Double
    public var area: Int
    public var lastSeenMs: Double?

    public init(
        id: ColorTrackerID,
        role: ColorRole,
        visible: Bool,
        x: Double,
        y: Double,
        prevX: Double?,
        prevY: Double?,
        vx: Double,
        vy: Double,
        area: Int,
        lastSeenMs: Double?
    ) {
        self.id = id
        self.role = role
        self.visible = visible
        self.x = x
        self.y = y
        self.prevX = prevX
        self.prevY = prevY
        self.vx = vx
        self.vy = vy
        self.area = area
        self.lastSeenMs = lastSeenMs
    }

    /// A marker that has never been seen.
    public static func empty(_ id: ColorTrackerID) -> TrackedMarker {
        TrackedMarker(
            id: id,
            role: id.role,
            visible: false,
            x: 0,
            y: 0,
            prevX: nil,
            prevY: nil,
            vx: 0,
            vy: 0,
            area: 0,
            lastSeenMs: nil
        )
    }
}

/// One marker per color tracker. The TypeScript `Record<ColorTrackerId, TrackedMarker>`.
public struct MarkerSet: Equatable, Sendable {
    public var stick0: TrackedMarker
    public var stick1: TrackedMarker
    public var foot: TrackedMarker

    public init(stick0: TrackedMarker, stick1: TrackedMarker, foot: TrackedMarker) {
        self.stick0 = stick0
        self.stick1 = stick1
        self.foot = foot
    }

    public subscript(id: ColorTrackerID) -> TrackedMarker {
        get {
            switch id {
            case .stick0: stick0
            case .stick1: stick1
            case .foot: foot
            }
        }
        set {
            switch id {
            case .stick0: stick0 = newValue
            case .stick1: stick1 = newValue
            case .foot: foot = newValue
            }
        }
    }

    /// The TypeScript `createInitialMarkers()`.
    public static let initial = MarkerSet(
        stick0: .empty(.stick0),
        stick1: .empty(.stick1),
        foot: .empty(.foot)
    )

    public var visibleStickCount: Int {
        (stick0.visible ? 1 : 0) + (stick1.visible ? 1 : 0)
    }
}

public struct HitEvent: Equatable, Sendable {
    public var id: Int
    public var zone: ZoneID
    public var tracker: TrackerID
    public var timestampMs: Double
    public var x: Double
    public var y: Double
    public var vy: Double

    public init(
        id: Int,
        zone: ZoneID,
        tracker: TrackerID,
        timestampMs: Double,
        x: Double,
        y: Double,
        vy: Double
    ) {
        self.id = id
        self.zone = zone
        self.tracker = tracker
        self.timestampMs = timestampMs
        self.x = x
        self.y = y
        self.vy = vy
    }
}

public struct DetectorConfig: Equatable, Sendable {
    public var stickVelocityThreshold: Double = 0.8
    public var kickVelocityThreshold: Double = 0.45
    public var stickCooldownMs: Double = 100
    public var kickCooldownMs: Double = 120
    public var stickRearmUpwardVy: Double = 0.25
    public var kickRearmUpwardVy: Double = 0.15
    public var maxTrackGapMs: Double = 120

    public init() {}

    public static let `default` = DetectorConfig()
}
