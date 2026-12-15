import Foundation

// Fast, preallocated RLE connected-component HSV blob tracker.
// Ported from src/core/blobTracker.ts.

public struct BlobDetectionOptions: Equatable, Sendable {
    public var minStickPixels: Int
    public var minFootPixels: Int

    public init(minStickPixels: Int = 6, minFootPixels: Int = 8) {
        self.minStickPixels = minStickPixels
        self.minFootPixels = minFootPixels
    }
}

private let maxPixelHorizontalGap: Int32 = 2

@inline(__always)
private func normalizeHue(_ hue: Double) -> Double {
    let mod = hue.truncatingRemainder(dividingBy: 360.0)
    return mod < 0 ? mod + 360.0 : mod
}

@inline(__always)
private func fastHueDistance(_ h: Double, _ normCenter: Double) -> Double {
    let diff = abs(h - normCenter)
    return diff > 180.0 ? 360.0 - diff : diff
}

public final class BlobTracker {
    private var maskPtr: UnsafeMutablePointer<UInt8>?
    private var maskCapacity = 0
    private var activeMaskCount = 0

    private var runCapacity = 0
    private var runRow: UnsafeMutablePointer<Int32>?
    private var runStart: UnsafeMutablePointer<Int32>?
    private var runEnd: UnsafeMutablePointer<Int32>?
    private var parent: UnsafeMutablePointer<Int32>?
    private var roots: UnsafeMutablePointer<Int32>?

    private var rowCapacity = 0
    private var rowFirstRun: UnsafeMutablePointer<Int32>?
    private var rowLastRun: UnsafeMutablePointer<Int32>?

    private var compArea: UnsafeMutablePointer<Int32>?
    private var compSumX: UnsafeMutablePointer<Double>?
    private var compSumY: UnsafeMutablePointer<Double>?
    private var compMinX: UnsafeMutablePointer<Int32>?
    private var compMaxX: UnsafeMutablePointer<Int32>?
    private var compMinY: UnsafeMutablePointer<Int32>?
    private var compMaxY: UnsafeMutablePointer<Int32>?

    private let minDeltaTable: UnsafeMutablePointer<Int32>

    public init() {
        minDeltaTable = .allocate(capacity: 256)
        minDeltaTable.initialize(repeating: 0, count: 256)
    }

    deinit {
        maskPtr?.deallocate()
        runRow?.deallocate()
        runStart?.deallocate()
        runEnd?.deallocate()
        parent?.deallocate()
        roots?.deallocate()
        rowFirstRun?.deallocate()
        rowLastRun?.deallocate()
        compArea?.deallocate()
        compSumX?.deallocate()
        compSumY?.deallocate()
        compMinX?.deallocate()
        compMaxX?.deallocate()
        compMinY?.deallocate()
        compMaxY?.deallocate()
        minDeltaTable.deallocate()
    }

    /// The classification mask from the most recent `detect` call (0 = none, 1 = stick, 2 = foot).
    public var mask: UnsafeBufferPointer<UInt8> {
        UnsafeBufferPointer(start: maskPtr, count: activeMaskCount)
    }

    private func ensureCapacity(width: Int, height: Int) {
        let pixelCount = width * height
        if maskCapacity < pixelCount {
            maskPtr?.deallocate()
            maskPtr = .allocate(capacity: pixelCount)
            maskPtr!.initialize(repeating: 0, count: pixelCount)
            maskCapacity = pixelCount

            let maxRuns = max(1024, (pixelCount + 1) / 2 + height)
            runRow?.deallocate()
            runStart?.deallocate()
            runEnd?.deallocate()
            parent?.deallocate()
            roots?.deallocate()
            compArea?.deallocate()
            compSumX?.deallocate()
            compSumY?.deallocate()
            compMinX?.deallocate()
            compMaxX?.deallocate()
            compMinY?.deallocate()
            compMaxY?.deallocate()

            runRow = .allocate(capacity: maxRuns)
            runStart = .allocate(capacity: maxRuns)
            runEnd = .allocate(capacity: maxRuns)
            parent = .allocate(capacity: maxRuns)
            roots = .allocate(capacity: maxRuns)
            compArea = .allocate(capacity: maxRuns)
            compSumX = .allocate(capacity: maxRuns)
            compSumY = .allocate(capacity: maxRuns)
            compMinX = .allocate(capacity: maxRuns)
            compMaxX = .allocate(capacity: maxRuns)
            compMinY = .allocate(capacity: maxRuns)
            compMaxY = .allocate(capacity: maxRuns)
            runCapacity = maxRuns
        }

        if rowCapacity < height {
            rowFirstRun?.deallocate()
            rowLastRun?.deallocate()
            rowFirstRun = .allocate(capacity: height)
            rowLastRun = .allocate(capacity: height)
            rowCapacity = height
        }
    }

