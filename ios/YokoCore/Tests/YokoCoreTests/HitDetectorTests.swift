import Testing
@testable import YokoCore

private let testZones = ZoneLayout(
    hihat: HitZone(id: .hihat, label: "HI-HAT", x: 0.06, y: 0.14, width: 0.4, height: 0.26),
    snare: HitZone(id: .snare, label: "SNARE", x: 0.54, y: 0.14, width: 0.4, height: 0.26),
    kick: HitZone(id: .kick, label: "KICK", x: 0.26, y: 0.64, width: 0.48, height: 0.24)
)

private func stepTrackingAndHits(
    tracks: MarkerTrackManager,
    detector: HitDetector,
    detection: BlobDetectionResult,
    nowMs: Double
) -> [HitEvent] {
    let markers = tracks.update(detection, nowMs: nowMs)
    return detector.process(markers: markers, zones: testZones, nowMs: nowMs)
}

struct HitDetectorTests {
    @Test func registersHiHatSnareAndKickDownwardStrikesAndPreventsCooldownDoubleTriggers() {
        let tracks = MarkerTrackManager()
        let detector = HitDetector()

        var hits = stepTrackingAndHits(
            tracks: tracks,
            detector: detector,
            detection: BlobDetectionResult(
                sticks: [DetectedBlob(x: 0.25, y: 0.08, area: 30, minX: 0.23, minY: 0.06, maxX: 0.27, maxY: 0.1)],
                foot: DetectedBlob(x: 0.5, y: 0.56, area: 40, minX: 0.48, minY: 0.54, maxX: 0.52, maxY: 0.58),
                durationMs: 0.4
            ),
            nowMs: 100
        )
        #expect(hits.isEmpty)

        hits = stepTrackingAndHits(
            tracks: tracks,
            detector: detector,
            detection: BlobDetectionResult(
                sticks: [DetectedBlob(x: 0.25, y: 0.25, area: 30, minX: 0.23, minY: 0.23, maxX: 0.27, maxY: 0.27)],
                foot: DetectedBlob(x: 0.5, y: 0.7, area: 40, minX: 0.48, minY: 0.68, maxX: 0.52, maxY: 0.72),
                durationMs: 0.4
            ),
            nowMs: 116
        )
        #expect(hits.map(\.zone) == [.hihat, .kick])

        _ = stepTrackingAndHits(
            tracks: tracks,
            detector: detector,
            detection: BlobDetectionResult(
                sticks: [DetectedBlob(x: 0.25, y: 0.22, area: 30, minX: 0.23, minY: 0.2, maxX: 0.27, maxY: 0.24)],
                foot: DetectedBlob(x: 0.5, y: 0.68, area: 40, minX: 0.48, minY: 0.66, maxX: 0.52, maxY: 0.7),
                durationMs: 0.4
            ),
            nowMs: 132
        )
        hits = stepTrackingAndHits(
            tracks: tracks,
            detector: detector,
            detection: BlobDetectionResult(
                sticks: [DetectedBlob(x: 0.25, y: 0.29, area: 30, minX: 0.23, minY: 0.27, maxX: 0.27, maxY: 0.31)],
                foot: DetectedBlob(x: 0.5, y: 0.74, area: 40, minX: 0.48, minY: 0.72, maxX: 0.52, maxY: 0.76),
                durationMs: 0.4
            ),
            nowMs: 148
        )
        #expect(hits.isEmpty)
    }

    @Test func ignoresUpwardMovementWrongRoleZonesAndSlowDownwardDriftWithoutRearming() {
        let tracks = MarkerTrackManager()
        let detector = HitDetector()

        _ = stepTrackingAndHits(
            tracks: tracks,
            detector: detector,
            detection: BlobDetectionResult(
                sticks: [DetectedBlob(x: 0.25, y: 0.3, area: 25, minX: 0.24, minY: 0.28, maxX: 0.26, maxY: 0.32)],
                foot: DetectedBlob(x: 0.74, y: 0.16, area: 35, minX: 0.72, minY: 0.14, maxX: 0.76, maxY: 0.18),
                durationMs: 0.3
            ),
            nowMs: 200
        )
        var hits = stepTrackingAndHits(
            tracks: tracks,
            detector: detector,
            detection: BlobDetectionResult(
                sticks: [DetectedBlob(x: 0.25, y: 0.12, area: 25, minX: 0.24, minY: 0.1, maxX: 0.26, maxY: 0.14)],
                foot: DetectedBlob(x: 0.74, y: 0.34, area: 35, minX: 0.72, minY: 0.32, maxX: 0.76, maxY: 0.36),
                durationMs: 0.3
            ),
            nowMs: 216
        )
        #expect(hits.isEmpty)

        _ = stepTrackingAndHits(
            tracks: tracks,
            detector: detector,
            detection: BlobDetectionResult(
                sticks: [DetectedBlob(x: 0.74, y: 0.1, area: 25, minX: 0.72, minY: 0.08, maxX: 0.76, maxY: 0.12)],
                foot: nil,
                durationMs: 0.3
            ),
            nowMs: 300
        )
        hits = stepTrackingAndHits(
            tracks: tracks,
            detector: detector,
            detection: BlobDetectionResult(
                sticks: [DetectedBlob(x: 0.74, y: 0.2, area: 25, minX: 0.72, minY: 0.18, maxX: 0.76, maxY: 0.22)],
                foot: nil,
                durationMs: 0.3
            ),
            nowMs: 316
        )
        #expect(hits.map(\.zone) == [.snare])

        hits = stepTrackingAndHits(
            tracks: tracks,
            detector: detector,
            detection: BlobDetectionResult(
                sticks: [DetectedBlob(x: 0.74, y: 0.32, area: 25, minX: 0.72, minY: 0.3, maxX: 0.76, maxY: 0.34)],
                foot: nil,
                durationMs: 0.3
            ),
            nowMs: 450
        )
        #expect(hits.isEmpty)

        _ = stepTrackingAndHits(
            tracks: tracks,
            detector: detector,
            detection: BlobDetectionResult(
                sticks: [DetectedBlob(x: 0.74, y: 0.22, area: 25, minX: 0.72, minY: 0.2, maxX: 0.76, maxY: 0.24)],
                foot: nil,
                durationMs: 0.3
            ),
            nowMs: 466
        )
        hits = stepTrackingAndHits(
            tracks: tracks,
            detector: detector,
            detection: BlobDetectionResult(
                sticks: [DetectedBlob(x: 0.74, y: 0.33, area: 25, minX: 0.72, minY: 0.31, maxX: 0.76, maxY: 0.35)],
                foot: nil,
                durationMs: 0.3
            ),
            nowMs: 482
        )
        #expect(hits.map(\.zone) == [.snare])
    }

