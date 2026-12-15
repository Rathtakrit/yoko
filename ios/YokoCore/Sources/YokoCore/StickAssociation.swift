// Stick and foot track association. Ported from src/core/stickAssociation.ts.

private let maxJumpDistance = 0.45
private let maxJumpDistSq = maxJumpDistance * maxJumpDistance

@inline(__always)
private func distSq(_ ax: Double, _ ay: Double, _ bx: Double, _ by: Double) -> Double {
    let dx = ax - bx
    let dy = ay - by
    return dx * dx + dy * dy
}

private func assignTrack(
    prev: TrackedMarker,
    blob: DetectedBlob,
    nowMs: Double,
    maxGapMs: Double
) -> TrackedMarker {
    let gapMs = prev.lastSeenMs.map { nowMs - $0 } ?? .infinity
    let jumpedTooFar = prev.lastSeenMs != nil && distSq(prev.x, prev.y, blob.x, blob.y) > maxJumpDistSq
    let hasContinuity = prev.lastSeenMs != nil && gapMs > 0 && gapMs <= maxGapMs && !jumpedTooFar
    let dtSec = hasContinuity ? gapMs / 1000.0 : 0.0

    return TrackedMarker(
        id: prev.id,
        role: prev.role,
        visible: true,
        x: blob.x,
        y: blob.y,
        prevX: hasContinuity ? prev.x : nil,
        prevY: hasContinuity ? prev.y : nil,
        vx: hasContinuity && dtSec > 0 ? (blob.x - prev.x) / dtSec : 0,
        vy: hasContinuity && dtSec > 0 ? (blob.y - prev.y) / dtSec : 0,
        area: blob.area,
        lastSeenMs: nowMs
    )
}

private func markLost(_ prev: TrackedMarker) -> TrackedMarker {
    var next = prev
    next.visible = false
    next.prevX = nil
    next.prevY = nil
    next.vx = 0
    next.vy = 0
    next.area = 0
    return next
}

public final class MarkerTrackManager {
    private var tracks: MarkerSet = .initial

    public init() {}

    public func reset() {
        tracks = .initial
    }

