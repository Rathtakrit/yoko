import Foundation

/// Settings saved on this device. Ported from src/app/storage.ts.
/// Parsing clamps every field and falls back to defaults field by field,
/// so a corrupt or older save never blocks launch.
public struct PersistedState: Codable, Equatable, Sendable {
    public static let storageKey = "yoko:v1:state"

    public var version: Int
    public var calibration: CalibrationConfig
    public var zones: ZoneLayout
    public var kick: KickConfig
    public var soundEnabled: Bool

    public init(
        calibration: CalibrationConfig = .empty,
        zones: ZoneLayout = .default,
        kick: KickConfig = .default,
        soundEnabled: Bool = true
    ) {
        self.version = 1
        self.calibration = calibration
        self.zones = zones
        self.kick = kick
        self.soundEnabled = soundEnabled
    }

    public static let defaults = PersistedState()

    public func encoded() -> Data {
        (try? JSONEncoder().encode(self)) ?? Data()
    }

    public static func parse(_ data: Data?) -> PersistedState {
        guard
            let data,
            let object = try? JSONSerialization.jsonObject(with: data),
            let root = object as? [String: Any]
        else { return .defaults }

        let rawCalibration = root["calibration"] as? [String: Any] ?? [:]
        let rawZones = root["zones"] as? [String: Any] ?? [:]
        let defaultZones = ZoneLayout.default

        return PersistedState(
            calibration: CalibrationConfig(
                stick: parseColorRange(rawCalibration["stick"]),
                foot: parseColorRange(rawCalibration["foot"])
            ),
            zones: ZoneLayout(
                hihat: parseZone(rawZones["hihat"], fallback: defaultZones.hihat),
                snare: parseZone(rawZones["snare"], fallback: defaultZones.snare),
                kick: parseZone(rawZones["kick"], fallback: defaultZones.kick)
            ),
            kick: parseKick(root["kick"]),
            soundEnabled: (root["soundEnabled"] as? Bool) ?? true
        )
    }
}

/// A finite JSON number. `NSNumber` booleans are rejected so `true` never reads as 1.
private func finiteNumber(_ raw: Any?) -> Double? {
    guard let number = raw as? NSNumber, CFGetTypeID(number) != CFBooleanGetTypeID() else {
        return nil
    }
    let value = number.doubleValue
    return value.isFinite ? value : nil
}

private func parseColorRange(_ raw: Any?) -> ColorRange? {
    guard
        let object = raw as? [String: Any],
        let hueCenter = finiteNumber(object["hueCenter"]),
        let hueTolerance = finiteNumber(object["hueTolerance"]),
        let minSaturation = finiteNumber(object["minSaturation"]),
        let minValue = finiteNumber(object["minValue"]),
        let sampleHex = object["sampleHex"] as? String
    else { return nil }

    let isHex = sampleHex.wholeMatch(of: /#[0-9a-fA-F]{6}/) != nil
    return ColorRange(
        hueCenter: (hueCenter.truncatingRemainder(dividingBy: 360) + 360)
            .truncatingRemainder(dividingBy: 360),
        hueTolerance: clamp(hueTolerance, 6, 45),
        minSaturation: clamp(minSaturation, 0.05, 0.95),
        minValue: clamp(minValue, 0.05, 0.95),
        sampleHex: isHex ? sampleHex : "#ffffff"
    )
}

private func parseZone(_ raw: Any?, fallback: HitZone) -> HitZone {
    guard
        let object = raw as? [String: Any],
        let x = finiteNumber(object["x"]),
        let y = finiteNumber(object["y"]),
        let width = finiteNumber(object["width"]),
        let height = finiteNumber(object["height"])
    else { return fallback }

    let w = clamp(width, 0.14, 1)
    let h = clamp(height, 0.1, 1)
    return HitZone(
        id: fallback.id,
        label: fallback.label,
        x: clamp(x, 0, 1 - w),
        y: clamp(y, 0, 1 - h),
        width: w,
        height: h
    )
}

private func parseKick(_ raw: Any?) -> KickConfig {
    guard let object = raw as? [String: Any] else { return .default }
    let mode = (object["mode"] as? String).flatMap(KickMode.init(rawValue:)) ?? KickConfig.default.mode
    let sensitivity = finiteNumber(object["sensitivity"])
        .map { Int(clamp($0, 1, 10).rounded()) } ?? KickConfig.default.sensitivity
    return KickConfig(mode: mode, sensitivity: sensitivity)
}
