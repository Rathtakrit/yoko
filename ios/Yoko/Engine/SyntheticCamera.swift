import CoreGraphics
import CoreMedia
import CoreVideo
import Foundation
import Synchronization
import YokoCore

/// Generates 60 fps synthetic BGRA frames in raw front-camera sensor orientation (`1280x720`,
/// `.rotate90Clockwise`, unmirrored) alongside an upright unmirrored `CGImage` preview for
/// `StagePreviewView`. Used on the simulator or when launched with `-YokoSyntheticCamera YES`.
final class SyntheticCamera: FrameImageSource, @unchecked Sendable {
    typealias FrameHandler = @Sendable (CapturedVideoFrame) -> Void

    static let sensorWidth = 1280
    static let sensorHeight = 720
    static let uprightWidth = 720
    static let uprightHeight = 1280
    static let orientation: FrameOrientation = .rotate90Clockwise

    private static let holdDurationMs = 1500.0
    private static let eighthMs = 300.0
    private static let beatPairMs = 1200.0

    private let renderQueue = DispatchQueue(label: "com.rathtakrit.yoko.synthetic", qos: .userInteractive)
    private let deliveryQueue: DispatchQueue
    private let onFrame: FrameHandler
    private let stageSizeLock = Mutex(CGSize(width: 393, height: 852))
    private let previewImageLock = Mutex<CGImage?>(nil)
    private let inFlight = Atomic<Bool>(false)

    // Pre-rendered static room + seated player backgrounds (upright 720x1280 and sensor 1280x720).
    private let bgUpright: [UInt8]
    private let bgSensor: [UInt8]
    private let uprightBytesPerRow = uprightWidth * 4
    private let sensorBytesPerRow = sensorWidth * 4

    // Preallocated CGContext for fast native upright preview rendering and CVPixelBufferPool for safe encoder retention.
    private let uprightStorage: UnsafeMutablePointer<UInt8>
    private let uprightContext: CGContext?
    private let pixelBufferPool: CVPixelBufferPool?

    private var timer: DispatchSourceTimer?
    private var startedAtSec: Double = 0
    private var running = false

    init(deliveryQueue: DispatchQueue, onFrame: @escaping FrameHandler) {
        self.deliveryQueue = deliveryQueue
        self.onFrame = onFrame
        let upright = Self.renderStaticUprightBackground()
        self.bgUpright = upright
        self.bgSensor = Self.rotateUprightToSensor(upright)

        let uprightByteCount = Self.uprightWidth * Self.uprightHeight * 4
        let storage = UnsafeMutablePointer<UInt8>.allocate(capacity: uprightByteCount)
        upright.withUnsafeBufferPointer { buf in
            storage.initialize(from: buf.baseAddress!, count: uprightByteCount)
        }
        self.uprightStorage = storage
        self.uprightContext = CGColorSpace(name: CGColorSpace.sRGB).flatMap { space in
            CGContext(
                data: storage,
                width: Self.uprightWidth,
                height: Self.uprightHeight,
                bitsPerComponent: 8,
                bytesPerRow: Self.uprightWidth * 4,
                space: space,
                bitmapInfo: CGImageAlphaInfo.premultipliedFirst.rawValue | CGBitmapInfo.byteOrder32Little.rawValue
            )
        }
        self.pixelBufferPool = Self.createPixelBufferPool()
    }

    deinit {
        uprightStorage.deallocate()
    }

    func setStageSize(_ size: CGSize) {
        guard size.width > 0, size.height > 0 else { return }
        stageSizeLock.withLock { $0 = size }
    }

    func latestImage() -> CGImage? {
        previewImageLock.withLock { $0 }
    }

    func start() {
        renderQueue.async { [self] in
            guard !running else { return }
            running = true
            startedAtSec = EngineClock.now() / 1000.0
            inFlight.store(false, ordering: .relaxed)

            let source = DispatchSource.makeTimerSource(flags: .strict, queue: renderQueue)
            source.schedule(deadline: .now(), repeating: .nanoseconds(16_666_667), leeway: .milliseconds(1))
            source.setEventHandler { [weak self] in
                self?.produceFrameLocked()
            }
            timer = source
            source.resume()
        }
    }

