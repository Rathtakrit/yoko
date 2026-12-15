@preconcurrency import AVFoundation
import Foundation
import os
import Synchronization
import YokoCore

private let audioLog = Logger(subsystem: "com.rathtakrit.yoko", category: "audio")

/// Low-latency polyphonic drum sample engine built on `AVAudioEngine` and `AVAudioSourceNode`.
///
/// Decodes the bundled `sounds/{hihat,snare,kick}.wav` samples once into the hardware output format.
/// Triggers from the capture queue or UI enqueue into a lock-free ring buffer consumed directly on
/// the CoreAudio render thread with zero allocations and zero locks.
final class DrumAudio: @unchecked Sendable {
    private static let preferredIOBufferSeconds: TimeInterval = 0.005

    private let controlQueue = DispatchQueue(label: "com.rathtakrit.yoko.audio", qos: .userInteractive)
    private let renderState = AudioRenderState()

    private var engine = AVAudioEngine()
    private var sourceNode: AVAudioSourceNode?
    private var currentSampleRate: Double = 0
    private var started = false
    private var interrupted = false
    private var observers: [any NSObjectProtocol] = []

    init() {
        registerNotifications()
    }

    deinit {
        for observer in observers {
            NotificationCenter.default.removeObserver(observer)
        }
        engine.stop()
    }

    /// Configures `AVAudioSession`, decodes samples into the output format, and starts the engine.
    func start() {
        renderState.setAcceptingTriggers(true)
        controlQueue.async { [self] in
            started = true
            interrupted = false
            startEngineLocked()
        }
    }

    /// Stops playback and silences active voices.
    func stop() {
        renderState.setAcceptingTriggers(false)
        controlQueue.async { [self] in
            started = false
            engine.stop()
            renderState.resetVoices()
        }
    }

    /// Enqueues a drum trigger immediately from any thread (no main-thread hop, render-thread lock-free).
    func play(_ zone: ZoneID, intensity: Double = 0.85) {
        let gain = Float(velocityToGain(intensity))
        renderState.enqueue(zone: zone, gain: gain)
    }

    /// Plays a detected hit using the exact intensity mapping from `handleHits` in `src/main.ts`.
    func play(hit: HitEvent) {
        let intensity: Double =
            if hit.tracker == .kickMotion {
                0.88
            } else {
                min(1.0, max(0.2, abs(hit.vy) / 2.8))
            }
        play(hit.zone, intensity: intensity)
    }

    /// Diagnostic counters for verification logs.
    var renderedTriggerCount: UInt64 { renderState.renderedTriggers }
    var renderCallbackCount: UInt64 { renderState.renderCallbacks }

    // MARK: - Engine Lifecycle (controlQueue only)

    private func startEngineLocked() {
        let session = AVAudioSession.sharedInstance()
        do {
            try session.setCategory(.playback, mode: .default, options: [.mixWithOthers])
            try session.setPreferredIOBufferDuration(Self.preferredIOBufferSeconds)
            try session.setActive(true)
        } catch {
            audioLog.error("AVAudioSession setup failed: \(error.localizedDescription, privacy: .public)")
        }

        let hwFormat = engine.outputNode.outputFormat(forBus: 0)
        let targetRate = hwFormat.sampleRate > 0 ? hwFormat.sampleRate : (session.sampleRate > 0 ? session.sampleRate : 48_000)
        let targetFormat = AVAudioFormat(standardFormatWithSampleRate: targetRate, channels: 2)!

        if sourceNode == nil || abs(currentSampleRate - targetRate) > 1.0 {
            rebuildGraphLocked(format: targetFormat)
        }

        guard !engine.isRunning else { return }
        do {
            engine.prepare()
            try engine.start()
            let ioMs = session.ioBufferDuration * 1000.0
            audioLog.info(
                "DrumAudio started: rate=\(Int(targetRate))Hz ioBuffer=\(ioMs, format: .fixed(precision: 2))ms samples=\(self.renderState.loadedSampleSummary, privacy: .public)"
            )
        } catch {
            audioLog.error("AVAudioEngine start failed: \(error.localizedDescription, privacy: .public)")
        }
    }

