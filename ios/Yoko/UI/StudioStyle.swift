import CoreText
import SwiftUI
import YokoCore

enum StudioFont: String, CaseIterable {
    case regular = "Regular"
    case semibold = "SemiBold"
    case bold = "ExtraBold"
    case wordmark = "UltraBlack"

    var name: String { "DMSans-\(rawValue)" }

    static func register() {
        for weight in allCases {
            if let url = Bundle.main.url(forResource: weight.name, withExtension: "ttf") {
                CTFontManagerRegisterFontsForURL(url as CFURL, .process, nil)
            }
        }
    }
}

extension Font {
    static func studio(_ size: CGFloat, _ weight: StudioFont = .regular) -> Font {
        .custom(weight.name, size: size, relativeTo: .body)
    }
}

extension Color {
    init(rgb: UInt32) {
        self.init(
            red: Double(rgb >> 16 & 255) / 255,
            green: Double(rgb >> 8 & 255) / 255,
            blue: Double(rgb & 255) / 255
        )
    }

    init(sample: String) {
        self.init(rgb: UInt32(sample.drop(while: { $0 == "#" }), radix: 16) ?? 0)
    }

    static let paper = Color(rgb: 0xf5f4ef)
    static let ink = Color(rgb: 0x1c1c19)
    static let muted = Color(rgb: 0x696961)
    static let line = Color(rgb: 0xe2e1da)
    static let orangeInk = Color(rgb: 0xae3208)
    static let stage = Color(rgb: 0x1c1d1c)
    static let hud = Color(rgb: 0x161717).opacity(0.85)
}

extension ZoneID {
    var name: String {
        switch self {
        case .hihat: "Hi-hat"
        case .snare: "Snare"
        case .kick: "Kick"
        }
    }

    var color: Color {
        switch self {
        case .hihat: Color(rgb: 0xffca55)
        case .snare: Color(rgb: 0xff7045)
        case .kick: Color(rgb: 0x52d6b1)
        }
    }

    var tint: Color {
        switch self {
        case .hihat: Color(rgb: 0xfff3ce)
        case .snare: Color(rgb: 0xffe4d9)
        case .kick: Color(rgb: 0xd9f4e9)
        }
    }
}

struct StudioAction: ButtonStyle {
    var primary = true
    var expand = true

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(.studio(15, .bold))
            .foregroundStyle(Color.ink)
            .padding(.horizontal, expand ? 10 : 22)
            .padding(.vertical, 10)
            .frame(maxWidth: expand ? .infinity : nil, minHeight: 46)
            .background(primary ? Color.accentColor : .white, in: .rect(cornerRadius: 13))
            .overlay {
                if !primary {
                    RoundedRectangle(cornerRadius: 13).strokeBorder(Color.line)
                }
            }
            .opacity(configuration.isPressed ? 0.7 : 1)
    }
}