    @inline(__always)
    private static func findRoot(_ parent: UnsafeMutablePointer<Int32>, _ idx: Int32) -> Int32 {
        var root = idx
        while parent[Int(root)] != root {
            root = parent[Int(root)]
        }
        var cur = idx
        while cur != root {
            let next = parent[Int(cur)]
            parent[Int(cur)] = root
            cur = next
        }
        return root
    }

    @inline(__always)
    private static func unionRuns(_ parent: UnsafeMutablePointer<Int32>, _ a: Int32, _ b: Int32) {
        let ra = findRoot(parent, a)
        let rb = findRoot(parent, b)
        if ra == rb { return }
        if ra < rb {
            parent[Int(rb)] = ra
        } else {
            parent[Int(ra)] = rb
        }
    }

    private func extractBlobs(
        targetMaskValue: UInt8,
        width: Int,
        height: Int,
        minPixels: Int,
        maxBlobs: Int
    ) -> [DetectedBlob] {
        guard
            maxBlobs > 0,
            let mask = maskPtr,
            let runRow, let runStart, let runEnd, let parent, let roots,
            let rowFirstRun, let rowLastRun,
            let compArea, let compSumX, let compSumY,
            let compMinX, let compMaxX, let compMinY, let compMaxY
        else { return [] }

        var runCount: Int32 = 0

        for y in 0..<height {
            rowFirstRun[y] = runCount
            let rowOffset = y * width
            var x = 0

            while x < width {
                if mask[rowOffset + x] != targetMaskValue {
                    x &+= 1
                    continue
                }
                let start = Int32(x)
                x &+= 1
                while x < width && mask[rowOffset + x] == targetMaskValue {
                    x &+= 1
                }
                let end = Int32(x - 1)
                let runIdx = Int(runCount)
                runRow[runIdx] = Int32(y)
                runStart[runIdx] = start
                runEnd[runIdx] = end
                parent[runIdx] = runCount
                runCount &+= 1
            }

            rowLastRun[y] = runCount

            let curStart = rowFirstRun[y]
            let curEnd = rowLastRun[y]
            if curStart == curEnd || y == 0 { continue }

            // Connect overlapping runs from row y - 1 and y - 2 (bridging 1-row motion blur gaps).
            let minPrevRow = y >= 2 ? y - 2 : 0
            var py = y - 1
            while py >= minPrevRow {
                let prevStart = rowFirstRun[py]
                let prevEnd = rowLastRun[py]
                if prevStart != prevEnd {
                    var pi = prevStart
                    var ci = curStart
                    while ci < curEnd {
                        let cStart = runStart[Int(ci)] &- maxPixelHorizontalGap
                        let cEnd = runEnd[Int(ci)] &+ maxPixelHorizontalGap

                        while pi < prevEnd && runEnd[Int(pi)] < cStart {
                            pi &+= 1
                        }
                        var scan = pi
                        while scan < prevEnd && runStart[Int(scan)] <= cEnd {
                            Self.unionRuns(parent, ci, scan)
                            scan &+= 1
                        }
                        ci &+= 1
                    }
                }
                py &-= 1
            }
        }

        if runCount == 0 {
            return []
        }

        let totalRuns = Int(runCount)
        var rootCount = 0
        let widthI32 = Int32(width)
        let heightI32 = Int32(height)

        for i in 0..<totalRuns {
            let r = Int(Self.findRoot(parent, Int32(i)))
            if r == i {
                compArea[i] = 0
                compSumX[i] = 0
                compSumY[i] = 0
                compMinX[i] = widthI32
                compMaxX[i] = -1
                compMinY[i] = heightI32
                compMaxY[i] = -1
                roots[rootCount] = Int32(i)
                rootCount &+= 1
            }
        }

        for i in 0..<totalRuns {
            let r = Int(Self.findRoot(parent, Int32(i)))
            let x0 = runStart[i]
            let x1 = runEnd[i]
            let y = runRow[i]
            let len = x1 &- x0 &+ 1

            compArea[r] &+= len
            compSumX[r] += Double(len) * (Double(x0 &+ x1) * 0.5)
            compSumY[r] += Double(len) * Double(y)
            if x0 < compMinX[r] { compMinX[r] = x0 }
            if x1 > compMaxX[r] { compMaxX[r] = x1 }
            if y < compMinY[r] { compMinY[r] = y }
            if y > compMaxY[r] { compMaxY[r] = y }
        }

        let invWidth = 1.0 / Double(width)
        let invHeight = 1.0 / Double(height)
        let minPixelsI32 = Int32(minPixels)

        @inline(__always)
        func makeBlob(_ r: Int) -> DetectedBlob {
            let area = Int(compArea[r])
            return DetectedBlob(
                x: (compSumX[r] / Double(area) + 0.5) * invWidth,
                y: (compSumY[r] / Double(area) + 0.5) * invHeight,
                area: area,
                minX: Double(compMinX[r]) * invWidth,
                minY: Double(compMinY[r]) * invHeight,
                maxX: Double(compMaxX[r] &+ 1) * invWidth,
                maxY: Double(compMaxY[r] &+ 1) * invHeight
            )
        }

        if maxBlobs == 1 {
            var bestRoot = -1
            var bestArea: Int32 = -1
            for i in 0..<rootCount {
                let r = Int(roots[i])
                let area = compArea[r]
                if area < minPixelsI32 { continue }
                if area > bestArea {
                    bestArea = area
                    bestRoot = r
                }
            }
            return bestRoot >= 0 ? [makeBlob(bestRoot)] : []
        }

        if maxBlobs == 2 {
            var best0Root = -1
            var best0Area: Int32 = -1
            var best1Root = -1
            var best1Area: Int32 = -1
            for i in 0..<rootCount {
                let r = Int(roots[i])
                let area = compArea[r]
                if area < minPixelsI32 { continue }
                if area > best0Area {
                    best1Area = best0Area
                    best1Root = best0Root
                    best0Area = area
                    best0Root = r
                } else if area > best1Area {
                    best1Area = area
                    best1Root = r
                }
            }
            if best0Root < 0 { return [] }
            if best1Root < 0 { return [makeBlob(best0Root)] }
            return [makeBlob(best0Root), makeBlob(best1Root)]
        }

        var blobs: [DetectedBlob] = []
        blobs.reserveCapacity(min(rootCount, maxBlobs))
        for i in 0..<rootCount {
            let r = Int(roots[i])
            if compArea[r] < minPixelsI32 { continue }
            let blob = makeBlob(r)
            var insertAt = blobs.count
            while insertAt > 0 && blob.area > blobs[insertAt - 1].area {
                insertAt -= 1
            }
            if insertAt < maxBlobs {
                if blobs.count == maxBlobs {
                    blobs.removeLast()
                }
                blobs.insert(blob, at: insertAt)
            }
        }
        return blobs
    }

