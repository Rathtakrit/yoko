import Foundation
import Testing
@testable import YokoCore

private func makeBGRAFrame(
    width: Int,
    height: Int,
    bytesPerRow: Int,
    bgR: UInt8 = 30,
    bgG: UInt8 = 32,
    bgB: UInt8 = 36
) -> [UInt8] {
    var bytes = [UInt8](repeating: 0, count: bytesPerRow * height)
    for y in 0..<height {
        let rowStart = y * bytesPerRow
        for x in 0..<width {
            let p = rowStart + x * 4
            bytes[p] = bgB
            bytes[p + 1] = bgG
            bytes[p + 2] = bgR
            bytes[p + 3] = 255
        }
    }
    return bytes
}

private func drawBGRADot(
    _ bytes: inout [UInt8],
    width: Int,
    height: Int,
    bytesPerRow: Int,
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
        let rowStart = y * bytesPerRow
        for x in xMin...xMax {
            let dx = Double(x) + 0.5 - cx
            let dy = Double(y) + 0.5 - cy
            if dx * dx + dy * dy <= rSq {
                let p = rowStart + x * 4
                bytes[p] = b
                bytes[p + 1] = g
                bytes[p + 2] = r
                bytes[p + 3] = 255
            }
        }
    }
}

/// Independent reference mapping of a raw sensor point `(sx, sy)` into the mirrored
/// normalized stage view shown by `StagePreviewView` (rotate upright -> cover crop -> mirror X).
private func sensorPointToMirroredStage(
    sx: Double,
    sy: Double,
    srcWidth: Int,
    srcHeight: Int,
    orientation: FrameOrientation,
    stageWidth: Double,
    stageHeight: Double,
    mirrored: Bool = true
) -> (nx: Double, ny: Double) {
    let ux: Double
    let uy: Double
    switch orientation {
    case .up:
        ux = sx
        uy = sy
    case .rotate90Clockwise:
        ux = Double(srcHeight) - sy
        uy = sx
    case .rotate180:
        ux = Double(srcWidth) - sx
        uy = Double(srcHeight) - sy
    case .rotate270Clockwise:
        ux = sy
        uy = Double(srcWidth) - sx
    }

    let (uprightW, uprightH) = orientation.uprightDimensions(sourceWidth: srcWidth, sourceHeight: srcHeight)
    let crop = computeCoverCropRect(
        videoWidth: Double(uprightW),
        videoHeight: Double(uprightH),
        stageWidth: stageWidth,
        stageHeight: stageHeight
    )

    let unmirroredNx = (ux - crop.sx) / crop.sw
    let nx = mirrored ? 1.0 - unmirroredNx : unmirroredNx
    let ny = (uy - crop.sy) / crop.sh
    return (nx, ny)
}

private let greenCalibration = CalibrationConfig(
    stick: ColorRange(
        hueCenter: 120,
        hueTolerance: 22,
        minSaturation: 0.45,
        minValue: 0.35,
        sampleHex: "#22ee44"
    ),
    foot: nil
)

struct FrameScannerTests {
    @Test func convertsBGRAtoRGBAChannelOrder() throws {
        let srcW = 160
        let srcH = 120
        let bytesPerRow = srcW * 4
        let bgra = makeBGRAFrame(width: srcW, height: srcH, bytesPerRow: bytesPerRow, bgR: 210, bgG: 80, bgB: 30)

        let scanner = FrameScanner()
        let crop = bgra.withUnsafeBufferPointer { buf in
            scanner.scanBGRA(
                baseAddress: buf.baseAddress!,
                width: srcW,
                height: srcH,
                bytesPerRow: bytesPerRow,
                orientation: .up,
                stageWidth: 160,
                stageHeight: 120
            )
        }
        #expect(crop == CoverCropRect(sx: 0, sy: 0, sw: 160, sh: 120))
        #expect(scanner.rgba[0] == 210)
        #expect(scanner.rgba[1] == 80)
        #expect(scanner.rgba[2] == 30)
        #expect(scanner.rgba[3] == 255)
    }

