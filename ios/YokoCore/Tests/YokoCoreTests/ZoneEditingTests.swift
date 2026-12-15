import Testing
@testable import YokoCore

struct ZoneEditingTests {
    let zones = ZoneLayout.default

    @Test func prefersCornerHandlesOverInteriorMoves() {
        let width = 400.0
        let height = 600.0
        let hihat = zones.hihat

        let corner = ZoneEditing.hitTest(
            x: hihat.x * width + 4, y: hihat.y * height + 4,
            stageWidth: width, stageHeight: height, zones: zones
        )
        #expect(corner?.zone == .hihat)
        #expect(corner?.mode == .nw)

        let body = ZoneEditing.hitTest(
            x: (hihat.x + hihat.width * 0.5) * width, y: (hihat.y + hihat.height * 0.5) * height,
            stageWidth: width, stageHeight: height, zones: zones
        )
        #expect(body?.zone == .hihat)
        #expect(body?.mode == .move)

        #expect(ZoneEditing.hitTest(x: 2, y: 2, stageWidth: width, stageHeight: height, zones: zones) == nil)
    }

    @Test func clampsMovesAndResizesToStageAndMinimumSize() {
        let snare = zones.snare

        let moved = ZoneEditing.applyDrag(to: snare, mode: .move, dx: 0.9, dy: -0.9)
        #expect(abs(moved.x - (1 - snare.width)) < 1e-4)
        #expect(moved.y == 0)

        let shrunk = ZoneEditing.applyDrag(to: snare, mode: .nw, dx: 0.9, dy: 0.9)
        #expect(abs(shrunk.width - 0.14) < 1e-4)
        #expect(abs(shrunk.height - 0.1) < 1e-4)
        #expect(abs((shrunk.x + shrunk.width) - (snare.x + snare.width)) < 1e-4)
        #expect(abs((shrunk.y + shrunk.height) - (snare.y + snare.height)) < 1e-4)
    }
}
