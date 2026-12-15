// Color math. Ported from src/core/hsv.ts.

func clamp<T: Comparable>(_ value: T, _ lower: T, _ upper: T) -> T {
    value < lower ? lower : value > upper ? upper : value
}

/// Shortest circular distance between two hues in degrees [0, 180].
public func hueDistance(_ a: Double, _ b: Double) -> Double {
    let diff = abs(a - b).truncatingRemainder(dividingBy: 360)
    return diff > 180 ? 360 - diff : diff
}

public func withHueTolerance(_ range: ColorRange, _ hueTolerance: Double) -> ColorRange {
    var next = range
    next.hueTolerance = clamp(hueTolerance.rounded(), 6, 45)
    return next
}
