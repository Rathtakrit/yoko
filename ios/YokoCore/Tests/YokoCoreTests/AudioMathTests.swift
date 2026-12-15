import Testing
@testable import YokoCore

struct AudioMathTests {
    @Test func mapsNormalizedHitIntensityInto055To10() {
        #expect(abs(velocityToGain(0) - 0.55) < 1e-4)
        #expect(abs(velocityToGain(1) - 1.0) < 1e-4)
        #expect(abs(velocityToGain(2.5) - 1.0) < 1e-4)
        #expect(abs(velocityToGain(-0.4) - 0.55) < 1e-4)
        #expect(abs(velocityToGain(.nan) - 0.85) < 1e-4)
    }
}
