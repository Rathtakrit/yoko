import Foundation

// Single-pass BGRA sensor -> mirrored, cover-cropped, area-averaged 160x120 RGBA scanner.

/// Clockwise rotation required to turn a raw camera sensor buffer into the upright, unmirrored view.
public enum FrameOrientation: Int, Sendable, CaseIterable {
    case up = 0
    case rotate90Clockwise = 90
    case rotate180 = 180
    case rotate270Clockwise = 270

    /// Dimensions of the upright image produced by rotating a `(width, height)` sensor buffer.
    public func uprightDimensions(sourceWidth: Int, sourceHeight: Int) -> (width: Int, height: Int) {
        switch self {
        case .up, .rotate180:
            (sourceWidth, sourceHeight)
        case .rotate90Clockwise, .rotate270Clockwise:
            (sourceHeight, sourceWidth)
        }
    }
}

/// Converts a raw BGRA camera frame into the normalized mirrored RGBA scan buffer.
/// All scratch storage is preallocated; `scanBGRA` performs zero heap allocations in steady state.
public final class FrameScanner {
    public let width: Int
    public let height: Int

    private let rgbaPtr: UnsafeMutablePointer<UInt8>
    private let rgbaCount: Int

    // Preallocated bin ranges for sensor X and sensor Y.
    private let binStartA: UnsafeMutablePointer<Int>
    private let binEndA: UnsafeMutablePointer<Int>
    private let binStartB: UnsafeMutablePointer<Int>
    private let binEndB: UnsafeMutablePointer<Int>

    // Row accumulators for linear-access box averaging along sensor columns.
    private let accR: UnsafeMutablePointer<UInt32>
    private let accG: UnsafeMutablePointer<UInt32>
    private let accB: UnsafeMutablePointer<UInt32>

    public init(width: Int = ScanConstants.width, height: Int = ScanConstants.height) {
        precondition(width > 0 && height > 0)
        self.width = width
        self.height = height
        self.rgbaCount = width * height * 4
        self.rgbaPtr = .allocate(capacity: rgbaCount)
        self.rgbaPtr.initialize(repeating: 0, count: rgbaCount)

        let maxDim = max(width, height)
        self.binStartA = .allocate(capacity: maxDim)
        self.binEndA = .allocate(capacity: maxDim)
        self.binStartB = .allocate(capacity: maxDim)
        self.binEndB = .allocate(capacity: maxDim)
        self.accR = .allocate(capacity: maxDim)
        self.accG = .allocate(capacity: maxDim)
        self.accB = .allocate(capacity: maxDim)
        self.binStartA.initialize(repeating: 0, count: maxDim)
        self.binEndA.initialize(repeating: 0, count: maxDim)
        self.binStartB.initialize(repeating: 0, count: maxDim)
        self.binEndB.initialize(repeating: 0, count: maxDim)
        self.accR.initialize(repeating: 0, count: maxDim)
        self.accG.initialize(repeating: 0, count: maxDim)
        self.accB.initialize(repeating: 0, count: maxDim)
    }

    deinit {
        rgbaPtr.deallocate()
        binStartA.deallocate()
        binEndA.deallocate()
        binStartB.deallocate()
        binEndB.deallocate()
        accR.deallocate()
        accG.deallocate()
        accB.deallocate()
    }

    /// The newest scanned RGBA buffer (`width * height * 4` bytes).
    public var rgba: UnsafeBufferPointer<UInt8> {
        UnsafeBufferPointer(start: rgbaPtr, count: rgbaCount)
    }

