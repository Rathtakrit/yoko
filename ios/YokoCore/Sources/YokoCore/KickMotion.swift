import Foundation

// Tape-free leg/thigh/knee/foot kick motion detector. Ported from src/core/kickMotion.ts.

public struct KickMotionSample: Equatable, Sendable {
    /// Normalized live motion meter [0, 1].
    public var level: Double
    /// Signed vertical optical flow (+ = downward, - = upward).
    public var signedFlow: Double
    /// Mean exposure-compensated luminance diff inside KICK zone.
    public var energy: Double
    public var hit: HitEvent?
    public var armed: Bool

    public init(level: Double, signedFlow: Double, energy: Double, hit: HitEvent?, armed: Bool) {
        self.level = level
        self.signedFlow = signedFlow
        self.energy = energy
        self.hit = hit
        self.armed = armed
    }

    public static let idle = KickMotionSample(
        level: 0,
        signedFlow: 0,
        energy: 0,
        hit: nil,
        armed: true
    )
}

private struct ZoneRegionKey: Equatable {
    var x0: Int
    var x1: Int
    var y0: Int
    var y1: Int
    var width: Int
    var height: Int
}

public final class KickMotionDetector {
    private var prevLuma: UnsafeMutablePointer<UInt8>?
    private var currLuma: UnsafeMutablePointer<UInt8>?
    private var capacity = 0

    private var initialized = false
    private var lastZoneKey: ZoneRegionKey?
    private var lastHitMs = -Double.infinity
    private var armed = true
    private var nextHitId = 100000

    public init() {}

    deinit {
        prevLuma?.deallocate()
        currLuma?.deallocate()
    }

    public func reset() {
        initialized = false
        lastZoneKey = nil
        lastHitMs = -Double.infinity
        armed = true
    }

    private func ensureCapacity(_ pixelCount: Int) {
        if capacity < pixelCount {
            prevLuma?.deallocate()
            currLuma?.deallocate()
            currLuma = .allocate(capacity: pixelCount)
            prevLuma = .allocate(capacity: pixelCount)
            currLuma!.initialize(repeating: 0, count: pixelCount)
            prevLuma!.initialize(repeating: 0, count: pixelCount)
            capacity = pixelCount
            initialized = false
        }
    }

    @inline(__always)
    private func copyRegionToPrev(x0: Int, x1: Int, yStart: Int, yEnd: Int, width: Int) {
        let prev = prevLuma!
        let curr = currLuma!
        let rowLen = x1 - x0 + 1
        for y in yStart...yEnd {
            let offset = y * width + x0
            prev.advanced(by: offset).update(from: curr.advanced(by: offset), count: rowLen)
        }
    }

