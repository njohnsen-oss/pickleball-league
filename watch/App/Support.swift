import Foundation
import Security
import SwiftUI
import WatchKit
import LiveCore

/// Different buzzes, so you can keep your eyes on the ball.
enum Haptics {
    static func play(_ change: RallyChange) {
        let device = WKInterfaceDevice.current()
        switch change {
        case .point: device.play(.click)
        case .secondServer: device.play(.directionDown)
        case .sideOut: device.play(.retry)
        case .gamePoint: device.play(.notification)
        case .gameOver: device.play(.success)
        case .undo: device.play(.directionUp)
        case .none: break
        }
    }

    static func failure() {
        WKInterfaceDevice.current().play(.failure)
    }
}

/// The passcode lives in the watch's keychain, never in the app's files.
enum Keychain {
    private static let service = "com.pickleballers.watch"

    static func read(_ key: String) -> String? {
        let query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: key,
            kSecReturnData as String: true,
            kSecMatchLimit as String: kSecMatchLimitOne
        ]
        var item: CFTypeRef?
        guard SecItemCopyMatching(query as CFDictionary, &item) == errSecSuccess, let data = item as? Data else { return nil }
        return String(data: data, encoding: .utf8)
    }

    static func write(_ key: String, _ value: String) {
        let base: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: key
        ]
        SecItemDelete(base as CFDictionary)
        guard !value.isEmpty else { return }
        var add = base
        add[kSecValueData as String] = Data(value.utf8)
        add[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlock
        SecItemAdd(add as CFDictionary, nil)
    }
}

/// Chrome Arena colors (theme/tokens/tokens.json in the web repo).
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