    /// Scans one BGRA frame into `rgba` by folding rotation, horizontal mirror, aspect-fill cover crop,
    /// and box area-averaging downscale into a single sequential-read pass over sensor memory.
    @discardableResult
    public func scanBGRA(
        baseAddress src: UnsafePointer<UInt8>,
        width srcWidth: Int,
        height srcHeight: Int,
        bytesPerRow: Int,
        orientation: FrameOrientation,
        stageWidth: Double,
        stageHeight: Double,
        mirrored: Bool = true
    ) -> CoverCropRect? {
        guard srcWidth > 0, srcHeight > 0, bytesPerRow >= srcWidth * 4 else { return nil }

        let (uprightW, uprightH) = orientation.uprightDimensions(sourceWidth: srcWidth, sourceHeight: srcHeight)
        let crop = computeCoverCropRect(
            videoWidth: Double(uprightW),
            videoHeight: Double(uprightH),
            stageWidth: stageWidth,
            stageHeight: stageHeight
        )

        let dst = rgbaPtr
        let dstW = width
        let dstH = height
        let invDstW = 1.0 / Double(dstW)
        let invDstH = 1.0 / Double(dstH)
        let aligned32 = (bytesPerRow & 3) == 0 && (Int(bitPattern: src) & 3) == 0

        switch orientation {
        case .up, .rotate180:
            let sensorFromEndX = (orientation == .rotate180)
            let sensorFromEndY = (orientation == .rotate180)
            let flipX = sensorFromEndX != mirrored
            let flipY = sensorFromEndY

            fillBins(
                count: dstW,
                origin: sensorFromEndX ? Double(srcWidth) - crop.sx - crop.sw : crop.sx,
                span: crop.sw,
                invCount: invDstW,
                srcLimit: srcWidth,
                invertAxis: flipX,
                starts: binStartA,
                ends: binEndA
            )
            fillBins(
                count: dstH,
                origin: sensorFromEndY ? Double(srcHeight) - crop.sy - crop.sh : crop.sy,
                span: crop.sh,
                invCount: invDstH,
                srcLimit: srcHeight,
                invertAxis: flipY,
                starts: binStartB,
                ends: binEndB
            )

            for dy in 0..<dstH {
                let sy0 = binStartB[dy]
                let sy1 = binEndB[dy]
                let rowCount = UInt32(sy1 &- sy0)

                accumulateRows(
                    src: src,
                    bytesPerRow: bytesPerRow,
                    aligned32: aligned32,
                    sy0: sy0,
                    sy1: sy1,
                    binCount: dstW,
                    reverseBins: flipX
                )

                var dstIdx = dy &* dstW &* 4
                var dx = 0
                while dx < dstW {
                    let count = rowCount &* UInt32(binEndA[dx] &- binStartA[dx])
                    let half = count &>> 1
                    dst[dstIdx] = UInt8(truncatingIfNeeded: (accR[dx] &+ half) / count)
                    dst[dstIdx &+ 1] = UInt8(truncatingIfNeeded: (accG[dx] &+ half) / count)
                    dst[dstIdx &+ 2] = UInt8(truncatingIfNeeded: (accB[dx] &+ half) / count)
                    dst[dstIdx &+ 3] = 255
                    dstIdx &+= 4
                    dx &+= 1
                }
            }

        case .rotate90Clockwise, .rotate270Clockwise:
            let sensorFromEndX = (orientation == .rotate270Clockwise)
            let sensorFromEndY = (orientation == .rotate90Clockwise)
            let invertSensorX = sensorFromEndX
            let invertSensorY = sensorFromEndY != mirrored

            fillBins(
                count: dstH,
                origin: sensorFromEndX ? Double(srcWidth) - crop.sy - crop.sh : crop.sy,
                span: crop.sh,
                invCount: invDstH,
                srcLimit: srcWidth,
                invertAxis: invertSensorX,
                starts: binStartA,
                ends: binEndA
            )
            fillBins(
                count: dstW,
                origin: sensorFromEndY ? Double(srcHeight) - crop.sx - crop.sw : crop.sx,
                span: crop.sw,
                invCount: invDstW,
                srcLimit: srcHeight,
                invertAxis: invertSensorY,
                starts: binStartB,
                ends: binEndB
            )

            let dstRowBytes = dstW &* 4
            for dx in 0..<dstW {
                let sy0 = binStartB[dx]
                let sy1 = binEndB[dx]
                let rowCount = UInt32(sy1 &- sy0)

                accumulateRows(
                    src: src,
                    bytesPerRow: bytesPerRow,
                    aligned32: aligned32,
                    sy0: sy0,
                    sy1: sy1,
                    binCount: dstH,
                    reverseBins: invertSensorX
                )

                var dstIdx = dx &* 4
                var dy = 0
                while dy < dstH {
                    let count = rowCount &* UInt32(binEndA[dy] &- binStartA[dy])
                    let half = count &>> 1
                    dst[dstIdx] = UInt8(truncatingIfNeeded: (accR[dy] &+ half) / count)
                    dst[dstIdx &+ 1] = UInt8(truncatingIfNeeded: (accG[dy] &+ half) / count)
                    dst[dstIdx &+ 2] = UInt8(truncatingIfNeeded: (accB[dy] &+ half) / count)
                    dst[dstIdx &+ 3] = 255
                    dstIdx &+= dstRowBytes
                    dy &+= 1
                }
            }
        }

        return crop
    }