    @Test func registersFastDownstrokesThatTunnelAcrossAZoneInASingleFrame() {
        let tracks = MarkerTrackManager()
        let detector = HitDetector()

        _ = stepTrackingAndHits(
            tracks: tracks,
            detector: detector,
            detection: BlobDetectionResult(
                sticks: [DetectedBlob(x: 0.74, y: 0.1, area: 25, minX: 0.73, minY: 0.09, maxX: 0.75, maxY: 0.11)],
                foot: nil,
                durationMs: 0.3
            ),
            nowMs: 500
        )

        let hits = stepTrackingAndHits(
            tracks: tracks,
            detector: detector,
            detection: BlobDetectionResult(
                sticks: [DetectedBlob(x: 0.74, y: 0.44, area: 25, minX: 0.73, minY: 0.43, maxX: 0.75, maxY: 0.45)],
                foot: nil,
                durationMs: 0.3
            ),
            nowMs: 520
        )
        #expect(hits.map(\.zone) == [.snare])
    }

    @Test func skipsColorKickDetectionWhenEnableColorKickIsFalse() {
        let tracks = MarkerTrackManager()
        let detector = HitDetector()

        _ = tracks.update(
            BlobDetectionResult(
                sticks: [],
                foot: DetectedBlob(x: 0.5, y: 0.56, area: 40, minX: 0.48, minY: 0.54, maxX: 0.52, maxY: 0.58),
                durationMs: 0.2
            ),
            nowMs: 100
        )
        let markers = tracks.update(
            BlobDetectionResult(
                sticks: [],
                foot: DetectedBlob(x: 0.5, y: 0.72, area: 40, minX: 0.48, minY: 0.7, maxX: 0.52, maxY: 0.74),
                durationMs: 0.2
            ),
            nowMs: 116
        )

        #expect(detector.process(markers: markers, zones: testZones, nowMs: 116, options: HitProcessOptions(enableColorKick: false)).isEmpty)
        #expect(detector.process(markers: markers, zones: testZones, nowMs: 116, options: HitProcessOptions(enableColorKick: true)).count == 1)
    }

    @Test func tracksAClean2Bar100BPMRockBeat() {
        let tracks = MarkerTrackManager()
        let detector = HitDetector()

        let eighthMs = 300.0
        let dtMs = 1000.0 / 60.0
        let totalMs = 4800.0

        var counts: [ZoneID: Int] = [.hihat: 0, .snare: 0, .kick: 0]

        func markerY(
            tMs: Double,
            periodMs: Double,
            topY: Double,
            bottomY: Double,
            downStart: Double,
            downEnd: Double
        ) -> Double {
            let phase = (tMs.truncatingRemainder(dividingBy: periodMs) + periodMs)
                .truncatingRemainder(dividingBy: periodMs) / periodMs
            if phase < downStart { return topY }
            if phase < downEnd {
                let u = (phase - downStart) / (downEnd - downStart)
                return topY + (bottomY - topY) * u
            }
            let liftEnd = min(0.95, downEnd + 0.3)
            if phase < liftEnd {
                let u = (phase - downEnd) / (liftEnd - downEnd)
                return bottomY - (bottomY - topY) * u
            }
            return topY
        }

        var t = 0.0
        while t < totalMs {
            let hihatY = markerY(tMs: t, periodMs: eighthMs, topY: 0.08, bottomY: 0.28, downStart: 0.35, downEnd: 0.55)
            let snareY = markerY(tMs: t - 600, periodMs: 1200, topY: 0.08, bottomY: 0.28, downStart: 0.08, downEnd: 0.2)
            let kickY = markerY(tMs: t, periodMs: 1200, topY: 0.56, bottomY: 0.78, downStart: 0.08, downEnd: 0.2)

            let hits = stepTrackingAndHits(
                tracks: tracks,
                detector: detector,
                detection: BlobDetectionResult(
                    sticks: [
                        DetectedBlob(x: 0.26, y: hihatY, area: 32, minX: 0.24, minY: hihatY - 0.02, maxX: 0.28, maxY: hihatY + 0.02),
                        DetectedBlob(x: 0.74, y: snareY, area: 32, minX: 0.72, minY: snareY - 0.02, maxX: 0.76, maxY: snareY + 0.02),
                    ],
                    foot: DetectedBlob(x: 0.5, y: kickY, area: 44, minX: 0.48, minY: kickY - 0.02, maxX: 0.52, maxY: kickY + 0.02),
                    durationMs: 0.5
                ),
                nowMs: t
            )

            for hit in hits {
                counts[hit.zone, default: 0] += 1
            }

            t += dtMs
        }

        #expect(counts == [.hihat: 16, .snare: 4, .kick: 4])
    }
}
