import Testing
@testable import YokoCore

struct HSVTests {
    @Test func convertsPrimaryAndGrayscaleRGBToHSVAccurately() {
        #expect(rgbToHsv(255, 0, 0) == HSVColor(h: 0, s: 1, v: 1))
        #expect(rgbToHsv(0, 255, 0) == HSVColor(h: 120, s: 1, v: 1))
        #expect(rgbToHsv(0, 0, 255) == HSVColor(h: 240, s: 1, v: 1))
        #expect(rgbToHsv(0, 0, 0) == HSVColor(h: 0, s: 0, v: 0))
        #expect(rgbToHsv(128, 128, 128).s == 0)
        #expect(rgbToHsv(255, 255, 255) == HSVColor(h: 0, s: 0, v: 1))
    }

    @Test func computesCircularHueDistanceIncludingWrapAround() {
        #expect(hueDistance(355, 5) == 10)
        #expect(hueDistance(5, 355) == 10)
        #expect(hueDistance(10, 190) == 180)
    }

    @Test func matchesRedWrapAroundColorsAroundHueCenterZero() {
        let redRange = ColorRange(
            hueCenter: 2,
            hueTolerance: 15,
            minSaturation: 0.4,
            minValue: 0.3,
            sampleHex: "#ef4444"
        )

        #expect(matchesColorRange(230, 30, 56, redRange) == true)
        #expect(matchesColorRange(240, 70, 30, redRange) == true)
        #expect(matchesColorRange(180, 175, 175, redRange) == false)
        #expect(matchesColorRange(40, 5, 5, redRange) == false)
        #expect(matchesColorRange(20, 220, 40, redRange) == false)
    }

    @Test func samplesColoredPatchIncludingRedWrapAroundHueAndBuildsValidThresholds() {
        let width = 20
        let height = 20
        var rgba = [UInt8](repeating: 0, count: width * height * 4)

        for y in 0..<height {
            for x in 0..<width {
                let idx = (y * width + x) * 4
                let even = (x + y) % 2 == 0
                rgba[idx] = 235
                rgba[idx + 1] = even ? 25 : 45
                rgba[idx + 2] = even ? 45 : 25
                rgba[idx + 3] = 255
            }
        }

        let sampled = sampleColorRangeFromPatch(rgba: rgba, width: width, height: height, nx: 0.5, ny: 0.5, radiusPx: 3, hueTolerance: 18)
        #expect(hueDistance(sampled.hueCenter, 0) < 5)
        #expect(sampled.hueTolerance == 18)
        #expect(sampled.minSaturation >= 0.18)
        #expect(sampled.minValue >= 0.16)
        #expect(sampled.sampleHex.wholeMatch(of: /#[0-9a-f]{6}/) != nil)

        let tuned = withHueTolerance(sampled, 60)
        #expect(tuned.hueTolerance == 45)
        #expect(rgbToHex(255, 16, 0) == "#ff1000")
    }

    @Test func jsRoundMatchesJavaScriptHalfTowardPositiveInfinity() {
        #expect(jsRound(0.5) == 1.0)
        #expect(jsRound(-0.5) == 0.0)
        #expect(jsRound(-1.5) == -1.0)
        #expect(jsRound(-1.51) == -2.0)
        #expect(jsRound(2.5) == 3.0)
    }
}
