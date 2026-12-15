import Foundation

// Cover-crop geometry. Ported from src/app/camera.ts.

public enum ScanConstants {
    public static let width = 160
    public static let height = 120
}

public struct CoverCropRect: Codable, Equatable, Sendable {
    public var sx: Double
    public var sy: Double
    public var sw: Double
    public var sh: Double

    public init(sx: Double, sy: Double, sw: Double, sh: Double) {
        self.sx = sx
        self.sy = sy
        self.sw = sw
        self.sh = sh
    }
}

/// Computes the source rectangle inside the upright camera video frame that matches
/// CSS `object-fit: cover` inside the visible stage container.
public func computeCoverCropRect(
    videoWidth: Double,
    videoHeight: Double,
    stageWidth: Double,
    stageHeight: Double
) -> CoverCropRect {
    if videoWidth <= 0 || videoHeight <= 0 || stageWidth <= 0 || stageHeight <= 0 {
        return CoverCropRect(
            sx: 0,
            sy: 0,
            sw: max(1, videoWidth),
            sh: max(1, videoHeight)
        )
    }

    let videoAspect = videoWidth / videoHeight
    let stageAspect = stageWidth / stageHeight

    if videoAspect > stageAspect {
        let sw = videoHeight * stageAspect
        let sx = (videoWidth - sw) * 0.5
        return CoverCropRect(sx: sx, sy: 0, sw: sw, sh: videoHeight)
    }

    let sh = videoWidth / stageAspect
    let sy = (videoHeight - sh) * 0.5
    return CoverCropRect(sx: 0, sy: sy, sw: videoWidth, sh: sh)
}