    private func rebuildGraphLocked(format: AVAudioFormat) {
        if engine.isRunning {
            engine.stop()
        }
        if let existing = sourceNode {
            engine.detach(existing)
            sourceNode = nil
        }

        // Engine is stopped here, so CoreAudio render callbacks are inactive and swapping samples is race-free.
        let bank = SampleBank.loadBundled(targetFormat: format)
        renderState.install(bank: bank)
        currentSampleRate = format.sampleRate

        let state = renderState
        let node = AVAudioSourceNode(format: format) { isSilence, _, frameCount, audioBufferList in
            state.render(isSilence: isSilence, frameCount: Int(frameCount), audioBufferList: audioBufferList)
        }
        engine.attach(node)
        engine.connect(node, to: engine.mainMixerNode, format: format)
        engine.connect(engine.mainMixerNode, to: engine.outputNode, format: format)
        sourceNode = node
    }

    private func registerNotifications() {
        let center = NotificationCenter.default

        observers.append(center.addObserver(
            forName: AVAudioSession.interruptionNotification,
            object: nil,
            queue: nil
        ) { [weak self] notification in
            guard let self else { return }
            let typeRaw = notification.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt
            let optionsRaw = notification.userInfo?[AVAudioSessionInterruptionOptionKey] as? UInt
            self.controlQueue.async {
                self.handleInterruptionLocked(typeRaw: typeRaw, optionsRaw: optionsRaw)
            }
        })

        observers.append(center.addObserver(
            forName: AVAudioSession.routeChangeNotification,
            object: nil,
            queue: nil
        ) { [weak self] notification in
            guard let self else { return }
            let reasonRaw = notification.userInfo?[AVAudioSessionRouteChangeReasonKey] as? UInt
            self.controlQueue.async {
                self.handleRouteChangeLocked(reasonRaw: reasonRaw)
            }
        })

        observers.append(center.addObserver(
            forName: .AVAudioEngineConfigurationChange,
            object: engine,
            queue: nil
        ) { [weak self] _ in
            guard let self else { return }
            self.controlQueue.async {
                self.handleConfigurationChangeLocked()
            }
        })
    }

    private func handleInterruptionLocked(typeRaw: UInt?, optionsRaw: UInt?) {
        guard let typeRaw, let type = AVAudioSession.InterruptionType(rawValue: typeRaw) else { return }
        switch type {
        case .began:
            interrupted = true
            renderState.setAcceptingTriggers(false)
            audioLog.info("DrumAudio interruption began")
        case .ended:
            interrupted = false
            let shouldResume = optionsRaw.map { AVAudioSession.InterruptionOptions(rawValue: $0).contains(.shouldResume) } ?? true
            audioLog.info("DrumAudio interruption ended (shouldResume=\(shouldResume))")
            if started {
                renderState.setAcceptingTriggers(true)
                startEngineLocked()
            }
        @unknown default:
            break
        }
    }

    private func handleRouteChangeLocked(reasonRaw: UInt?) {
        let reason = reasonRaw.flatMap(AVAudioSession.RouteChangeReason.init(rawValue:))
        audioLog.info("DrumAudio route changed (reason=\(reason?.rawValue ?? 0))")
        if started && !interrupted {
            startEngineLocked()
        }
    }

    private func handleConfigurationChangeLocked() {
        audioLog.info("DrumAudio engine configuration changed; rebuilding")
        guard started && !interrupted else { return }
        let hwFormat = engine.outputNode.outputFormat(forBus: 0)
        let targetRate = hwFormat.sampleRate > 0 ? hwFormat.sampleRate : 48_000
        let targetFormat = AVAudioFormat(standardFormatWithSampleRate: targetRate, channels: 2)!
        rebuildGraphLocked(format: targetFormat)
        startEngineLocked()
    }
}

// MARK: - Lock-Free Audio Render State

private struct TriggerEvent {
    var zoneIndex: Int32
    var gain: Float
}

private struct MixerVoice {
    var active: Bool
    var zoneIndex: Int32
    var frameOffset: Int
    var gain: Float
}

/// Holds decoded stereo PCM samples for all 3 drum zones in contiguous non-interleaved Float32 memory.
private final class SampleBank {
    struct Entry {
        let left: UnsafePointer<Float>
        let right: UnsafePointer<Float>
        let frameCount: Int
    }

    private let allocations: [UnsafeMutablePointer<Float>]
    let entries: (Entry, Entry, Entry)
    let summary: String