    @Test func matchesPreviewCoordinateContractAcrossAspectsAndOrientations() throws {
        let srcW = 640
        let srcH = 360
        // Padded bytesPerRow (64-byte aligned, non-minimal) like CVPixelBuffer.
        let bytesPerRow = srcW * 4 + 64

        // Place an off-center dot in the sensor buffer so flips/transposes cannot cancel out.
        let sensorX = 240.0
        let sensorY = 140.0

        var bgra = makeBGRAFrame(width: srcW, height: srcH, bytesPerRow: bytesPerRow)
        drawBGRADot(
            &bgra,
            width: srcW,
            height: srcH,
            bytesPerRow: bytesPerRow,
            cx: sensorX,
            cy: sensorY,
            radius: 18,
            r: 30,
            g: 240,
            b: 45
        )

        let scanner = FrameScanner()
        let tracker = BlobTracker()

        // Test portrait phone, tall phone, exact 9:16, and square stages across all 4 sensor orientations.
        let stages: [(Double, Double)] = [
            (393, 852), // tall iPhone portrait (horizontal crop on 360x640 upright)
            (390, 640), // wider portrait (vertical crop on 360x640 upright)
            (360, 640), // exact 9:16
            (500, 500), // square (heavy vertical crop)
        ]

        for orientation in FrameOrientation.allCases {
            for (stageW, stageH) in stages {
                let expected = sensorPointToMirroredStage(
                    sx: sensorX,
                    sy: sensorY,
                    srcWidth: srcW,
                    srcHeight: srcH,
                    orientation: orientation,
                    stageWidth: stageW,
                    stageHeight: stageH,
                    mirrored: true
                )
                // Only assert when the dot is inside the visible cropped stage with margin.
                guard expected.nx > 0.05 && expected.nx < 0.95 && expected.ny > 0.05 && expected.ny < 0.95 else {
                    continue
                }

                let crop = bgra.withUnsafeBufferPointer { buf in
                    scanner.scanBGRA(
                        baseAddress: buf.baseAddress!,
                        width: srcW,
                        height: srcH,
                        bytesPerRow: bytesPerRow,
                        orientation: orientation,
                        stageWidth: stageW,
                        stageHeight: stageH,
                        mirrored: true
                    )
                }
                #expect(crop != nil)

                let result = tracker.detect(
                    rgba: scanner.rgba,
                    width: scanner.width,
                    height: scanner.height,
                    calibration: greenCalibration
                )
                #expect(result.sticks.count == 1)
                let blob = try #require(result.sticks.first)
                // Centroid must land within 1 scan pixel of where StagePreviewView displays the dot.
                #expect(abs(blob.x - expected.nx) < 1.0 / Double(scanner.width))
                #expect(abs(blob.y - expected.ny) < 1.0 / Double(scanner.height))
            }
        }
    }

    @Test func benchmarks720pAnd1080pBGRAScanning() {
        let scanner = FrameScanner()

        for (label, w, h) in [("1280x720", 1280, 720), ("1920x1080", 1920, 1080)] {
            let bytesPerRow = ((w * 4 + 63) / 64) * 64
            let bgra = makeBGRAFrame(width: w, height: h, bytesPerRow: bytesPerRow)

            bgra.withUnsafeBufferPointer { buf in
                let ptr = buf.baseAddress!
                // Warm up
                for _ in 0..<5 {
                    _ = scanner.scanBGRA(
                        baseAddress: ptr,
                        width: w,
                        height: h,
                        bytesPerRow: bytesPerRow,
                        orientation: .rotate90Clockwise,
                        stageWidth: 393,
                        stageHeight: 852
                    )
                }

                #if DEBUG
                let iterations = 30
                #else
                let iterations = 300
                #endif

                let start = ContinuousClock.now
                for _ in 0..<iterations {
                    _ = scanner.scanBGRA(
                        baseAddress: ptr,
                        width: w,
                        height: h,
                        bytesPerRow: bytesPerRow,
                        orientation: .rotate90Clockwise,
                        stageWidth: 393,
                        stageHeight: 852
                    )
                }
                let elapsed = start.duration(to: .now)
                let elapsedMs = Double(elapsed.components.seconds) * 1000.0
                    + Double(elapsed.components.attoseconds) * 1e-15
                let avgMs = elapsedMs / Double(iterations)

                print(String(format: "[bench] FrameScanner %@ rotate90+cover(393x852) avg (%d iters): %.4f ms/frame", label, iterations, avgMs))
                #if !DEBUG
                #expect(avgMs < 2.0)
                #endif
            }
        }
    }
}