    func stop() {
        renderQueue.async { [self] in
            running = false
            timer?.cancel()
            timer = nil
            previewImageLock.withLock { $0 = nil }
        }
    }

    // MARK: - Per-Frame Synthesis (renderQueue)

    private func produceFrameLocked() {
        guard running, let pool = pixelBufferPool else { return }
        guard inFlight.compareExchange(expected: false, desired: true, ordering: .acquiring).exchanged else {
            return
        }

        var nextBuffer: CVPixelBuffer?
        guard CVPixelBufferPoolCreatePixelBuffer(kCFAllocatorDefault, pool, &nextBuffer) == kCVReturnSuccess,
              let pixelBuffer = nextBuffer
        else {
            inFlight.store(false, ordering: .releasing)
            return
        }

        let nowMs = EngineClock.now()
        let nowSec = nowMs / 1000.0
        let elapsedMs = max(0.0, (nowSec - startedAtSec) * 1000.0)

        let stageSize = stageSizeLock.withLock { $0 }
        let crop = computeCoverCropRect(
            videoWidth: Double(Self.uprightWidth),
            videoHeight: Double(Self.uprightHeight),
            stageWidth: Double(stageSize.width),
            stageHeight: Double(stageSize.height)
        )

        let hihatX = 0.23
        let snareX = 0.56
        let hihatY: Double
        let snareY: Double
        let kickEdgeY: Double

        if elapsedMs < Self.holdDurationMs {
            hihatY = 0.30
            snareY = 0.38
            kickEdgeY = 0.74
        } else {
            let beatMs = elapsedMs - Self.holdDurationMs
            hihatY = Self.strokeY(
                tMs: beatMs,
                periodMs: Self.eighthMs,
                topY: 0.30,
                bottomY: 0.52,
                downStart: 0.05,
                downEnd: 0.25,
                liftStart: 0.28,
                liftEnd: 0.65
            )
            snareY = beatMs >= 600.0
                ? Self.strokeY(
                    tMs: beatMs - 600.0,
                    periodMs: Self.beatPairMs,
                    topY: 0.38,
                    bottomY: 0.59,
                    downStart: 0.01,
                    downEnd: 0.06,
                    liftStart: 0.08,
                    liftEnd: 0.22
                )
                : 0.38
            kickEdgeY = Self.stompEdgeY(tMs: beatMs, periodMs: Self.beatPairMs)
        }

        @inline(__always)
        func toUpright(_ nx: Double, _ ny: Double) -> (x: Double, y: Double) {
            (crop.sx + (1.0 - nx) * crop.sw, crop.sy + ny * crop.sh)
        }

        let tip0U = toUpright(hihatX, hihatY)
        let tip1U = toUpright(snareX, snareY)
        let grip0U = toUpright(0.36, 0.66)
        let grip1U = toUpright(0.72, 0.64)
        let legLeftU = toUpright(0.77, kickEdgeY).x
        let legRightU = toUpright(0.57, kickEdgeY).x
        let legTopU = toUpright(0.67, 0.67).y
        let legBottomU = toUpright(0.67, 0.91).y
        let legEdgeU = toUpright(0.67, kickEdgeY).y
        let tipRadius = max(14.0, crop.sw * 0.032)
        let edgeTransition = max(12.0, crop.sh * 0.025)

        // 1. Render raw sensor-orientation BGRA CVPixelBuffer (rotate90Clockwise inverse: sx = uy, sy = 720 - ux).
        CVPixelBufferLockBaseAddress(pixelBuffer, [])
        if let base = CVPixelBufferGetBaseAddress(pixelBuffer)?.assumingMemoryBound(to: UInt8.self) {
            let dstStride = CVPixelBufferGetBytesPerRow(pixelBuffer)
            bgSensor.withUnsafeBufferPointer { bg in
                let bgBase = bg.baseAddress!
                if dstStride == sensorBytesPerRow {
                    _ = memcpy(base, bgBase, sensorBytesPerRow * Self.sensorHeight)
                } else {
                    for y in 0..<Self.sensorHeight {
                        _ = memcpy(base.advanced(by: y * dstStride), bgBase.advanced(by: y * sensorBytesPerRow), sensorBytesPerRow)
                    }
                }
            }

            Self.drawLegInSensor(
                base: base,
                width: Self.sensorWidth,
                height: Self.sensorHeight,
                bytesPerRow: dstStride,
                sxMin: legTopU,
                sxMax: legBottomU,
                syMin: Double(Self.uprightWidth) - legRightU,
                syMax: Double(Self.uprightWidth) - legLeftU,
                edgeSX: legEdgeU,
                transition: edgeTransition
            )

            Self.drawSegmentBGRA(
                base: base, width: Self.sensorWidth, height: Self.sensorHeight, bytesPerRow: dstStride,
                x0: grip0U.y, y0: Double(Self.uprightWidth) - grip0U.x,
                x1: tip0U.y, y1: Double(Self.uprightWidth) - tip0U.x,
                halfWidth: 5.5, r: 108, g: 102, b: 96
            )
            Self.drawSegmentBGRA(
                base: base, width: Self.sensorWidth, height: Self.sensorHeight, bytesPerRow: dstStride,
                x0: grip1U.y, y0: Double(Self.uprightWidth) - grip1U.x,
                x1: tip1U.y, y1: Double(Self.uprightWidth) - tip1U.x,
                halfWidth: 5.5, r: 108, g: 102, b: 96
            )

            Self.drawCircleBGRA(
                base: base, width: Self.sensorWidth, height: Self.sensorHeight, bytesPerRow: dstStride,
                cx: tip0U.y, cy: Double(Self.uprightWidth) - tip0U.x,
                radius: tipRadius, r: 255, g: 122, b: 24
            )
            Self.drawCircleBGRA(
                base: base, width: Self.sensorWidth, height: Self.sensorHeight, bytesPerRow: dstStride,
                cx: tip1U.y, cy: Double(Self.uprightWidth) - tip1U.x,
                radius: tipRadius, r: 255, g: 122, b: 24
            )
        }
        CVPixelBufferUnlockBaseAddress(pixelBuffer, [])

        // 2. Render upright unmirrored preview CGImage using memcpy + native CoreGraphics primitives.
        bgUpright.withUnsafeBufferPointer { bg in
            _ = memcpy(uprightStorage, bg.baseAddress!, uprightBytesPerRow * Self.uprightHeight)
        }
        Self.drawLegInUpright(
            base: uprightStorage,
            width: Self.uprightWidth,
            height: Self.uprightHeight,
            bytesPerRow: uprightBytesPerRow,
            xMin: legLeftU,
            xMax: legRightU,
            yMin: legTopU,
            yMax: legBottomU,
            edgeY: legEdgeU,
            transition: edgeTransition
        )
        if let ctx = uprightContext {
            let h = Double(Self.uprightHeight)
            ctx.setStrokeColor(CGColor(srgbRed: 108.0 / 255.0, green: 102.0 / 255.0, blue: 96.0 / 255.0, alpha: 1))
            ctx.setLineWidth(11)
            ctx.setLineCap(.round)
            ctx.move(to: CGPoint(x: grip0U.x, y: h - grip0U.y))
            ctx.addLine(to: CGPoint(x: tip0U.x, y: h - tip0U.y))
            ctx.move(to: CGPoint(x: grip1U.x, y: h - grip1U.y))
            ctx.addLine(to: CGPoint(x: tip1U.x, y: h - tip1U.y))
            ctx.strokePath()

            ctx.setFillColor(CGColor(srgbRed: 1.0, green: 122.0 / 255.0, blue: 24.0 / 255.0, alpha: 1))
            ctx.fillEllipse(in: CGRect(
                x: tip0U.x - tipRadius, y: (h - tip0U.y) - tipRadius,
                width: tipRadius * 2, height: tipRadius * 2
            ))
            ctx.fillEllipse(in: CGRect(
                x: tip1U.x - tipRadius, y: (h - tip1U.y) - tipRadius,
                width: tipRadius * 2, height: tipRadius * 2
            ))

            if let image = ctx.makeImage() {
                previewImageLock.withLock { $0 = image }
            }
        }

        let pts = CMTime(seconds: nowSec, preferredTimescale: 1_000_000_000)
        let frame = CapturedVideoFrame(
            pixelBuffer: pixelBuffer,
            presentationTime: pts,
            timestampMs: nowMs,
            orientation: Self.orientation
        )

        deliveryQueue.async { [weak self] in
            guard let self else { return }
            self.onFrame(frame)
            self.inFlight.store(false, ordering: .releasing)
        }
    }

