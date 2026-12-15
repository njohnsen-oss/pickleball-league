import SwiftUI
import LiveCore

/// Chrome Arena colors (theme/tokens/tokens.json in the web repo), shared by
/// the iPhone app, the watch app and their widgets.
enum Arena {
    static let bg = Color(hex: "#0A0A0C")
    static let surface = Color(hex: "#1A1B20")
    static let surface2 = Color(hex: "#23252B")
    static let border = Color(hex: "#2E3038")
    static let text = Color(hex: "#F4F6FA")
    static let text2 = Color(hex: "#AEB6C6")
    static let text3 = Color(hex: "#8A92A3")
    static let lime = Color(hex: "#C8FF2E")
    static let cyan = Color(hex: "#2EE6FF")
    static let danger = Color(hex: "#FF4D5E")
    static let gold = Color(hex: "#F2C14E")

    static func team(_ setup: LiveSetup, _ side: Side) -> Color {
        if let hex = setup.colorHex(side) { return Color(hex: hex) }
        return side == .a ? lime : cyan
    }
}

extension Color {
    init(hex: String) {
        var value: UInt64 = 0
        Scanner(string: hex.trimmingCharacters(in: CharacterSet(charactersIn: "#"))).scanHexInt64(&value)
        self.init(red: Double((value >> 16) & 0xFF) / 255, green: Double((value >> 8) & 0xFF) / 255, blue: Double(value & 0xFF) / 255)
    }
}