    @inline(__always)
    private func accumulateRows(
        src: UnsafePointer<UInt8>,
        bytesPerRow: Int,
        aligned32: Bool,
        sy0: Int,
        sy1: Int,
        binCount: Int,
        reverseBins: Bool
    ) {
        accR.initialize(repeating: 0, count: binCount)
        accG.initialize(repeating: 0, count: binCount)
        accB.initialize(repeating: 0, count: binCount)

        if aligned32 {
            let pixelsPerRow = bytesPerRow &>> 2
            let src32 = UnsafeRawPointer(src).assumingMemoryBound(to: UInt32.self)
            var sy = sy0
            while sy < sy1 {
                let row32 = src32.advanced(by: sy &* pixelsPerRow)
                if reverseBins {
                    var i = binCount &- 1
                    while i >= 0 {
                        var r: UInt32 = 0
                        var g: UInt32 = 0
                        var b: UInt32 = 0
                        var x = binStartA[i]
                        let xEnd = binEndA[i]
                        while x < xEnd {
                            let px = row32[x]
                            b &+= px & 0xFF
                            g &+= (px &>> 8) & 0xFF
                            r &+= (px &>> 16) & 0xFF
                            x &+= 1
                        }
                        accR[i] &+= r
                        accG[i] &+= g
                        accB[i] &+= b
                        i &-= 1
                    }
                } else {
                    var i = 0
                    while i < binCount {
                        var r: UInt32 = 0
                        var g: UInt32 = 0
                        var b: UInt32 = 0
                        var x = binStartA[i]
                        let xEnd = binEndA[i]
                        while x < xEnd {
                            let px = row32[x]
                            b &+= px & 0xFF
                            g &+= (px &>> 8) & 0xFF
                            r &+= (px &>> 16) & 0xFF
                            x &+= 1
                        }
                        accR[i] &+= r
                        accG[i] &+= g
                        accB[i] &+= b
                        i &+= 1
                    }
                }
                sy &+= 1
            }
        } else {
            var sy = sy0
            while sy < sy1 {
                let rowPtr = src.advanced(by: sy &* bytesPerRow)
                var i = reverseBins ? (binCount &- 1) : 0
                let step = reverseBins ? -1 : 1
                var remaining = binCount
                while remaining > 0 {
                    var r: UInt32 = 0
                    var g: UInt32 = 0
                    var b: UInt32 = 0
                    var p = binStartA[i] &* 4
                    let pEnd = binEndA[i] &* 4
                    while p < pEnd {
                        b &+= UInt32(rowPtr[p])
                        g &+= UInt32(rowPtr[p &+ 1])
                        r &+= UInt32(rowPtr[p &+ 2])
                        p &+= 4
                    }
                    accR[i] &+= r
                    accG[i] &+= g
                    accB[i] &+= b
                    i &+= step
                    remaining &-= 1
                }
                sy &+= 1
            }
        }
    }

    @inline(__always)
    private func fillBins(
        count: Int,
        origin: Double,
        span: Double,
        invCount: Double,
        srcLimit: Int,
        invertAxis: Bool,
        starts: UnsafeMutablePointer<Int>,
        ends: UnsafeMutablePointer<Int>
    ) {
        let step = span * invCount

        if step >= 1.0 {
            if invertAxis {
                for i in 0..<count {
                    let a = origin + Double(count - 1 - i) * step
                    let b = origin + Double(count - i) * step
                    let i0 = clamp(Int((a + 0.5).rounded(.down)), 0, srcLimit - 1)
                    let i1 = clamp(Int((b + 0.5).rounded(.down)), i0 + 1, srcLimit)
                    starts[i] = i0
                    ends[i] = i1
                }
            } else {
                for i in 0..<count {
                    let a = origin + Double(i) * step
                    let b = origin + Double(i + 1) * step
                    let i0 = clamp(Int((a + 0.5).rounded(.down)), 0, srcLimit - 1)
                    let i1 = clamp(Int((b + 0.5).rounded(.down)), i0 + 1, srcLimit)
                    starts[i] = i0
                    ends[i] = i1
                }
            }
        } else {
            if invertAxis {
                for i in 0..<count {
                    let center = origin + (Double(count - 1 - i) + 0.5) * step
                    let i0 = clamp(Int(floor(center)), 0, srcLimit - 1)
                    starts[i] = i0
                    ends[i] = i0 + 1
                }
            } else {
                for i in 0..<count {
                    let center = origin + (Double(i) + 0.5) * step
                    let i0 = clamp(Int(floor(center)), 0, srcLimit - 1)
                    starts[i] = i0
                    ends[i] = i0 + 1
                }
            }
        }
    }
}