    // MARK: - Beat Curves

    private static func strokeY(
        tMs: Double,
        periodMs: Double,
        topY: Double,
        bottomY: Double,
        downStart: Double,
        downEnd: Double,
        liftStart: Double,
        liftEnd: Double
    ) -> Double {
        let phase = (tMs.truncatingRemainder(dividingBy: periodMs) + periodMs)
            .truncatingRemainder(dividingBy: periodMs) / periodMs
        if phase < downStart { return topY }
        if phase < downEnd {
            let u = (phase - downStart) / (downEnd - downStart)
            return topY + (bottomY - topY) * u
        }
        if phase < liftStart { return bottomY }
        if phase < liftEnd {
            let u = (phase - liftStart) / (liftEnd - liftStart)
            return bottomY - (bottomY - topY) * u
        }
        return topY
    }

    private static func stompEdgeY(tMs: Double, periodMs: Double) -> Double {
        let topEdge = 0.74
        let bottomEdge = 0.85
        let phase = (tMs.truncatingRemainder(dividingBy: periodMs) + periodMs)
            .truncatingRemainder(dividingBy: periodMs) / periodMs
        if phase < 0.05 {
            let u = phase / 0.05
            return topEdge + (bottomEdge - topEdge) * u
        }
        if phase < 0.30 { return bottomEdge }
        if phase < 0.55 {
            let u = (phase - 0.30) / 0.25
            return bottomEdge - (bottomEdge - topEdge) * u
        }
        return topEdge
    }

