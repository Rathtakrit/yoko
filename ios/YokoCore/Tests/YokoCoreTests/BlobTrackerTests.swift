import Foundation
import Testing
@testable import YokoCore

private func drawFilledCircle(
    _ rgba: inout [UInt8],
    width: Int,
    height: Int,
    cx: Double,
    cy: Double,
    radius: Double,
    r: UInt8,
    g: UInt8,
    b: UInt8
) {
    let rSq = radius * radius
    let xMin = max(0, Int(floor(cx - radius)))
    let xMax = min(width - 1, Int(ceil(cx + radius)))
    let yMin = max(0, Int(floor(cy - radius)))
    let yMax = min(height - 1, Int(ceil(cy + radius)))

    for y in yMin...yMax {
        for x in xMin...xMax {
            let dx = Double(x) - cx
            let dy = Double(y) - cy
            if dx * dx + dy * dy <= rSq {
                let idx = (y * width + x) * 4
                rgba[idx] = r
                rgba[idx + 1] = g
                rgba[idx + 2] = b
                rgba[idx + 3] = 255
            }
        }
    }
}

private func createBackgroundFrame(width: Int, height: Int) -> [UInt8] {
    var rgba = [UInt8](repeating: 0, count: width * height * 4)
    for y in 0..<height {
        for x in 0..<width {
            let idx = (y * width + x) * 4
            let base = UInt8(35 + ((x * 3 + y * 5) % 50))
            rgba[idx] = base
            rgba[idx + 1] = base + 3
            rgba[idx + 2] = base + 6
            rgba[idx + 3] = 255
        }
    }
    return rgba
}

private let testCalibration = CalibrationConfig(
    stick: ColorRange(
        hueCenter: 120,
        hueTolerance: 22,
        minSaturation: 0.45,
        minValue: 0.35,
        sampleHex: "#22ee44"
    ),
    foot: ColorRange(
        hueCenter: 315,
        hueTolerance: 22,
        minSaturation: 0.45,
        minValue: 0.35,
        sampleHex: "#f030b8"
    )
)

struct BlobTrackerTests {
    @Test func detectsTwoSeparateStickBlobsAndOneFootBlobWhileFilteringTinyNoise() throws {
        let width = 160
        let height = 120
        var rgba = createBackgroundFrame(width: width, height: height)

        drawFilledCircle(&rgba, width: width, height: height, cx: 40, cy: 30, radius: 5, r: 30, g: 235, b: 50)
        drawFilledCircle(&rgba, width: width, height: height, cx: 120, cy: 42, radius: 4, r: 40, g: 240, b: 55)
        drawFilledCircle(&rgba, width: width, height: height, cx: 80, cy: 95, radius: 6, r: 235, g: 40, b: 180)

        let nIdx = (10 * width + 10) * 4
        rgba[nIdx] = 30
        rgba[nIdx + 1] = 240
        rgba[nIdx + 2] = 40
        rgba[nIdx + 4] = 30
        rgba[nIdx + 5] = 240
        rgba[nIdx + 6] = 40

        let tracker = BlobTracker()
        let res = tracker.detect(rgba: rgba, width: width, height: height, calibration: testCalibration)

        #expect(res.sticks.count == 2)
        let sortedSticks = res.sticks.sorted { $0.x < $1.x }
        #expect(abs(sortedSticks[0].x - 40.5 / Double(width)) < 0.005)
        #expect(abs(sortedSticks[0].y - 30.5 / Double(height)) < 0.005)
        #expect(abs(sortedSticks[1].x - 120.5 / Double(width)) < 0.005)
        #expect(abs(sortedSticks[1].y - 42.5 / Double(height)) < 0.005)

        let foot = try #require(res.foot)
        #expect(abs(foot.x - 80.5 / Double(width)) < 0.005)
        #expect(abs(foot.y - 95.5 / Double(height)) < 0.005)
    }

    @Test func preservesRootOrderForEqualAreaBlobs() {
        let width = 80
        let height = 40
        var rgba = createBackgroundFrame(width: width, height: height)

        // Three 3x3 green squares on the same row: all area 9, roots appear left-to-right.
        for originX in [10, 35, 60] {
            for y in 10..<13 {
                for x in originX..<(originX + 3) {
                    let idx = (y * width + x) * 4
                    rgba[idx] = 30
                    rgba[idx + 1] = 240
                    rgba[idx + 2] = 40
                    rgba[idx + 3] = 255
                }
            }
        }

        let tracker = BlobTracker()
        let res = tracker.detect(rgba: rgba, width: width, height: height, calibration: testCalibration)
        #expect(res.sticks.count == 2)
        #expect(res.sticks[0].area == 9)
        #expect(res.sticks[1].area == 9)
        #expect(res.sticks[0].x < res.sticks[1].x)
        #expect(abs(res.sticks[0].x - 11.5 / Double(width)) < 1e-6)
        #expect(abs(res.sticks[1].x - 36.5 / Double(width)) < 1e-6)
    }

    @Test func processes160x120FramesWithinBudget() {
        let width = 160
        let height = 120
        var rgba = createBackgroundFrame(width: width, height: height)

        drawFilledCircle(&rgba, width: width, height: height, cx: 36, cy: 36, radius: 5, r: 35, g: 240, b: 45)
        drawFilledCircle(&rgba, width: width, height: height, cx: 122, cy: 38, radius: 5, r: 35, g: 240, b: 45)
        drawFilledCircle(&rgba, width: width, height: height, cx: 82, cy: 92, radius: 7, r: 240, g: 35, b: 190)

        let tracker = BlobTracker()

        rgba.withUnsafeBufferPointer { buf in
            for _ in 0..<15 {
                _ = tracker.detect(rgba: buf, width: width, height: height, calibration: testCalibration)
            }

            #if DEBUG
            let iterations = 100
            #else
            let iterations = 1000
            #endif
            let start = ContinuousClock.now
            for _ in 0..<iterations {
                let out = tracker.detect(rgba: buf, width: width, height: height, calibration: testCalibration)
                #expect(out.sticks.count == 2)
            }
            let elapsed = start.duration(to: .now)
            let elapsedMs = Double(elapsed.components.seconds) * 1000.0
                + Double(elapsed.components.attoseconds) * 1e-15
            let avgMs = elapsedMs / Double(iterations)

            print(String(format: "[bench] BlobTracker 160x120 avg (%d iters): %.4f ms/frame", iterations, avgMs))
            #if DEBUG
            #expect(avgMs < 2.0)
            #else
            #expect(avgMs < 0.20)
            #endif
        }
    }
}
