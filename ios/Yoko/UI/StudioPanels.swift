import SwiftUI
import YokoCore

extension View {
    func studioPanel() -> some View {
        let shape = RoundedRectangle(cornerRadius: 20)
        return padding(.horizontal, 16)
            .background(.white, in: shape)
            .overlay(shape.strokeBorder(Color.line))
            .shadow(color: Color.ink.opacity(0.025), radius: 3, y: 2)
    }

    func panelTitle() -> some View {
        font(.studio(19, .bold)).tracking(-0.65).accessibilityAddTraits(.isHeader)
    }
}

extension StudioModel {
    var stickStatus: String {
        guard calibration.stick != nil else { return "Pick color" }
        guard isLive else { return "Change" }
        return visibleSticks == 1 ? "1 stick visible" : "\(visibleSticks) sticks visible"
    }
}

struct SessionPanel: View {
    let model: StudioModel
    @Environment(\.dynamicTypeSize) private var type

    var body: some View {
        VStack(spacing: 0) {
            let header = type.isAccessibilitySize ? AnyLayout(VStackLayout(alignment: .leading)) : AnyLayout(HStackLayout())
            header {
                Text("Session hits").panelTitle()
                if !type.isAccessibilitySize { Spacer() }
                Button(action: model.resetCounts) {
                    Label("Reset", systemImage: "arrow.counterclockwise")
                        .font(.studio(13, .semibold))
                        .foregroundStyle(Color.muted)
                        .frame(minWidth: 44, minHeight: 44)
                        .contentShape(Rectangle())
                }
                .accessibilityLabel("Reset hit counts")
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.vertical, type.isAccessibilitySize ? 12 : 0)
            let layout = type.isAccessibilitySize ? AnyLayout(VStackLayout(spacing: 7)) : AnyLayout(HStackLayout(spacing: 7))
            layout {
                ForEach(ZoneID.allCases, id: \.self) { id in
                    pad(id, count: model.counts[id, default: 0])
                }
            }
            if model.showsTrackingPrompt {
                Button { model.setMode(.pickStick) } label: {
                    Text("Pick a stick color to start tracking").underline()
                        .font(.studio(13, .semibold))
                        .foregroundStyle(Color.orangeInk)
                        .frame(maxWidth: .infinity, minHeight: 44)
                        .contentShape(Rectangle())
                }
            } else {
                Label(model.soundEnabled ? "Tap a drum to preview its sound" : "Turn on sound to preview drums",
                      systemImage: "hand.tap")
                    .font(.studio(12))
                    .foregroundStyle(Color.muted)
                    .frame(minHeight: 44)
            }
        }
        .padding(.top, 3)
        .studioPanel()
    }

    private func pad(_ id: ZoneID, count: Int) -> some View {
        let symbol: ImageResource = switch id {
        case .hihat: .kitHihat
        case .snare: .kitSnare
        case .kick: .kitKick
        }
        return Button { model.previewPad(id) } label: {
            VStack(spacing: 0) {
                HStack(spacing: 6) {
                    if count < 1000 {
                        Image(symbol).resizable().frame(width: 26, height: 26)
                    }
                    Text(String(count))
                        .font(.studio(count >= 1000 ? 22 : 25, .bold))
                        .tracking(-1).lineLimit(1).minimumScaleFactor(0.5)
                }
                Text(id.name).font(.studio(13, .semibold))
            }
            .padding(.vertical, 8)
            .frame(maxWidth: .infinity, minHeight: 44)
            .background(id.tint, in: .rect(cornerRadius: 13))
        }
        .accessibilityLabel("Preview \(id.name)")
        .accessibilityValue(String(count))
        .disabled(!model.soundEnabled)
    }
}

struct KitPanel: View {
    let model: StudioModel
    @Environment(\.dynamicTypeSize) private var type

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            Text("Kit setup").panelTitle().padding(.top, 13)
            setting("Stick color", icon: Image(.sticks), value: model.stickStatus, mode: .pickStick,
                    swatch: .stick)
            Divider()
            let layout = type >= .xxLarge ? AnyLayout(VStackLayout(spacing: 0)) : AnyLayout(HStackLayout(spacing: 18))
            layout {
                setting("Hit zones", icon: Image(systemName: "square.grid.2x2"), value: "Edit layout", mode: .zones)
                setting("Kick", icon: Image(.kitKick), value: model.kick.mode.rawValue.capitalized,
                        mode: .kick, swatch: model.kick.mode == .color ? .foot : nil)
            }
        }
        .padding(.bottom, 9)
        .studioPanel()
    }

    private func setting(_ title: String, icon: Image, value: String, mode: UIMode, swatch: ColorRole? = nil) -> some View {
        let inline = mode == .pickStick && !type.isAccessibilitySize
        let layout = inline ? AnyLayout(HStackLayout()) : AnyLayout(VStackLayout(alignment: .leading, spacing: 1))
        let prompt = swatch == .stick && model.calibration.stick == nil
        return Button { model.setMode(mode) } label: {
            HStack(spacing: 9) {
                icon.resizable().scaledToFit().frame(width: 20, height: 20)
                layout {
                    Text(title).font(.studio(14, .semibold))
                    if inline { Spacer(minLength: 2) }
                    HStack(spacing: 6) {
                        if let swatch {
                            ColorSwatch(range: model.calibration[swatch])
                        }
                        Text(value).font(.studio(13, prompt ? .semibold : .regular))
                    }
                    .foregroundStyle(prompt ? Color.orangeInk : Color.muted)
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                Image(systemName: "chevron.right")
                    .font(.system(size: 13, weight: .semibold))
                    .foregroundStyle(Color(rgb: 0x93938b))
            }
            .multilineTextAlignment(.leading)
            .padding(.vertical, 6)
            .frame(minHeight: 50)
            .contentShape(Rectangle())
        }
        .accessibilityLabel(title)
        .accessibilityValue(value)
    }
}

struct ColorSwatch: View {
    let range: ColorRange?

    var body: some View {
        Circle()
            .fill(range.map { Color(sample: $0.sampleHex) } ?? .clear)
            .overlay {
                if range == nil {
                    Circle().stroke(style: StrokeStyle(lineWidth: 1.4, dash: [3, 2]))
                } else {
                    Circle().strokeBorder(.black.opacity(0.16))
                }
            }
            .frame(width: 13, height: 13)
            .accessibilityHidden(true)
    }
}
