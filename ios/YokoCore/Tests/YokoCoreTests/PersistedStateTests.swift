import Foundation
import Testing
@testable import YokoCore

struct PersistedStateTests {
    @Test func roundTripsCalibrationKickSoundAndCustomZones() {
        var zones = ZoneLayout.default
        zones.kick = HitZone(id: .kick, label: "KICK", x: 0.2, y: 0.65, width: 0.6, height: 0.25)
        let state = PersistedState(
            calibration: CalibrationConfig(
                stick: ColorRange(
                    hueCenter: 122, hueTolerance: 20, minSaturation: 0.4, minValue: 0.3,
                    sampleHex: "#33ee44"
                ),
                foot: ColorRange(
                    hueCenter: 320, hueTolerance: 16, minSaturation: 0.42, minValue: 0.28,
                    sampleHex: "#ee22aa"
                )
            ),
            zones: zones,
            kick: KickConfig(mode: .shake, sensitivity: 8),
            soundEnabled: false
        )

        #expect(PersistedState.parse(state.encoded()) == state)
    }

    @Test func recoversFromCorruptJSON() {
        #expect(PersistedState.parse(Data("{not valid json".utf8)) == .defaults)
        #expect(PersistedState.parse(nil) == .defaults)
    }

    @Test func recoversFromPartialAndOutOfBoundsPayloads() {
        let json = """
            {
              "calibration": { "stick": { "hueCenter": "bad" } },
              "zones": { "hihat": { "x": 0.95, "y": 0.95, "width": 0.5, "height": 0.5 } },
              "kick": { "mode": "invalid-mode", "sensitivity": 99 }
            }
            """
        let recovered = PersistedState.parse(Data(json.utf8))

        #expect(recovered.calibration == .empty)
        #expect(abs(recovered.zones.hihat.x - 0.5) < 1e-4)
        #expect(abs(recovered.zones.hihat.y - 0.5) < 1e-4)
        #expect(recovered.zones.snare == ZoneLayout.default.snare)
        #expect(recovered.kick == KickConfig(mode: .stomp, sensitivity: 10))
        #expect(recovered.soundEnabled)
    }

    @Test func readsTheWebAppJSONShape() throws {
        let json = """
            {
              "version": 1,
              "calibration": {
                "stick": { "hueCenter": 365, "hueTolerance": 80, "minSaturation": 0.4,
                           "minValue": 0.3, "sampleHex": "not-hex" },
                "foot": null
              },
              "zones": {},
              "kick": { "mode": "color", "sensitivity": 3.6 },
              "soundEnabled": false
            }
            """
        let parsed = PersistedState.parse(Data(json.utf8))
        let stick = try #require(parsed.calibration.stick)

        #expect(abs(stick.hueCenter - 5) < 1e-9)
        #expect(stick.hueTolerance == 45)
        #expect(stick.sampleHex == "#ffffff")
        #expect(parsed.calibration.foot == nil)
        #expect(parsed.zones == .default)
        #expect(parsed.kick == KickConfig(mode: .color, sensitivity: 4))
        #expect(parsed.soundEnabled == false)
    }

    @Test func encodesMissingColorsAsNull() throws {
        let json = try #require(String(data: PersistedState.defaults.encoded(), encoding: .utf8))
        #expect(json.contains("\"stick\":null"))
        #expect(json.contains("\"foot\":null"))
    }
}