    init(hihat: ([Float], [Float]), snare: ([Float], [Float]), kick: ([Float], [Float])) {
        var allocs: [UnsafeMutablePointer<Float>] = []
        allocs.reserveCapacity(6)

        func store(_ pair: ([Float], [Float])) -> Entry {
            let count = min(pair.0.count, pair.1.count)
            let lPtr = UnsafeMutablePointer<Float>.allocate(capacity: max(1, count))
            let rPtr = UnsafeMutablePointer<Float>.allocate(capacity: max(1, count))
            if count > 0 {
                pair.0.withUnsafeBufferPointer { lPtr.initialize(from: $0.baseAddress!, count: count) }
                pair.1.withUnsafeBufferPointer { rPtr.initialize(from: $0.baseAddress!, count: count) }
            } else {
                lPtr.initialize(to: 0)
                rPtr.initialize(to: 0)
            }
            allocs.append(lPtr)
            allocs.append(rPtr)
            return Entry(left: UnsafePointer(lPtr), right: UnsafePointer(rPtr), frameCount: count)
        }

        let e0 = store(hihat)
        let e1 = store(snare)
        let e2 = store(kick)
        self.allocations = allocs
        self.entries = (e0, e1, e2)
        self.summary = "hihat=\(e0.frameCount)f snare=\(e1.frameCount)f kick=\(e2.frameCount)f"
    }

    deinit {
        for ptr in allocations {
            ptr.deallocate()
        }
    }

    @inline(__always)
    func entry(for index: Int32) -> Entry {
        switch index {
        case 0: entries.0
        case 1: entries.1
        default: entries.2
        }
    }

    static func loadBundled(targetFormat: AVAudioFormat) -> SampleBank {
        let hihat = decodeSample(named: "hihat", targetFormat: targetFormat) ?? synthesizeFallback(zone: .hihat, sampleRate: targetFormat.sampleRate)
        let snare = decodeSample(named: "snare", targetFormat: targetFormat) ?? synthesizeFallback(zone: .snare, sampleRate: targetFormat.sampleRate)
        let kick = decodeSample(named: "kick", targetFormat: targetFormat) ?? synthesizeFallback(zone: .kick, sampleRate: targetFormat.sampleRate)
        return SampleBank(hihat: hihat, snare: snare, kick: kick)
    }

    private static func decodeSample(named name: String, targetFormat: AVAudioFormat) -> ([Float], [Float])? {
        guard let url = Bundle.main.url(forResource: name, withExtension: "wav", subdirectory: "sounds") else {
            audioLog.error("Missing bundled sample: sounds/\(name, privacy: .public).wav")
            return nil
        }

        do {
            let file = try AVAudioFile(forReading: url)
            let sourceFormat = file.processingFormat
            let sourceLength = AVAudioFrameCount(file.length)
            guard sourceLength > 0,
                  let sourceBuffer = AVAudioPCMBuffer(pcmFormat: sourceFormat, frameCapacity: sourceLength)
            else { return nil }
            try file.read(into: sourceBuffer)

            let finalBuffer: AVAudioPCMBuffer
            if abs(sourceFormat.sampleRate - targetFormat.sampleRate) < 1.0,
               sourceFormat.channelCount == targetFormat.channelCount,
               sourceFormat.commonFormat == .pcmFormatFloat32,
               !sourceFormat.isInterleaved {
                finalBuffer = sourceBuffer
            } else {
                guard let converter = AVAudioConverter(from: sourceFormat, to: targetFormat) else { return nil }
                let ratio = targetFormat.sampleRate / sourceFormat.sampleRate
                let outCapacity = AVAudioFrameCount(ceil(Double(sourceBuffer.frameLength) * ratio)) + 128
                guard let outBuffer = AVAudioPCMBuffer(pcmFormat: targetFormat, frameCapacity: outCapacity) else { return nil }

                var didProvide = false
                var convError: NSError?
                let status = converter.convert(to: outBuffer, error: &convError) { _, outStatus in
                    if didProvide {
                        outStatus.pointee = .endOfStream
                        return nil
                    }
                    didProvide = true
                    outStatus.pointee = .haveData
                    return sourceBuffer
                }
                if status == .error, let convError {
                    audioLog.error("Sample conversion failed for \(name, privacy: .public): \(convError.localizedDescription, privacy: .public)")
                    return nil
                }
                finalBuffer = outBuffer
            }

            let count = Int(finalBuffer.frameLength)
            guard count > 0, let channels = finalBuffer.floatChannelData else { return nil }
            let left = Array(UnsafeBufferPointer(start: channels[0], count: count))
            let right = finalBuffer.format.channelCount >= 2
                ? Array(UnsafeBufferPointer(start: channels[1], count: count))
                : left
            return (left, right)
        } catch {
            audioLog.error("Failed to decode sounds/\(name, privacy: .public).wav: \(error.localizedDescription, privacy: .public)")
            return nil
        }
    }

