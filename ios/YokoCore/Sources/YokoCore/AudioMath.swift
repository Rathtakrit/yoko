// Audio velocity mapping. Ported from src/app/audio.ts.

public func velocityToGain(_ intensity: Double) -> Double {
    guard intensity.isFinite else { return 0.85 }
    return clamp(0.55 + clamp(intensity, 0, 1) * 0.45, 0.55, 1.0)
}
