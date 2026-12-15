import SwiftUI
import YokoCore

struct StageOverlay: View {
    let model: StudioModel
    let frame: FrameSnapshot
    let now: Double
    let reduceMotion: Bool

    @State private var drag: (initial: HitZone, mode: ZoneDragMode)?
    @GestureState private var dragging = false

    var body: some View {
        let zones = model.zones
        let editing = model.mode == .zones
        let kick = model.kick.mode
        let calibration = model.calibration
        let flashes = model.zoneFlashMs
        let reticle = model.pickReticle
        let active = drag?.initial.id

        GeometryReader { geometry in
            Canvas { context, size in
                for id in ZoneID.allCases {
                    drawZone(zones[id], in: context, size: size, editing: editing, active: id == active,
                             kick: kick, calibrated: calibration.stick != nil,
                             elapsed: now - (flashes[id] ?? -.infinity))
                }
                for id in ColorTrackerID.allCases where id != .foot || kick == .color {
                    let marker = frame.markers[id]
                    if marker.lastSeenMs != nil, let range = calibration[id.role] {
                        drawMarker(marker, color: Color(sample: range.sampleHex), in: context, size: size)
                    }
                }
                if let reticle {
                    let progress = (now - reticle.startedAtMs) / 450
                    if (0..<1).contains(progress) {
                        let ring = circle(reticle.x * size.width, reticle.y * size.height,
                                          radius: reduceMotion ? 18 : 10 + progress * 22)
                        context.stroke(ring, with: .color(Color(sample: reticle.hex).opacity(1 - progress)), lineWidth: 3)
                    }
                }
            }
            .contentShape(Rectangle())
            .gesture(zoneDrag(in: geometry.size), isEnabled: editing)
            .onTapGesture { location in
                let size = geometry.size
                guard size.width > 0, size.height > 0 else { return }
                let point = CGPoint(x: min(1, max(0, location.x / size.width)),
                                    y: min(1, max(0, location.y / size.height)))
                Task { await model.tapStage(at: point) }
            }
            .onChange(of: dragging) {
                if !dragging, drag != nil {
                    model.commitZones(model.zones)
                    drag = nil
                }
            }
            .accessibilityLabel("Drum zones and tracked sticks")
            .accessibilityAddTraits(editing || model.activeColorRole != nil ? .allowsDirectInteraction : [])
        }
    }

    private func zoneDrag(in size: CGSize) -> some Gesture {
        DragGesture(minimumDistance: 0)
            .updating($dragging) { _, state, _ in state = true }
            .onChanged { value in
                if drag == nil {
                    guard let hit = ZoneEditing.hitTest(
                        x: value.startLocation.x, y: value.startLocation.y,
                        stageWidth: size.width, stageHeight: size.height, zones: model.zones
                    ) else { return }
                    drag = (model.zones[hit.zone], hit.mode)
                }
                guard let drag else { return }
                var layout = model.zones
                layout[drag.initial.id] = ZoneEditing.applyDrag(
                    to: drag.initial, mode: drag.mode,
                    dx: value.translation.width / size.width, dy: value.translation.height / size.height
                )
                model.updateZones(layout)
            }
    }