    public func process(
        rgba: UnsafeBufferPointer<UInt8>,
        width: Int,
        height: Int,
        kickZone: HitZone,
        config: KickConfig,
        nowMs: Double,
        stickMask: UnsafeBufferPointer<UInt8>? = nil
    ) -> KickMotionSample {
        if config.mode == .color || width <= 2 || height <= 2 || rgba.count < width * height * 4 {
            initialized = false
            return .idle
        }

        let totalPixels = width * height
        ensureCapacity(totalPixels)

        let x0 = clamp(Int(floor(kickZone.x * Double(width))), 0, width - 1)
        let x1 = clamp(Int(ceil((kickZone.x + kickZone.width) * Double(width))) - 1, x0, width - 1)
        let y0 = clamp(Int(floor(kickZone.y * Double(height))), 1, height - 2)
        let y1 = clamp(Int(ceil((kickZone.y + kickZone.height) * Double(height))) - 1, y0, height - 2)

        let yPadStart = y0 - 1
        let yPadEnd = y1 + 1
        let zoneKey = ZoneRegionKey(x0: x0, x1: x1, y0: y0, y1: y1, width: width, height: height)

        let src = rgba.baseAddress!
        let curr = currLuma!
        let prev = prevLuma!

        for y in yPadStart...yPadEnd {
            let rowOffset = y * width
            var idx = rowOffset + x0
            let endIdx = rowOffset + x1
            var p = idx &* 4
            while idx <= endIdx {
                let r = Int(src[p])
                let g = Int(src[p &+ 1])
                let b = Int(src[p &+ 2])
                curr[idx] = UInt8(truncatingIfNeeded: (r &* 77 &+ g &* 150 &+ b &* 29) &>> 8)
                idx &+= 1
                p &+= 4
            }
        }

        if !initialized || lastZoneKey != zoneKey {
            copyRegionToPrev(x0: x0, x1: x1, yStart: yPadStart, yEnd: yPadEnd, width: width)
            lastZoneKey = zoneKey
            initialized = true
            return .idle
        }

        let maskBase: UnsafePointer<UInt8>? =
            if let stickMask, stickMask.count >= totalPixels { stickMask.baseAddress } else { nil }

        var sumIt = 0
        var validCount = 0

        if let maskBase {
            for y in y0...y1 {
                let rowOffset = y * width
                var idx = rowOffset + x0
                let endIdx = rowOffset + x1
                while idx <= endIdx {
                    if maskBase[idx] != 1 {
                        sumIt &+= Int(curr[idx]) &- Int(prev[idx])
                        validCount &+= 1
                    }
                    idx &+= 1
                }
            }
        } else {
            for y in y0...y1 {
                let rowOffset = y * width
                var idx = rowOffset + x0
                let endIdx = rowOffset + x1
                while idx <= endIdx {
                    sumIt &+= Int(curr[idx]) &- Int(prev[idx])
                    validCount &+= 1
                    idx &+= 1
                }
            }
        }

        if validCount < 12 {
            copyRegionToPrev(x0: x0, x1: x1, yStart: yPadStart, yEnd: yPadEnd, width: width)
            return .idle
        }

        let meanIt = Double(sumIt) / Double(validCount)
        var absItSum = 0.0
        var num = 0.0
        var den = 0.0

        if let maskBase {
            for y in y0...y1 {
                let rowOffset = y * width
                var idx = rowOffset + x0
                let endIdx = rowOffset + x1
                while idx <= endIdx {
                    if maskBase[idx] != 1 {
                        let it = Double(Int(curr[idx]) &- Int(prev[idx])) - meanIt
                        let iy = Double(Int(curr[idx &+ width]) &- Int(curr[idx &- width])) * 0.5
                        absItSum += it < 0 ? -it : it
                        num += it * iy
                        den += iy * iy
                    }
                    idx &+= 1
                }
            }
        } else {
            for y in y0...y1 {
                let rowOffset = y * width
                var idx = rowOffset + x0
                let endIdx = rowOffset + x1
                while idx <= endIdx {
                    let it = Double(Int(curr[idx]) &- Int(prev[idx])) - meanIt
                    let iy = Double(Int(curr[idx &+ width]) &- Int(curr[idx &- width])) * 0.5
                    absItSum += it < 0 ? -it : it
                    num += it * iy
                    den += iy * iy
                    idx &+= 1
                }
            }
        }

        copyRegionToPrev(x0: x0, x1: x1, yStart: yPadStart, yEnd: yPadEnd, width: width)

        let energy = absItSum / Double(validCount)
        let signedFlow = -num / (den + Double(validCount) * 24.0)
        let sens = clamp(config.sensitivity, 1, 10)
        let scale = 1.65 - Double(sens - 1) * 0.13

        var hit: HitEvent?
        let level: Double
        var justHit = false

        if config.mode == .stomp {
            let flowThreshold = 0.24 * scale
            let minEnergy = 1.8 * scale
            let cooldownMs = 150.0
            let energyGate = clamp(energy / minEnergy, 0, 1)
            level = clamp(
                (max(0, signedFlow) / flowThreshold) * min(1, energyGate * 1.4),
                0,
                1
            )

            if armed,
               signedFlow >= flowThreshold,
               energy >= minEnergy,
               nowMs - lastHitMs >= cooldownMs {
                hit = HitEvent(
                    id: nextHitId,
                    zone: .kick,
                    tracker: .kickMotion,
                    timestampMs: nowMs,
                    x: kickZone.x + kickZone.width * 0.5,
                    y: kickZone.y + kickZone.height * 0.5,
                    vy: jsRound(signedFlow * 100.0) / 100.0
                )
                nextHitId += 1
                lastHitMs = nowMs
                armed = false
                justHit = true
            }

            if !justHit && (signedFlow <= -0.06 * scale || energy < minEnergy * 0.65) {
                armed = true
            }
        } else {
            let energyThreshold = 4.2 * scale
            let cooldownMs = 165.0
            level = clamp(energy / energyThreshold, 0, 1)

            if armed,
               energy >= energyThreshold,
               nowMs - lastHitMs >= cooldownMs {
                hit = HitEvent(
                    id: nextHitId,
                    zone: .kick,
                    tracker: .kickMotion,
                    timestampMs: nowMs,
                    x: kickZone.x + kickZone.width * 0.5,
                    y: kickZone.y + kickZone.height * 0.5,
                    vy: jsRound(energy * 100.0) / 100.0
                )
                nextHitId += 1
                lastHitMs = nowMs
                armed = false
                justHit = true
            }

            if !justHit && energy < energyThreshold * 0.55 {
                armed = true
            }
        }

        return KickMotionSample(
            level: level,
            signedFlow: signedFlow,
            energy: energy,
            hit: hit,
            armed: armed
        )
    }

    public func process(
        rgba: [UInt8],
        width: Int,
        height: Int,
        kickZone: HitZone,
        config: KickConfig,
        nowMs: Double,
        stickMask: [UInt8]? = nil
    ) -> KickMotionSample {
        rgba.withUnsafeBufferPointer { rgbaBuf in
            if let stickMask {
                return stickMask.withUnsafeBufferPointer { maskBuf in
                    process(
                        rgba: rgbaBuf,
                        width: width,
                        height: height,
                        kickZone: kickZone,
                        config: config,
                        nowMs: nowMs,
                        stickMask: maskBuf
                    )
                }
            }
            return process(
                rgba: rgbaBuf,
                width: width,
                height: height,
                kickZone: kickZone,
                config: config,
                nowMs: nowMs,
                stickMask: nil
            )
        }
    }
}