    public func detect(
        rgba: UnsafeBufferPointer<UInt8>,
        width: Int,
        height: Int,
        calibration: CalibrationConfig,
        options: BlobDetectionOptions = BlobDetectionOptions()
    ) -> BlobDetectionResult {
        let start = ContinuousClock.now
        let stickRange = calibration.stick
        let footRange = calibration.foot

        if (stickRange == nil && footRange == nil) || width <= 0 || height <= 0 || rgba.count < width * height * 4 {
            if let mask = maskPtr, activeMaskCount > 0 {
                mask.initialize(repeating: 0, count: activeMaskCount)
            }
            return BlobDetectionResult(sticks: [], foot: nil, durationMs: elapsedMs(since: start))
        }

        ensureCapacity(width: width, height: height)
        let totalPixels = width * height
        activeMaskCount = totalPixels
        let mask = maskPtr!
        let src = rgba.baseAddress!

        let stickMinV = stickRange.map { $0.minValue * 255.0 } ?? 256.0
        let stickMinS = stickRange?.minSaturation ?? 2.0
        let stickHue = stickRange.map { normalizeHue($0.hueCenter) } ?? 0.0
        let stickTol = stickRange?.hueTolerance ?? 0.0

        let footMinV = footRange.map { $0.minValue * 255.0 } ?? 256.0
        let footMinS = footRange?.minSaturation ?? 2.0
        let footHue = footRange.map { normalizeHue($0.hueCenter) } ?? 0.0
        let footTol = footRange?.hueTolerance ?? 0.0

        let minV = min(stickMinV, footMinV)
        let minS = min(stickMinS, footMinS)
        let minVInt: Int32 = minV > 255.0 ? 256 : Int32(ceil(minV))

        minDeltaTable[0] = 256
        for m in 1...255 {
            if minS <= 0 {
                minDeltaTable[m] = 0
            } else if minS > 1 {
                minDeltaTable[m] = 256
            } else {
                var d = Int(ceil(minS * Double(m)))
                while d > 0 && Double(d - 1) / Double(m) >= minS { d -= 1 }
                while d <= m && Double(d) / Double(m) < minS { d += 1 }
                minDeltaTable[m] = Int32(d <= m ? d : 256)
            }
        }

        let hasStick = stickRange != nil
        let hasFoot = footRange != nil

        if hasStick && !hasFoot {
            var p = 0
            for i in 0..<totalPixels {
                let r = Int32(src[p])
                let g = Int32(src[p &+ 1])
                let b = Int32(src[p &+ 2])
                p &+= 4

                let maxC = r > g ? (r > b ? r : b) : (g > b ? g : b)
                if maxC < minVInt || maxC == 0 {
                    mask[i] = 0
                    continue
                }

                let minC = r < g ? (r < b ? r : b) : (g < b ? g : b)
                let delta = maxC &- minC
                if delta < minDeltaTable[Int(maxC)] {
                    mask[i] = 0
                    continue
                }

                var h = 0.0
                if delta > 0 {
                    if maxC == r {
                        h = 60.0 * (Double(g &- b) / Double(delta))
                    } else if maxC == g {
                        h = 60.0 * (Double(b &- r) / Double(delta) + 2.0)
                    } else {
                        h = 60.0 * (Double(r &- g) / Double(delta) + 4.0)
                    }
                    if h < 0 { h += 360.0 }
                }

                mask[i] = fastHueDistance(h, stickHue) <= stickTol ? 1 : 0
            }
        } else {
            let stickMinVInt: Int32 = stickMinV > 255.0 ? 256 : Int32(ceil(stickMinV))
            let footMinVInt: Int32 = footMinV > 255.0 ? 256 : Int32(ceil(footMinV))

            var p = 0
            for i in 0..<totalPixels {
                let r = Int32(src[p])
                let g = Int32(src[p &+ 1])
                let b = Int32(src[p &+ 2])
                p &+= 4

                let maxC = r > g ? (r > b ? r : b) : (g > b ? g : b)
                if maxC < minVInt || maxC == 0 {
                    mask[i] = 0
                    continue
                }

                let minC = r < g ? (r < b ? r : b) : (g < b ? g : b)
                let delta = maxC &- minC
                if delta < minDeltaTable[Int(maxC)] {
                    mask[i] = 0
                    continue
                }

                let s = Double(delta) / Double(maxC)
                var h = 0.0
                if delta > 0 {
                    if maxC == r {
                        h = 60.0 * (Double(g &- b) / Double(delta))
                    } else if maxC == g {
                        h = 60.0 * (Double(b &- r) / Double(delta) + 2.0)
                    } else {
                        h = 60.0 * (Double(r &- g) / Double(delta) + 4.0)
                    }
                    if h < 0 { h += 360.0 }
                }

                var stickDist = 999.0
                if hasStick && maxC >= stickMinVInt && s >= stickMinS {
                    let d = fastHueDistance(h, stickHue)
                    if d <= stickTol { stickDist = d }
                }

                var footDist = 999.0
                if hasFoot && maxC >= footMinVInt && s >= footMinS {
                    let d = fastHueDistance(h, footHue)
                    if d <= footTol { footDist = d }
                }

                if stickDist <= stickTol && footDist <= footTol {
                    mask[i] = stickDist <= footDist ? 1 : 2
                } else if stickDist <= stickTol {
                    mask[i] = 1
                } else if footDist <= footTol {
                    mask[i] = 2
                } else {
                    mask[i] = 0
                }
            }
        }

        let sticks = hasStick
            ? extractBlobs(
                targetMaskValue: 1,
                width: width,
                height: height,
                minPixels: options.minStickPixels,
                maxBlobs: 2
            )
            : []

        let footBlobs = hasFoot
            ? extractBlobs(
                targetMaskValue: 2,
                width: width,
                height: height,
                minPixels: options.minFootPixels,
                maxBlobs: 1
            )
            : []

        return BlobDetectionResult(
            sticks: sticks,
            foot: footBlobs.first,
            durationMs: elapsedMs(since: start)
        )
    }

    public func detect(
        rgba: [UInt8],
        width: Int,
        height: Int,
        calibration: CalibrationConfig,
        options: BlobDetectionOptions = BlobDetectionOptions()
    ) -> BlobDetectionResult {
        rgba.withUnsafeBufferPointer { buf in
            detect(rgba: buf, width: width, height: height, calibration: calibration, options: options)
        }
    }
}

@inline(__always)
private func elapsedMs(since start: ContinuousClock.Instant) -> Double {
    let duration = start.duration(to: .now)
    return Double(duration.components.seconds) * 1000.0
        + Double(duration.components.attoseconds) * 1e-15
}