    // MARK: - Fast BGRA Drawing Primitives

    @inline(__always)
    private static func packBGRA(r: UInt8, g: UInt8, b: UInt8) -> UInt32 {
        UInt32(b) | (UInt32(g) << 8) | (UInt32(r) << 16) | 0xFF00_0000
    }

    private static func drawLegInUpright(
        base: UnsafeMutablePointer<UInt8>,
        width: Int,
        height: Int,
        bytesPerRow: Int,
        xMin: Double,
        xMax: Double,
        yMin: Double,
        yMax: Double,
        edgeY: Double,
        transition: Double
    ) {
        let ix0 = max(0, Int(floor(xMin)))
        let ix1 = min(width - 1, Int(ceil(xMax)))
        let iy0 = max(0, Int(floor(yMin)))
        let iy1 = min(height - 1, Int(ceil(yMax)))
        guard ix0 <= ix1, iy0 <= iy1 else { return }

        let span = ix1 - ix0 + 1
        let halfT = transition * 0.5
        for y in iy0...iy1 {
            let t = max(0.0, min(1.0, (Double(y) - (edgeY - halfT)) / transition))
            let luma = UInt8(max(0, min(255, Int((195.0 - t * 155.0).rounded()))))
            let pixel = packBGRA(r: luma, g: luma, b: luma)
            let row32 = UnsafeMutableRawPointer(base.advanced(by: y * bytesPerRow + ix0 * 4))
                .assumingMemoryBound(to: UInt32.self)
            row32.initialize(repeating: pixel, count: span)
        }
    }

