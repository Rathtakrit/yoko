import Testing
@testable import YokoCore

struct CameraMathTests {
    @Test func cropsHorizontallyWhenVideoIsWiderThanPortraitStage() {
        let rect = computeCoverCropRect(videoWidth: 1280, videoHeight: 720, stageWidth: 390, stageHeight: 640)
        #expect(rect.sy == 0)
        #expect(rect.sh == 720)
        #expect(abs(rect.sw - 720 * (390.0 / 640.0)) < 0.005)
        #expect(abs(rect.sx - (1280 - rect.sw) * 0.5) < 0.005)
    }

    @Test func cropsVerticallyWhenVideoIsTallerThanStage() {
        let rect = computeCoverCropRect(videoWidth: 720, videoHeight: 1280, stageWidth: 640, stageHeight: 480)
        #expect(rect.sx == 0)
        #expect(rect.sw == 720)
        #expect(abs(rect.sh - 720 / (640.0 / 480.0)) < 0.005)
        #expect(abs(rect.sy - (1280 - rect.sh) * 0.5) < 0.005)
    }

    @Test func returnsFullFrameWhenAspectsMatch() {
        let rect = computeCoverCropRect(videoWidth: 640, videoHeight: 480, stageWidth: 320, stageHeight: 240)
        #expect(rect == CoverCropRect(sx: 0, sy: 0, sw: 640, sh: 480))
    }
}