    private func drawZone(_ zone: HitZone, in context: GraphicsContext, size: CGSize,
                          editing: Bool, active: Bool, kick: KickMode, calibrated: Bool, elapsed: Double) {
        let rect = CGRect(x: zone.x * size.width, y: zone.y * size.height,
                          width: zone.width * size.width, height: zone.height * size.height)
        let color = zone.id.color
        let flash = editing || elapsed < 0 ? 0 : pow(max(0, 1 - elapsed / 220), 2)
        let accent = flash > 0.35 ? Color.white : color
        let outline = Path(roundedRect: rect, cornerRadius: editing ? 4 : 12)
        context.fill(outline, with: .color(color.opacity((active ? 0.24 : 0.08) + flash * 0.52)))
        var stroke = StrokeStyle(lineWidth: active ? 5 : 3.5, dash: editing && !active ? [6, 4] : [])
        context.stroke(outline, with: .color(.black.opacity(0.53)), style: stroke)
        stroke.lineWidth -= 1.75
        context.stroke(outline, with: .color(accent), style: stroke)

        let fontSize: CGFloat = rect.width < 79 ? 10 : 12
        let text = context.resolve(Text(zone.label).font(.system(size: fontSize, weight: .heavy)).foregroundStyle(Color.ink))
        let width = min(rect.width - 4, ceil(text.measure(in: size).width) + 16)
        let height = fontSize + 9
        let y = editing ? rect.midY : max(11, rect.minY)
        // Leave the center of a calibrated stick's strike path clear.
        var x = rect.midX
        if calibrated && !editing && zone.id != .kick {
            let offset = max(0, (rect.width - width) / 2 + 20)
            x += rect.midX < size.width / 2 ? -offset : offset
            x = min(size.width - width / 2 - 3, max(width / 2 + 3, x))
        }
        let label = CGRect(x: x - width / 2, y: y - height / 2, width: width, height: height)
        let badge = Path(roundedRect: label, cornerRadius: 6)
        context.fill(badge, with: .color(accent))
        context.stroke(badge, with: .color(.black.opacity(0.53)))
        context.draw(text, at: CGPoint(x: x, y: y))

        if editing {
            for x in [rect.minX, rect.maxX] {
                for y in [rect.minY, rect.maxY] {
                    let handle = circle(x, y, radius: 6)
                    context.fill(handle, with: .color(color))
                    context.stroke(handle, with: .color(.ink), lineWidth: 2)
                }
            }
        } else if zone.id == .kick, kick != .color, rect.height >= 31, rect.width > 30 {
            drawMeter(kick, rect: rect, in: context)
        }
    }

    private func drawMeter(_ mode: KickMode, rect: CGRect, in context: GraphicsContext) {
        let showMode = min(rect.width, rect.height) >= 54
        let width = min(rect.width - 12, 94)
        let height: CGFloat = showMode ? 24 : 7
        let box = CGRect(x: rect.midX - width / 2, y: rect.maxY - height - 5, width: width, height: height)
        context.fill(Path(roundedRect: box, cornerRadius: 5), with: .color(.hud))
        if showMode {
            let label = Text(mode.rawValue.uppercased()).font(.system(size: 10, weight: .bold)).foregroundStyle(.white)
            context.draw(label, at: CGPoint(x: box.midX, y: box.minY + 8))
        }
        let y = box.maxY - (showMode ? 5 : 3.5)
        func track(_ fraction: Double) -> Path {
            Path(roundedRect: CGRect(x: box.minX + 5, y: y - 1.5, width: (width - 10) * fraction, height: 3),
                 cornerRadius: 1.5)
        }
        context.fill(track(1), with: .color(.white.opacity(0.27)))
        if frame.kickMotionLevel > 0 {
            context.fill(track(min(1, frame.kickMotionLevel)), with: .color(ZoneID.kick.color))
        }
    }

    private func drawMarker(_ marker: TrackedMarker, color: Color, in context: GraphicsContext, size: CGSize) {
        let x = marker.x * size.width
        let y = marker.y * size.height
        if marker.visible {
            context.fill(circle(x, y, radius: 12), with: .color(color.opacity(0.27)))
            let dot = circle(x, y, radius: 6.5)
            context.fill(dot, with: .color(color))
            context.stroke(dot, with: .color(.white), lineWidth: 2)
            let label = Text(marker.role == .stick ? "S" : "F").font(.system(size: 10, weight: .bold)).foregroundStyle(.white)
            context.draw(label, at: CGPoint(x: x, y: y - 13), anchor: .bottom)
        } else {
            context.stroke(circle(x, y, radius: 8.5), with: .color(color.opacity(0.45)),
                           style: StrokeStyle(lineWidth: 2, dash: [4, 4]))
        }
    }

    private func circle(_ x: CGFloat, _ y: CGFloat, radius: CGFloat) -> Path {
        Path(ellipseIn: CGRect(x: x - radius, y: y - radius, width: radius * 2, height: radius * 2))
    }
}
