import SwiftUI
import YokoCore

struct KitEditor: View {
    let model: StudioModel
    var expanded = false
    @Environment(\.dynamicTypeSize) private var type

    private var warning: Bool {
        model.isLive && model.activeColorRole == .foot && model.colorsTooClose
    }

    private var title: String {
        switch model.mode {
        case .zones: "Edit hit zones"
        case .pickStick: "Stick color"
        case .kick: "Kick tracking"
        case .play: "Kit setup"
        }
    }

    private var hint: String {
        switch model.mode {
        case .zones:
            return "Drag a zone to move it or a corner to resize it. Changes save automatically."
        case .pickStick:
            if !model.isLive {
                return "Wrap both tips in the same bright tape. Start the camera to pick that color."
            }
            return model.calibration.stick == nil
                ? "Tap the bright tape on a stick tip in the camera view."
                : "Tap a tip to sample again. Increase tolerance if a stick disappears."
        case .kick:
            if model.kick.mode != .color {
                let motion = model.kick.mode == .stomp ? "Stomp down" : "Shake your leg"
                return "Place the kick zone over your right knee or foot. \(motion) to play."
            }
            if !model.isLive { return "Start the camera to sample the tape on your foot." }
            if warning { return "Stick and foot colors are close. Use two different tape colors." }
            return model.calibration.foot == nil
                ? "Tap the tape on your foot in the camera view."
                : "Tap video to sample again, or adjust tolerance."
        case .play:
            return ""
        }
    }

    var body: some View {
        VStack(alignment: .leading, spacing: expanded ? 12 : 10) {
            let header = type >= .xxLarge ? AnyLayout(VStackLayout(alignment: .leading)) : AnyLayout(HStackLayout(spacing: 12))
            header {
                Text(title).panelTitle()
                if let range = model.activeColorRange {
                    HStack(spacing: 6) {
                        ColorSwatch(range: range)
                        Text(model.mode == .pickStick && model.isLive ? model.stickStatus : "Selected color")
                            .font(.studio(13, .semibold))
                    }
                    .foregroundStyle(Color.muted)
                }
            }
            Text(hint)
                .font(.studio(14))
                .lineSpacing(2)
                .foregroundStyle(warning ? Color.orangeInk : Color.muted)
                .fixedSize(horizontal: false, vertical: true)
            if expanded { Spacer(minLength: 0) }
            if model.mode == .kick {
                kickModes
            }
            if let range = model.activeColorRange {
                slider("Tolerance", value: Binding(get: { range.hueTolerance }, set: model.setHueTolerance),
                       bounds: 6...45, unit: "°")
            } else if model.mode == .kick && model.kick.mode != .color {
                slider("Sensitivity", value: Binding(
                    get: { Double(model.kick.sensitivity) },
                    set: { model.setKickSensitivity(Int($0)) }
                ), bounds: 1...10)
            }
            if expanded { Spacer(minLength: 0) }
            let actions = type.isAccessibilitySize ? AnyLayout(VStackLayout()) : AnyLayout(HStackLayout(spacing: 12))
            actions {
                if model.mode == .zones {
                    Button("Reset layout", action: model.resetZones)
                        .buttonStyle(StudioAction(primary: false))
                } else if model.activeColorRange != nil {
                    Button("Clear", action: model.clearActiveColor)
                        .buttonStyle(StudioAction(primary: false))
                }
                Button("Done") { model.setMode(.play) }
                    .buttonStyle(StudioAction())
            }
        }
        .padding(.vertical, 16)
        .studioPanel()
        .accessibilityElement(children: .contain)
        .accessibilityLabel("Editor controls")
        .accessibilityAction(.escape) { model.setMode(.play) }
    }

    private var kickModes: some View {
        let layout = type.isAccessibilitySize ? AnyLayout(VStackLayout(spacing: 0)) : AnyLayout(HStackLayout(spacing: 0))
        return layout {
            ForEach(KickMode.allCases, id: \.self) { mode in
                let selected = model.kick.mode == mode
                Button { model.setKickMode(mode) } label: {
                    Text(mode.rawValue.capitalized)
                        .font(.studio(14, .semibold))
                        .frame(maxWidth: .infinity, minHeight: 38)
                        .background {
                            if selected {
                                RoundedRectangle(cornerRadius: 10)
                                    .fill(.white)
                                    .shadow(color: .black.opacity(0.14), radius: 2, y: 1)
                            }
                        }
                        .padding(.vertical, 3)
                        .contentShape(Rectangle())
                }
                .accessibilityAddTraits(selected ? .isSelected : [])
            }
        }
        .padding(.horizontal, 3)
        .background(Color.paper, in: .rect(cornerRadius: 13))
        .accessibilityElement(children: .contain)
        .accessibilityLabel("Kick tracking mode")
    }

    private func slider(_ title: String, value: Binding<Double>, bounds: ClosedRange<Double>, unit: String = "") -> some View {
        let display = "\(Int(value.wrappedValue))\(unit)"
        let layout = type.isAccessibilitySize ? AnyLayout(VStackLayout(alignment: .leading)) : AnyLayout(HStackLayout(spacing: 16))
        return layout {
            Text("\(title)  \(display)")
                .font(.studio(14, .semibold))
                .accessibilityHidden(true)
            Slider(value: value, in: bounds, step: 1)
                .tint(Color(rgb: 0xe54b18))
                .frame(minHeight: 44)
                .accessibilityLabel(title)
                .accessibilityValue(display)
        }
    }
}
