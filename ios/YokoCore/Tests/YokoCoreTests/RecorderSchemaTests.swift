import Foundation
import Testing
@testable import YokoCore

struct RecorderSchemaTests {
    @Test func buildsConsistentFilenamesAndSyncedJSONExportPayloads() throws {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone.current
        let date = try #require(calendar.date(from: DateComponents(year: 2026, month: 12, day: 2, hour: 13, minute: 45, second: 9)))
        let filename = buildRecordingFilename(prefix: "yoko", date: date, ext: "mp4", calendar: calendar)
        #expect(filename == "yoko-20261202-134509.mp4")

        let builder = RecordingSessionBuilder()
        builder.start(
            startNowMs: 1000,
            metaInit: RecordingMetadataInit(
                buildVersion: "v0.2.0 (abc1234)",
                createdAtIso: "2026-12-02T06:45:09.000Z",
                scanResolution: RecordingDimensions(width: 160, height: 120),
                videoResolution: RecordingDimensions(width: 720, height: 1280),
                stageSize: RecordingDimensions(width: 390, height: 640),
                crop: RecordingCropRect(sx: 0, sy: 0, sw: 720, sh: 1280)
            ),
            calibration: CalibrationConfig(stick: nil, foot: nil),
            zones: .default,
            kick: KickConfig(mode: .stomp, sensitivity: 6)
        )

        builder.addFrame(
            nowMs: 1016.5,
            processMs: 0.55,
            markers: MarkerSet(
                stick0: TrackedMarker(
                    id: .stick0,
                    role: .stick,
                    visible: true,
                    x: 0.25,
                    y: 0.22,
                    prevX: 0.25,
                    prevY: 0.1,
                    vx: 0,
                    vy: 7.2,
                    area: 28,
                    lastSeenMs: 1016.5
                ),
                stick1: .empty(.stick1),
                foot: .empty(.foot)
            )
        )

        builder.addHit(HitEvent(
            id: 1,
            zone: .hihat,
            tracker: .stick0,
            timestampMs: 1016.5,
            x: 0.25,
            y: 0.22,
            vy: 7.2
        ))

        let exported = try builder.finish(endNowMs: 2000, mimeType: "video/mp4", videoFilename: "yoko-20261202-134509.mp4")
        #expect(exported.metadata.buildVersion == "v0.2.0 (abc1234)")
        #expect(exported.kick == KickConfig(mode: .stomp, sensitivity: 6))
        #expect(exported.metadata.durationMs == 1000)
        #expect(exported.metadata.frameCount == 1)
        #expect(exported.metadata.hitCount == 1)
        #expect(exported.metadata.avgFps == 1)
        #expect(exported.frames[0].tMs == 16.5)
        #expect(exported.hits[0].tMs == 16.5)
        #expect(exported.hits[0].zone == .hihat)

        // Verify JSON keys and null encoding match the web app schema key-for-key.
        let data = try JSONEncoder().encode(exported)
        let root = try #require(JSONSerialization.jsonObject(with: data) as? [String: Any])
        #expect(Set(root.keys) == ["metadata", "calibration", "kick", "zones", "frames", "hits"])

        let meta = try #require(root["metadata"] as? [String: Any])
        #expect(Set(meta.keys) == [
            "version", "buildVersion", "createdAtIso", "videoFilename", "mimeType",
            "mirrored", "scanResolution", "videoResolution", "stageSize", "crop",
            "durationMs", "frameCount", "hitCount", "avgFps",
        ])
        #expect(meta["version"] as? Int == 1)
        #expect(meta["mirrored"] as? Bool == true)

        let cal = try #require(root["calibration"] as? [String: Any])
        #expect(cal["stick"] is NSNull)
        #expect(cal["foot"] is NSNull)

        let frames = try #require(root["frames"] as? [[String: Any]])
        let firstFrame = try #require(frames.first)
        #expect(Set(firstFrame.keys) == ["index", "tMs", "processMs", "sticks", "foot"])
        let sticks = try #require(firstFrame["sticks"] as? [[String: Any]])
        #expect(sticks.count == 2)
        #expect(sticks[0]["id"] as? String == "stick-0")
        #expect(sticks[1]["id"] as? String == "stick-1")
    }

    @Test func roundsNegativeHalvesLikeJavaScriptMathRound() throws {
        let builder = RecordingSessionBuilder()
        builder.start(
            startNowMs: 0,
            metaInit: RecordingMetadataInit(
                createdAtIso: "2026-12-02T00:00:00.000Z",
                scanResolution: RecordingDimensions(width: 160, height: 120),
                videoResolution: RecordingDimensions(width: 720, height: 1280),
                stageSize: RecordingDimensions(width: 390, height: 640),
                crop: RecordingCropRect(sx: 0, sy: 0, sw: 720, sh: 1280)
            ),
            calibration: .empty,
            zones: .default
        )

        var markers = MarkerSet.initial
        markers.stick0.visible = true
        // -0.00005 * 10000 = -0.5 -> Math.round(-0.5) === 0 (not -1)
        // -0.00015 * 10000 = -1.5 -> Math.round(-1.5) === -1 (not -2)
        markers.stick0.vx = -0.00005
        markers.stick0.vy = -0.00015
        builder.addFrame(nowMs: 16, processMs: 0.1, markers: markers)

        let exported = try builder.finish(endNowMs: 100, mimeType: "video/mp4", videoFilename: "test.mp4")
        #expect(exported.frames[0].sticks[0].vx == 0.0)
        #expect(exported.frames[0].sticks[0].vy == -0.0001)
    }
}
