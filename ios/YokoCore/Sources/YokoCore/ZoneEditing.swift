// Hit-zone drag geometry. Ported from src/app/zonesEditor.ts.

public enum ZoneDragMode: String, Sendable {
    case move, nw, ne, sw, se
}

public enum ZoneEditing {
    /// Touch radius around a corner handle, in points.
    public static let handleRadius: Double = 24
    public static let minWidth: Double = 0.14
    public static let minHeight: Double = 0.1

    /// Front-to-back order for touches: the kick sits on top, then snare, then hi-hat.
    static let hitTestOrder: [ZoneID] = [.kick, .snare, .hihat]

    /// Finds the zone and drag mode under a point given in stage points.
    /// Corner handles win over zone bodies so small zones stay resizable.
    public static func hitTest(
        x px: Double,
        y py: Double,
        stageWidth width: Double,
        stageHeight height: Double,
        zones: ZoneLayout
    ) -> (zone: ZoneID, mode: ZoneDragMode)? {
        guard width > 0, height > 0 else { return nil }
        let radiusSq = handleRadius * handleRadius

        for id in hitTestOrder {
            let z = zones[id]
            let left = z.x * width
            let right = (z.x + z.width) * width
            let top = z.y * height
            let bottom = (z.y + z.height) * height
            let corners: [(ZoneDragMode, Double, Double)] = [
                (.nw, left, top),
                (.ne, right, top),
                (.sw, left, bottom),
                (.se, right, bottom),
            ]

            var best: ZoneDragMode?
            var bestDistSq = radiusSq
            for (mode, cx, cy) in corners {
                let dx = px - cx
                let dy = py - cy
                let distSq = dx * dx + dy * dy
                if distSq <= bestDistSq {
                    bestDistSq = distSq
                    best = mode
                }
            }
            if let best { return (id, best) }
        }

        for id in hitTestOrder {
            let z = zones[id]
            let left = z.x * width
            let right = (z.x + z.width) * width
            let top = z.y * height
            let bottom = (z.y + z.height) * height
            if px >= left, px <= right, py >= top, py <= bottom {
                return (id, .move)
            }
        }

        return nil
    }

    /// Applies a drag delta, given as a fraction of the stage size, to the zone as it was when the drag began.
    public static func applyDrag(
        to initial: HitZone,
        mode: ZoneDragMode,
        dx: Double,
        dy: Double
    ) -> HitZone {
        var zone = initial
        if mode == .move {
            zone.x = clamp(initial.x + dx, 0, 1 - initial.width)
            zone.y = clamp(initial.y + dy, 0, 1 - initial.height)
            return zone
        }

        var left = initial.x
        var right = initial.x + initial.width
        var top = initial.y
        var bottom = initial.y + initial.height

        if mode == .nw || mode == .sw {
            left = clamp(initial.x + dx, 0, right - minWidth)
        }
        if mode == .ne || mode == .se {
            right = clamp(initial.x + initial.width + dx, left + minWidth, 1)
        }
        if mode == .nw || mode == .ne {
            top = clamp(initial.y + dy, 0, bottom - minHeight)
        }
        if mode == .sw || mode == .se {
            bottom = clamp(initial.y + initial.height + dy, top + minHeight, 1)
        }

        zone.x = left
        zone.y = top
        zone.width = right - left
        zone.height = bottom - top
        return zone
    }
}