    private static func drawLegInSensor(
        base: UnsafeMutablePointer<UInt8>,
        width: Int,
        height: Int,
        bytesPerRow: Int,
        sxMin: Double,
        sxMax: Double,
        syMin: Double,
        syMax: Double,
        edgeSX: Double,
        transition: Double
    ) {
        let ix0 = max(0, Int(floor(sxMin)))
        let ix1 = min(width - 1, Int(ceil(sxMax)))
        let iy0 = max(0, Int(floor(syMin)))
        let iy1 = min(height - 1, Int(ceil(syMax)))
        guard ix0 <= ix1, iy0 <= iy1 else { return }

        let span = ix1 - ix0 + 1
        let halfT = transition * 0.5
        var profile = [UInt32](repeating: 0, count: span)
        for i in 0..<span {
            let sx = Double(ix0 + i)
            let t = max(0.0, min(1.0, (sx - (edgeSX - halfT)) / transition))
            let luma = UInt8(max(0, min(255, Int((195.0 - t * 155.0).rounded()))))
            profile[i] = packBGRA(r: luma, g: luma, b: luma)
        }

        let copyBytes = span * 4
        profile.withUnsafeBytes { prof in
            let src = prof.baseAddress!
            for y in iy0...iy1 {
                _ = memcpy(base.advanced(by: y * bytesPerRow + ix0 * 4), src, copyBytes)
            }
        }
    }

    private static func drawCircleBGRA(
        base: UnsafeMutablePointer<UInt8>,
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
        let y0 = max(0, Int(floor(cy - radius)))
        let y1 = min(height - 1, Int(ceil(cy + radius)))
        guard y0 <= y1 else { return }

        let pixel = packBGRA(r: r, g: g, b: b)
        for y in y0...y1 {
            let dy = Double(y) + 0.5 - cy
            let rem = rSq - dy * dy
            if rem < 0 { continue }
            let halfSpan = sqrt(rem)
            let x0 = max(0, Int(ceil(cx - halfSpan - 0.5)))
            let x1 = min(width - 1, Int(floor(cx + halfSpan - 0.5)))
            guard x0 <= x1 else { continue }
            let row32 = UnsafeMutableRawPointer(base.advanced(by: y * bytesPerRow + x0 * 4))
                .assumingMemoryBound(to: UInt32.self)
            row32.initialize(repeating: pixel, count: x1 - x0 + 1)
        }
    }

    /// Draws a thick line segment by filling only the horizontal span covered by the segment on each row.
    private static func drawSegmentBGRA(
        base: UnsafeMutablePointer<UInt8>,
        width: Int,
        height: Int,
        bytesPerRow: Int,
        x0: Double,
        y0: Double,
        x1: Double,
        y1: Double,
        halfWidth: Double,
        r: UInt8,
        g: UInt8,
        b: UInt8
    ) {
        let minY = max(0, Int(floor(min(y0, y1) - halfWidth)))
        let maxY = min(height - 1, Int(ceil(max(y0, y1) + halfWidth)))
        guard minY <= maxY else { return }

        let dx = x1 - x0
        let dy = y1 - y0
        let len = hypot(dx, dy)
        guard len > 1e-6 else { return }

        let pixel = packBGRA(r: r, g: g, b: b)
        // Horizontal half-width of the band on each scanline.
        let horizPad = abs(dy) > 1e-3 ? halfWidth * (len / abs(dy)) : abs(dx) * 0.5 + halfWidth
        let segMinX = min(x0, x1) - halfWidth
        let segMaxX = max(x0, x1) + halfWidth

        for y in minY...maxY {
            let py = Double(y) + 0.5
            let centerX: Double
            if abs(dy) > 1e-3 {
                let t = max(0.0, min(1.0, (py - y0) / dy))
                centerX = x0 + t * dx
            } else {
                centerX = (x0 + x1) * 0.5
            }
            let rowX0 = max(0, Int(floor(max(segMinX, centerX - horizPad))))
            let rowX1 = min(width - 1, Int(ceil(min(segMaxX, centerX + horizPad))))
            guard rowX0 <= rowX1 else { continue }
            let row32 = UnsafeMutableRawPointer(base.advanced(by: y * bytesPerRow + rowX0 * 4))
                .assumingMemoryBound(to: UInt32.self)
            row32.initialize(repeating: pixel, count: rowX1 - rowX0 + 1)
        }
    }

