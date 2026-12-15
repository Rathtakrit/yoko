import Foundation
import Testing
@testable import YokoCore

private let kickWidth = 160
private let kickHeight = 120

private func renderThighFrame(edgeY: Double, brightnessOffset: Double = 0) -> [UInt8] {
    var rgba = [UInt8](repeating: 0, count: kickWidth * kickHeight * 4)
    for y in 0..<kickHeight {
        let t = max(0.0, min(1.0, (Double(y) - (edgeY - 1.5)) / 3.0))
        let luma = UInt8(max(0, min(255, Int(jsRound(190.0 - t * 150.0 + brightnessOffset)))))
        let bg = UInt8(max(0, min(255, Int(jsRound(45.0 + brightnessOffset)))))
        let row = y * kickWidth
        for x in 0..<kickWidth {
            let inLeg = x >= 45 && x <= 115
            let val = inLeg ? luma : bg
            let p = (row + x) * 4
            rgba[p] = val
            rgba[p + 1] = val
            rgba[p + 2] = val
            rgba[p + 3] = 255
        }
    }
    return rgba
}

struct KickMotionTests {
    let stompConfig = KickConfig(mode: .stomp, sensitivity: 5)
    let shakeConfig = KickConfig(mode: .shake, sensitivity: 5)

    @Test func ignoresUpwardLegLiftAndTriggersOnceOnDownwardStompWithCooldown() throws {
        let detector = KickMotionDetector()

        var sample = detector.process(
            rgba: renderThighFrame(edgeY: 88),
            width: kickWidth,
            height: kickHeight,
            kickZone: ZoneLayout.default.kick,
            config: stompConfig,
            nowMs: 100
        )
        #expect(sample.hit == nil)

        sample = detector.process(
            rgba: renderThighFrame(edgeY: 84),
            width: kickWidth,
            height: kickHeight,
            kickZone: ZoneLayout.default.kick,
            config: stompConfig,
            nowMs: 116
        )
        #expect(sample.signedFlow < 0)
        #expect(sample.hit == nil)

        sample = detector.process(
            rgba: renderThighFrame(edgeY: 88),
            width: kickWidth,
            height: kickHeight,
            kickZone: ZoneLayout.default.kick,
            config: stompConfig,
            nowMs: 132
        )
        #expect(sample.signedFlow > 0)
        let hit = try #require(sample.hit)
        #expect(hit.zone == .kick)
        #expect(hit.tracker == .kickMotion)

        sample = detector.process(
            rgba: renderThighFrame(edgeY: 92),
            width: kickWidth,
            height: kickHeight,
            kickZone: ZoneLayout.default.kick,
            config: stompConfig,
            nowMs: 148
        )
        #expect(sample.hit == nil)
    }

    @Test func rejectsUniformRoomExposureChangesAndStickMaskedPixels() {
        let detector = KickMotionDetector()

        _ = detector.process(
            rgba: renderThighFrame(edgeY: 88, brightnessOffset: 0),
            width: kickWidth,
            height: kickHeight,
            kickZone: ZoneLayout.default.kick,
            config: stompConfig,
            nowMs: 100
        )

        let exposureSample = detector.process(
            rgba: renderThighFrame(edgeY: 88, brightnessOffset: 25),
            width: kickWidth,
            height: kickHeight,
            kickZone: ZoneLayout.default.kick,
            config: stompConfig,
            nowMs: 116
        )
        #expect(exposureSample.hit == nil)
        #expect(exposureSample.energy < 0.5)

        detector.reset()
        _ = detector.process(
            rgba: renderThighFrame(edgeY: 84),
            width: kickWidth,
            height: kickHeight,
            kickZone: ZoneLayout.default.kick,
            config: stompConfig,
            nowMs: 200
        )
        var stickMask = [UInt8](repeating: 0, count: kickWidth * kickHeight)
        for y in 76...106 {
            for x in 44...116 {
                stickMask[y * kickWidth + x] = 1
            }
        }
        let maskedSample = detector.process(
            rgba: renderThighFrame(edgeY: 89),
            width: kickWidth,
            height: kickHeight,
            kickZone: ZoneLayout.default.kick,
            config: stompConfig,
            nowMs: 216,
            stickMask: stickMask
        )
        #expect(maskedSample.hit == nil)
    }

    @Test func triggersOnSharpMotionEnergyInShakeModeAndRespectsCooldown() throws {
        let detector = KickMotionDetector()

        _ = detector.process(
            rgba: renderThighFrame(edgeY: 88),
            width: kickWidth,
            height: kickHeight,
            kickZone: ZoneLayout.default.kick,
            config: shakeConfig,
            nowMs: 100
        )

        let hitSample = detector.process(
            rgba: renderThighFrame(edgeY: 84),
            width: kickWidth,
            height: kickHeight,
            kickZone: ZoneLayout.default.kick,
            config: shakeConfig,
            nowMs: 116
        )
        let hit = try #require(hitSample.hit)
        #expect(hit.zone == .kick)

        let suppressed = detector.process(
            rgba: renderThighFrame(edgeY: 88),
            width: kickWidth,
            height: kickHeight,
            kickZone: ZoneLayout.default.kick,
            config: shakeConfig,
            nowMs: 132
        )
        #expect(suppressed.hit == nil)
    }

    @Test func processes160x120FramesWithinBudget() {
        let detector = KickMotionDetector()
        let f1 = renderThighFrame(edgeY: 86)
        let f2 = renderThighFrame(edgeY: 88)

        f1.withUnsafeBufferPointer { b1 in
            f2.withUnsafeBufferPointer { b2 in
                for i in 0..<15 {
                    _ = detector.process(
                        rgba: i % 2 == 0 ? b1 : b2,
                        width: kickWidth,
                        height: kickHeight,
                        kickZone: ZoneLayout.default.kick,
                        config: stompConfig,
                        nowMs: Double(i * 20)
                    )
                }

                #if DEBUG
                let iterations = 100
                #else
                let iterations = 1000
                #endif
                let start = ContinuousClock.now
                for i in 0..<iterations {
                    _ = detector.process(
                        rgba: i % 2 == 0 ? b1 : b2,
                        width: kickWidth,
                        height: kickHeight,
                        kickZone: ZoneLayout.default.kick,
                        config: stompConfig,
                        nowMs: Double(1000 + i * 20)
                    )
                }
                let elapsed = start.duration(to: .now)
                let elapsedMs = Double(elapsed.components.seconds) * 1000.0
                    + Double(elapsed.components.attoseconds) * 1e-15
                let avgMs = elapsedMs / Double(iterations)

                print(String(format: "[bench] KickMotionDetector 160x120 avg (%d iters): %.4f ms/frame", iterations, avgMs))
                #if DEBUG
                #expect(avgMs < 0.5)
                #else
                #expect(avgMs < 0.05)
                #endif
            }
        }
    }
}