    private static func synthesizeFallback(zone: ZoneID, sampleRate: Double) -> ([Float], [Float]) {
        let duration: Double = switch zone {
        case .hihat: 0.055
        case .snare: 0.13
        case .kick: 0.18
        }
        let count = max(1, Int(sampleRate * duration))
        var samples = [Float](repeating: 0, count: count)
        var rng: UInt32 = 0x1234_5678
        for i in 0..<count {
            let t = Double(i) / sampleRate
            let env = Float(exp(-t / (duration * 0.25)))
            switch zone {
            case .kick:
                let freq = 42.0 + 73.0 * exp(-t / 0.04)
                samples[i] = sin(Float(2.0 * .pi * freq * t)) * env * 0.8
            case .snare, .hihat:
                rng = rng &* 1_664_525 &+ 1_013_904_223
                let noise = (Float(rng >> 8) / Float(1 << 24)) * 2.0 - 1.0
                samples[i] = noise * env * (zone == .snare ? 0.5 : 0.35)
            }
        }
        return (samples, samples)
    }
}

private final class AudioRenderState: @unchecked Sendable {
    private static let ringCapacity = 64
    private static let ringMask: UInt32 = 63
    private static let maxVoices = 24

    // Producer-side mutex protects concurrent enqueues (capture queue + UI preview).
    // Never acquired on the CoreAudio render thread.
    private let producerLock = Mutex(())
    private let ringBuffer: UnsafeMutablePointer<TriggerEvent>
    private let writeIndex = Atomic<UInt32>(0)
    private let readIndex = Atomic<UInt32>(0)
    private let acceptingTriggers = Atomic<Bool>(false)

    // Owned exclusively by the render thread while engine is running.
    private let voices: UnsafeMutablePointer<MixerVoice>
    private var sampleBank: SampleBank?

    private let renderedTriggerCounter = Atomic<UInt64>(0)
    private let renderCallbackCounter = Atomic<UInt64>(0)

    init() {
        ringBuffer = .allocate(capacity: Self.ringCapacity)
        ringBuffer.initialize(repeating: TriggerEvent(zoneIndex: 0, gain: 0), count: Self.ringCapacity)

        voices = .allocate(capacity: Self.maxVoices)
        voices.initialize(repeating: MixerVoice(active: false, zoneIndex: 0, frameOffset: 0, gain: 0), count: Self.maxVoices)
    }

    deinit {
        ringBuffer.deallocate()
        voices.deallocate()
    }

    var renderedTriggers: UInt64 { renderedTriggerCounter.load(ordering: .relaxed) }
    var renderCallbacks: UInt64 { renderCallbackCounter.load(ordering: .relaxed) }
    var loadedSampleSummary: String { sampleBank?.summary ?? "none" }

    /// Must only be called while `AVAudioEngine` is stopped.
    func install(bank: SampleBank) {
        sampleBank = bank
        resetVoices()
    }

    /// Must only be called while `AVAudioEngine` is stopped.
    func resetVoices() {
        for i in 0..<Self.maxVoices {
            voices[i].active = false
        }
        let w = writeIndex.load(ordering: .acquiring)
        readIndex.store(w, ordering: .releasing)
    }

    /// Off while the engine is stopped or interrupted, so queued hits cannot all play at once on restart.
    func setAcceptingTriggers(_ accepting: Bool) {
        acceptingTriggers.store(accepting, ordering: .relaxed)
    }

    func enqueue(zone: ZoneID, gain: Float) {
        guard acceptingTriggers.load(ordering: .relaxed) else { return }
        let zoneIndex: Int32 = switch zone {
        case .hihat: 0
        case .snare: 1
        case .kick: 2
        }
        producerLock.withLock { _ in
            let w = writeIndex.load(ordering: .relaxed)
            let r = readIndex.load(ordering: .acquiring)
            if w &- r >= UInt32(Self.ringCapacity) {
                return
            }
            ringBuffer[Int(w & Self.ringMask)] = TriggerEvent(zoneIndex: zoneIndex, gain: gain)
            writeIndex.store(w &+ 1, ordering: .releasing)
        }
    }

    @inline(__always)
    private static func softLimit(_ x: Float) -> Float {
        let ax = abs(x)
        if ax <= 0.85 { return x }
        let excess = ax - 0.85
        let limited = 0.85 + 0.15 * (excess / (excess + 0.15))
        return x < 0 ? -limited : limited
    }