    // MARK: - One-Time Background & Buffer Setup

    private static func renderStaticUprightBackground() -> [UInt8] {
        let w = uprightWidth
        let h = uprightHeight
        let stride = w * 4
        var buffer = [UInt8](repeating: 0, count: stride * h)

        buffer.withUnsafeMutableBytes { raw in
            guard let space = CGColorSpace(name: CGColorSpace.sRGB),
                  let ctx = CGContext(
                      data: raw.baseAddress,
                      width: w,
                      height: h,
                      bitsPerComponent: 8,
                      bytesPerRow: stride,
                      space: space,
                      bitmapInfo: CGImageAlphaInfo.premultipliedFirst.rawValue | CGBitmapInfo.byteOrder32Little.rawValue
                  )
            else { return }

            let colors = [
                CGColor(srgbRed: 0.21, green: 0.21, blue: 0.22, alpha: 1),
                CGColor(srgbRed: 0.08, green: 0.08, blue: 0.09, alpha: 1),
            ] as CFArray
            if let gradient = CGGradient(colorsSpace: space, colors: colors, locations: [0, 1]) {
                ctx.drawRadialGradient(
                    gradient,
                    startCenter: CGPoint(x: 360, y: 760), startRadius: 0,
                    endCenter: CGPoint(x: 360, y: 760), endRadius: 900,
                    options: [.drawsAfterEndLocation]
                )
            }

            ctx.setFillColor(CGColor(srgbRed: 0.29, green: 0.29, blue: 0.30, alpha: 1))
            ctx.fillEllipse(in: CGRect(x: 290, y: 980, width: 140, height: 170))
            ctx.addPath(CGPath(roundedRect: CGRect(x: 205, y: 560, width: 310, height: 420), cornerWidth: 90, cornerHeight: 90, transform: nil))
            ctx.fillPath()
            ctx.addPath(CGPath(roundedRect: CGRect(x: 170, y: 260, width: 380, height: 330), cornerWidth: 70, cornerHeight: 70, transform: nil))
            ctx.fillPath()
        }

        return buffer
    }

    private static func rotateUprightToSensor(_ upright: [UInt8]) -> [UInt8] {
        var sensor = [UInt8](repeating: 0, count: sensorWidth * sensorHeight * 4)
        for sy in 0..<sensorHeight {
            let ux = uprightWidth - 1 - sy
            let sRow = sy * sensorWidth
            for sx in 0..<sensorWidth {
                let uy = sx
                let srcIdx = (uy * uprightWidth + ux) * 4
                let dstIdx = (sRow + sx) * 4
                sensor[dstIdx] = upright[srcIdx]
                sensor[dstIdx + 1] = upright[srcIdx + 1]
                sensor[dstIdx + 2] = upright[srcIdx + 2]
                sensor[dstIdx + 3] = 255
            }
        }
        return sensor
    }

    private static func createPixelBufferPool() -> CVPixelBufferPool? {
        let poolAttrs: [CFString: Any] = [
            kCVPixelBufferPoolMinimumBufferCountKey: 4,
        ]
        let bufferAttrs: [CFString: Any] = [
            kCVPixelBufferPixelFormatTypeKey: kCVPixelFormatType_32BGRA,
            kCVPixelBufferWidthKey: sensorWidth,
            kCVPixelBufferHeightKey: sensorHeight,
            kCVPixelBufferCGImageCompatibilityKey: true,
            kCVPixelBufferCGBitmapContextCompatibilityKey: true,
            kCVPixelBufferIOSurfacePropertiesKey: [:] as [CFString: Any],
        ]
        var pool: CVPixelBufferPool?
        CVPixelBufferPoolCreate(kCFAllocatorDefault, poolAttrs as CFDictionary, bufferAttrs as CFDictionary, &pool)
        return pool
    }
}
