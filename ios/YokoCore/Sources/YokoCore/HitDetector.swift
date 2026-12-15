// Stick and color-foot velocity hit detection. Ported from src/core/hitDetector.ts.

public struct HitProcessOptions: Equatable, Sendable {
    public var enableColorKick: Bool

    public init(enableColorKick: Bool = true) {
        self.enableColorKick = enableColorKick
    }
}

@inline(__always)
public func pointInZone(x: Double, y: Double, zone: HitZone) -> Bool {
    x >= zone.x && x <= zone.x + zone.width && y >= zone.y && y <= zone.y + zone.height
}

/// Liang-Barsky slab intersection test between a segment and an axis-aligned HitZone.
@inline(__always)
public func segmentIntersectsZone(
    x0: Double,
    y0: Double,
    x1: Double,
    y1: Double,
    zone: HitZone
) -> Bool {
    let dx = x1 - x0
    let dy = y1 - y0
    let xMin = zone.x
    let xMax = zone.x + zone.width
    let yMin = zone.y
    let yMax = zone.y + zone.height

    var tMin = 0.0
    var tMax = 1.0

    @inline(__always)
    func clip(_ p: Double, _ q: Double) -> Bool {
        if p == 0 {
            return q >= 0
        }
        let r = q / p
        if p < 0 {
            if r > tMax { return false }
            if r > tMin { tMin = r }
        } else {
            if r < tMin { return false }
            if r < tMax { tMax = r }
        }
        return true
    }

    guard clip(-dx, x0 - xMin),
          clip(dx, xMax - x0),
          clip(-dy, y0 - yMin),
          clip(dy, yMax - y0)
    else { return false }

    return tMin <= tMax
}

public final class HitDetector {
    private let config: DetectorConfig
    private var lastHihatHitMs = -Double.infinity
    private var lastSnareHitMs = -Double.infinity
    private var lastKickHitMs = -Double.infinity

    private var stick0HihatArmed = true
    private var stick0SnareArmed = true
    private var stick1HihatArmed = true
    private var stick1SnareArmed = true
    private var footKickArmed = true

    private var nextHitId = 1

    public init(config: DetectorConfig = .default) {
        self.config = config
    }

    public func reset() {
        lastHihatHitMs = -Double.infinity
        lastSnareHitMs = -Double.infinity
        lastKickHitMs = -Double.infinity
        stick0HihatArmed = true
        stick0SnareArmed = true
        stick1HihatArmed = true
        stick1SnareArmed = true
        footKickArmed = true
        nextHitId = 1
    }

    public func process(
        markers: MarkerSet,
        zones: ZoneLayout,
        nowMs: Double,
        options: HitProcessOptions = HitProcessOptions()
    ) -> [HitEvent] {
        var hits: [HitEvent] = []

        checkStick(marker: markers.stick0, tracker: .stick0, zone: zones.hihat, lastHitMs: &lastHihatHitMs, armed: &stick0HihatArmed, nowMs: nowMs, hits: &hits)
        checkStick(marker: markers.stick0, tracker: .stick0, zone: zones.snare, lastHitMs: &lastSnareHitMs, armed: &stick0SnareArmed, nowMs: nowMs, hits: &hits)
        checkStick(marker: markers.stick1, tracker: .stick1, zone: zones.hihat, lastHitMs: &lastHihatHitMs, armed: &stick1HihatArmed, nowMs: nowMs, hits: &hits)
        checkStick(marker: markers.stick1, tracker: .stick1, zone: zones.snare, lastHitMs: &lastSnareHitMs, armed: &stick1SnareArmed, nowMs: nowMs, hits: &hits)

        if options.enableColorKick {
            checkPair(
                marker: markers.foot,
                tracker: .foot,
                zone: zones.kick,
                velocityThreshold: config.kickVelocityThreshold,
                cooldownMs: config.kickCooldownMs,
                rearmUpwardVy: config.kickRearmUpwardVy,
                lastHitMs: &lastKickHitMs,
                armed: &footKickArmed,
                nowMs: nowMs,
                hits: &hits
            )
        }

        return hits
    }

    @inline(__always)
    private func checkStick(
        marker: TrackedMarker,
        tracker: TrackerID,
        zone: HitZone,
        lastHitMs: inout Double,
        armed: inout Bool,
        nowMs: Double,
        hits: inout [HitEvent]
    ) {
        checkPair(
            marker: marker,
            tracker: tracker,
            zone: zone,
            velocityThreshold: config.stickVelocityThreshold,
            cooldownMs: config.stickCooldownMs,
            rearmUpwardVy: config.stickRearmUpwardVy,
            lastHitMs: &lastHitMs,
            armed: &armed,
            nowMs: nowMs,
            hits: &hits
        )
    }

    @inline(__always)
    private func checkPair(
        marker: TrackedMarker,
        tracker: TrackerID,
        zone: HitZone,
        velocityThreshold: Double,
        cooldownMs: Double,
        rearmUpwardVy: Double,
        lastHitMs: inout Double,
        armed: inout Bool,
        nowMs: Double,
        hits: inout [HitEvent]
    ) {
        let inZone = marker.visible && pointInZone(x: marker.x, y: marker.y, zone: zone)
        let enteredOrCrossed: Bool
        if inZone {
            enteredOrCrossed = true
        } else if marker.visible,
                  let prevX = marker.prevX,
                  let prevY = marker.prevY,
                  marker.vy > 0 {
            enteredOrCrossed = segmentIntersectsZone(
                x0: prevX, y0: prevY, x1: marker.x, y1: marker.y, zone: zone
            )
        } else {
            enteredOrCrossed = false
        }

        var justHit = false
        if marker.visible,
           armed,
           enteredOrCrossed,
           marker.vy >= velocityThreshold,
           nowMs - lastHitMs >= cooldownMs {
            hits.append(HitEvent(
                id: nextHitId,
                zone: zone.id,
                tracker: tracker,
                timestampMs: nowMs,
                x: marker.x,
                y: marker.y,
                vy: marker.vy
            ))
            nextHitId += 1
            lastHitMs = nowMs
            armed = false
            justHit = true
        }

        if !justHit {
            if !marker.visible || !inZone || marker.vy <= -rearmUpwardVy {
                armed = true
            }
        }
    }
}