    /// Real-time CoreAudio render callback: no locks, no allocations, no Obj-C/Swift messaging.
    func render(
        isSilence: UnsafeMutablePointer<ObjCBool>,
        frameCount: Int,
        audioBufferList: UnsafeMutablePointer<AudioBufferList>
    ) -> OSStatus {
        renderCallbackCounter.wrappingAdd(1, ordering: .relaxed)

        let abl = UnsafeMutableAudioBufferListPointer(audioBufferList)
        guard !abl.isEmpty, frameCount > 0 else { return noErr }

        // Drain pending triggers from lock-free ring buffer.
        var r = readIndex.load(ordering: .relaxed)
        let w = writeIndex.load(ordering: .acquiring)
        var newTriggers: UInt64 = 0
        while r != w {
            let event = ringBuffer[Int(r & Self.ringMask)]
            r &+= 1
            startVoice(zoneIndex: event.zoneIndex, gain: event.gain)
            newTriggers &+= 1
        }
        if newTriggers > 0 {
            readIndex.store(r, ordering: .releasing)
            renderedTriggerCounter.wrappingAdd(newTriggers, ordering: .relaxed)
        }

        guard let bank = sampleBank else {
            zeroBuffers(abl, frameCount: frameCount)
            isSilence.pointee = true
            return noErr
        }

        // Check if any voice is active.
        var anyActive = false
        for i in 0..<Self.maxVoices {
            if voices[i].active {
                anyActive = true
                break
            }
        }

        if !anyActive {
            zeroBuffers(abl, frameCount: frameCount)
            isSilence.pointee = true
            return noErr
        }

        isSilence.pointee = false
        zeroBuffers(abl, frameCount: frameCount)

        let isStereo = abl.count >= 2
        guard let outL = abl[0].mData?.assumingMemoryBound(to: Float.self) else { return noErr }
        let outR = isStereo ? abl[1].mData?.assumingMemoryBound(to: Float.self) : nil

        for v in 0..<Self.maxVoices {
            guard voices[v].active else { continue }
            let entry = bank.entry(for: voices[v].zoneIndex)
            let offset = voices[v].frameOffset
            let remaining = entry.frameCount &- offset
            if remaining <= 0 {
                voices[v].active = false
                continue
            }

            let toMix = remaining < frameCount ? remaining : frameCount
            let gain = voices[v].gain
            let srcL = entry.left
            let srcR = entry.right

            if let outR {
                var i = 0
                while i < toMix {
                    let sIdx = offset &+ i
                    outL[i] += srcL[sIdx] * gain
                    outR[i] += srcR[sIdx] * gain
                    i &+= 1
                }
            } else {
                var i = 0
                while i < toMix {
                    let sIdx = offset &+ i
                    outL[i] += (srcL[sIdx] + srcR[sIdx]) * (0.5 * gain)
                    i &+= 1
                }
            }

            let nextOffset = offset &+ toMix
            if nextOffset >= entry.frameCount {
                voices[v].active = false
            } else {
                voices[v].frameOffset = nextOffset
            }
        }

        // Apply transparent soft limiter above 0.85 to prevent clipping on overlapping hits.
        if let outR {
            var i = 0
            while i < frameCount {
                outL[i] = Self.softLimit(outL[i])
                outR[i] = Self.softLimit(outR[i])
                i &+= 1
            }
        } else {
            var i = 0
            while i < frameCount {
                outL[i] = Self.softLimit(outL[i])
                i &+= 1
            }
        }

        return noErr
    }

    @inline(__always)
    private func startVoice(zoneIndex: Int32, gain: Float) {
        var slot = -1
        var oldestSlot = 0
        var oldestOffset = -1
        for i in 0..<Self.maxVoices {
            if !voices[i].active {
                slot = i
                break
            }
            if voices[i].frameOffset > oldestOffset {
                oldestOffset = voices[i].frameOffset
                oldestSlot = i
            }
        }
        let target = slot >= 0 ? slot : oldestSlot
        voices[target] = MixerVoice(active: true, zoneIndex: zoneIndex, frameOffset: 0, gain: gain)
    }

    @inline(__always)
    private func zeroBuffers(_ abl: UnsafeMutableAudioBufferListPointer, frameCount: Int) {
        let byteCount = frameCount &* MemoryLayout<Float>.stride
        for i in 0..<abl.count {
            if let ptr = abl[i].mData {
                memset(ptr, 0, byteCount)
            }
        }
    }
}
