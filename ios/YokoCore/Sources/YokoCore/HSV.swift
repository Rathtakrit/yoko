import Foundation

// Color math. Ported from src/core/hsv.ts.

@inline(__always)
func clamp<T: Comparable>(_ value: T, _ lower: T, _ upper: T) -> T {
    value < lower ? lower : value > upper ? upper : value
}

/// JavaScript `Math.round` semantics: rounds halves toward +infinity.
@inline(__always)
func jsRound(_ value: Double) -> Double {
    guard value.isFinite else { return value }
    let floored = value.rounded(.down)
    return (value - floored) >= 0.5 ? floored + 1 : floored
}

private func median(_ values: [Double]) -> Double {
    guard !values.isEmpty else { return 0 }
    let sorted = values.sorted()
    let mid = sorted.count / 2
    return sorted.count % 2 == 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) * 0.5
}

/// Converts 8-bit sRGB channels [0, 255] to HSV (h in [0, 360), s and v in [0, 1]).
public func rgbToHsv(_ r: UInt8, _ g: UInt8, _ b: UInt8) -> HSVColor {
    let maxC = r > g ? (r > b ? r : b) : (g > b ? g : b)
    let minC = r < g ? (r < b ? r : b) : (g < b ? g : b)
    let delta = Int(maxC) - Int(minC)
    let v = Double(maxC) / 255.0

    if delta == 0 || maxC == 0 {
        return HSVColor(h: 0, s: 0, v: v)
    }

    let s = Double(delta) / Double(maxC)
    var h: Double
    if maxC == r {
        h = 60.0 * (Double(Int(g) - Int(b)) / Double(delta))
    } else if maxC == g {
        h = 60.0 * (Double(Int(b) - Int(r)) / Double(delta) + 2.0)
    } else {
        h = 60.0 * (Double(Int(r) - Int(g)) / Double(delta) + 4.0)
    }

    if h < 0 {
        h += 360.0
    }

    return HSVColor(h: h, s: s, v: v)
}

/// Shortest circular distance between two hues in degrees [0, 180].
@inline(__always)
public func hueDistance(_ a: Double, _ b: Double) -> Double {
    let diff = abs(a - b).truncatingRemainder(dividingBy: 360)
    return diff > 180 ? 360 - diff : diff
}

/// Fast RGB pixel check against an HSV ColorRange, avoiding full division when V/S fail.
@inline(__always)
public func matchesColorRange(_ r: UInt8, _ g: UInt8, _ b: UInt8, _ range: ColorRange) -> Bool {
    let maxC = r > g ? (r > b ? r : b) : (g > b ? g : b)
    let minC = r < g ? (r < b ? r : b) : (g < b ? g : b)
    let v = Double(maxC) / 255.0

    if v < range.minValue {
        return false
    }

    let delta = Int(maxC) - Int(minC)
    if maxC == 0 || delta == 0 {
        return range.minSaturation <= 0
    }

    if Double(delta) / Double(maxC) < range.minSaturation {
        return false
    }

    var h: Double
    if maxC == r {
        h = 60.0 * (Double(Int(g) - Int(b)) / Double(delta))
    } else if maxC == g {
        h = 60.0 * (Double(Int(b) - Int(r)) / Double(delta) + 2.0)
    } else {
        h = 60.0 * (Double(Int(r) - Int(g)) / Double(delta) + 4.0)
    }
    if h < 0 {
        h += 360.0
    }

    return hueDistance(h, range.hueCenter) <= range.hueTolerance
}

public func rgbToHex(_ r: Double, _ g: Double, _ b: Double) -> String {
    func toHex(_ value: Double) -> String {
        let rounded = jsRound(value)
        let clamped = rounded.isFinite ? clamp(Int(rounded), 0, 255) : 0
        let hex = String(clamped, radix: 16)
        return hex.count == 1 ? "0" + hex : hex
    }
    return "#\(toHex(r))\(toHex(g))\(toHex(b))"
}

/// Samples a square patch around normalized coordinates (nx, ny) to construct a ColorRange.
public func sampleColorRangeFromPatch(
    rgba: UnsafeBufferPointer<UInt8>,
    width: Int,
    height: Int,
    nx: Double,
    ny: Double,
    radiusPx: Int = 3,
    hueTolerance: Double = 18
) -> ColorRange {
    guard width > 0, height > 0, rgba.count >= width * height * 4, let base = rgba.baseAddress else {
        return ColorRange(
            hueCenter: 0,
            hueTolerance: clamp(hueTolerance, 6, 45),
            minSaturation: 0.18,
            minValue: 0.16,
            sampleHex: "#000000"
        )
    }

    let cx = clamp(Int(jsRound(nx * Double(width - 1))), 0, width - 1)
    let cy = clamp(Int(jsRound(ny * Double(height - 1))), 0, height - 1)

    let yStart = max(0, cy - radiusPx)
    let yEnd = min(height - 1, cy + radiusPx)
    let xStart = max(0, cx - radiusPx)
    let xEnd = min(width - 1, cx + radiusPx)

    let capacity = max(0, (yEnd - yStart + 1) * (xEnd - xStart + 1))
    var rs: [Double] = []
    var gs: [Double] = []
    var bs: [Double] = []
    var ss: [Double] = []
    var vs: [Double] = []
    rs.reserveCapacity(capacity)
    gs.reserveCapacity(capacity)
    bs.reserveCapacity(capacity)
    ss.reserveCapacity(capacity)
    vs.reserveCapacity(capacity)

    var sumCos = 0.0
    var sumSin = 0.0

    for y in yStart...yEnd {
        let rowOffset = y * width
        for x in xStart...xEnd {
            let idx = (rowOffset + x) * 4
            let r = base[idx]
            let g = base[idx + 1]
            let b = base[idx + 2]
            let hsv = rgbToHsv(r, g, b)

            rs.append(Double(r))
            gs.append(Double(g))
            bs.append(Double(b))
            ss.append(hsv.s)
            vs.append(hsv.v)

            let weight = max(0.05, hsv.s * hsv.v)
            let rad = hsv.h * .pi / 180.0
            sumCos += cos(rad) * weight
            sumSin += sin(rad) * weight
        }
    }

    var meanHue = atan2(sumSin, sumCos) * 180.0 / .pi
    if meanHue < 0 {
        meanHue += 360.0
    }

    let medS = median(ss)
    let medV = median(vs)

    return ColorRange(
        hueCenter: jsRound(meanHue * 10.0) / 10.0,
        hueTolerance: clamp(hueTolerance, 6, 45),
        minSaturation: clamp(medS * 0.45, 0.18, 0.65),
        minValue: clamp(medV * 0.35, 0.16, 0.55),
        sampleHex: rgbToHex(median(rs), median(gs), median(bs))
    )
}

public func sampleColorRangeFromPatch(
    rgba: [UInt8],
    width: Int,
    height: Int,
    nx: Double,
    ny: Double,
    radiusPx: Int = 3,
    hueTolerance: Double = 18
) -> ColorRange {
    rgba.withUnsafeBufferPointer { buf in
        sampleColorRangeFromPatch(
            rgba: buf,
            width: width,
            height: height,
            nx: nx,
            ny: ny,
            radiusPx: radiusPx,
            hueTolerance: hueTolerance
        )
    }
}

public func withHueTolerance(_ range: ColorRange, _ hueTolerance: Double) -> ColorRange {
    var next = range
    next.hueTolerance = clamp(jsRound(hueTolerance), 6, 45)
    return next
}