    public func update(
        _ detection: BlobDetectionResult,
        nowMs: Double,
        maxGapMs: Double = 120
    ) -> MarkerSet {
        let s0 = tracks.stick0
        let s1 = tracks.stick1
        let blobs = detection.sticks

        let nextS0: TrackedMarker
        let nextS1: TrackedMarker

        if blobs.count >= 2 {
            let b0 = blobs[0]
            let b1 = blobs[1]
            let s0Active = s0.lastSeenMs != nil
            let s1Active = s1.lastSeenMs != nil

            if s0Active && s1Active {
                let directCost = distSq(s0.x, s0.y, b0.x, b0.y) + distSq(s1.x, s1.y, b1.x, b1.y)
                let swappedCost = distSq(s0.x, s0.y, b1.x, b1.y) + distSq(s1.x, s1.y, b0.x, b0.y)
                if directCost <= swappedCost {
                    nextS0 = assignTrack(prev: s0, blob: b0, nowMs: nowMs, maxGapMs: maxGapMs)
                    nextS1 = assignTrack(prev: s1, blob: b1, nowMs: nowMs, maxGapMs: maxGapMs)
                } else {
                    nextS0 = assignTrack(prev: s0, blob: b1, nowMs: nowMs, maxGapMs: maxGapMs)
                    nextS1 = assignTrack(prev: s1, blob: b0, nowMs: nowMs, maxGapMs: maxGapMs)
                }
            } else if s0Active {
                let d0 = distSq(s0.x, s0.y, b0.x, b0.y)
                let d1 = distSq(s0.x, s0.y, b1.x, b1.y)
                if d0 <= d1 {
                    nextS0 = assignTrack(prev: s0, blob: b0, nowMs: nowMs, maxGapMs: maxGapMs)
                    nextS1 = assignTrack(prev: s1, blob: b1, nowMs: nowMs, maxGapMs: maxGapMs)
                } else {
                    nextS0 = assignTrack(prev: s0, blob: b1, nowMs: nowMs, maxGapMs: maxGapMs)
                    nextS1 = assignTrack(prev: s1, blob: b0, nowMs: nowMs, maxGapMs: maxGapMs)
                }
            } else if s1Active {
                let d0 = distSq(s1.x, s1.y, b0.x, b0.y)
                let d1 = distSq(s1.x, s1.y, b1.x, b1.y)
                if d0 <= d1 {
                    nextS1 = assignTrack(prev: s1, blob: b0, nowMs: nowMs, maxGapMs: maxGapMs)
                    nextS0 = assignTrack(prev: s0, blob: b1, nowMs: nowMs, maxGapMs: maxGapMs)
                } else {
                    nextS1 = assignTrack(prev: s1, blob: b1, nowMs: nowMs, maxGapMs: maxGapMs)
                    nextS0 = assignTrack(prev: s0, blob: b0, nowMs: nowMs, maxGapMs: maxGapMs)
                }
            } else {
                if b0.x <= b1.x {
                    nextS0 = assignTrack(prev: s0, blob: b0, nowMs: nowMs, maxGapMs: maxGapMs)
                    nextS1 = assignTrack(prev: s1, blob: b1, nowMs: nowMs, maxGapMs: maxGapMs)
                } else {
                    nextS0 = assignTrack(prev: s0, blob: b1, nowMs: nowMs, maxGapMs: maxGapMs)
                    nextS1 = assignTrack(prev: s1, blob: b0, nowMs: nowMs, maxGapMs: maxGapMs)
                }
            }
        } else if blobs.count == 1 {
            let b = blobs[0]
            let s0Active = s0.lastSeenMs != nil
            let s1Active = s1.lastSeenMs != nil

            if s0Active && s1Active {
                let d0 = distSq(s0.x, s0.y, b.x, b.y)
                let d1 = distSq(s1.x, s1.y, b.x, b.y)
                if d0 <= d1 {
                    nextS0 = assignTrack(prev: s0, blob: b, nowMs: nowMs, maxGapMs: maxGapMs)
                    nextS1 = markLost(s1)
                } else {
                    nextS0 = markLost(s0)
                    nextS1 = assignTrack(prev: s1, blob: b, nowMs: nowMs, maxGapMs: maxGapMs)
                }
            } else if s0Active {
                let d0 = distSq(s0.x, s0.y, b.x, b.y)
                if d0 > maxJumpDistSq {
                    nextS0 = markLost(s0)
                    nextS1 = assignTrack(prev: s1, blob: b, nowMs: nowMs, maxGapMs: maxGapMs)
                } else {
                    nextS0 = assignTrack(prev: s0, blob: b, nowMs: nowMs, maxGapMs: maxGapMs)
                    nextS1 = markLost(s1)
                }
            } else if s1Active {
                let d1 = distSq(s1.x, s1.y, b.x, b.y)
                if d1 > maxJumpDistSq {
                    nextS0 = assignTrack(prev: s0, blob: b, nowMs: nowMs, maxGapMs: maxGapMs)
                    nextS1 = markLost(s1)
                } else {
                    nextS0 = markLost(s0)
                    nextS1 = assignTrack(prev: s1, blob: b, nowMs: nowMs, maxGapMs: maxGapMs)
                }
            } else {
                nextS0 = assignTrack(prev: s0, blob: b, nowMs: nowMs, maxGapMs: maxGapMs)
                nextS1 = markLost(s1)
            }
        } else {
            nextS0 = markLost(s0)
            nextS1 = markLost(s1)
        }

        let prevFoot = tracks.foot
        let nextFoot = detection.foot.map {
            assignTrack(prev: prevFoot, blob: $0, nowMs: nowMs, maxGapMs: maxGapMs)
        } ?? markLost(prevFoot)

        tracks = MarkerSet(stick0: nextS0, stick1: nextS1, foot: nextFoot)
        return tracks
    }
}
