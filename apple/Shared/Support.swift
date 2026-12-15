import Foundation
import Security
import LiveCore
#if os(watchOS)
import WatchKit
#else
import UIKit
#endif

/// Different buzzes, so you can keep your eyes on the ball. The watch uses its
/// Taptic Engine patterns; the iPhone uses impact and notification feedback.
enum Haptics {
    static func play(_ change: RallyChange) {
        #if os(watchOS)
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
        #else
        switch change {
        case .point: UIImpactFeedbackGenerator(style: .medium).impactOccurred()
        case .secondServer: UIImpactFeedbackGenerator(style: .light).impactOccurred()
        case .sideOut: UIImpactFeedbackGenerator(style: .heavy).impactOccurred()
        case .gamePoint: UINotificationFeedbackGenerator().notificationOccurred(.warning)
        case .gameOver: UINotificationFeedbackGenerator().notificationOccurred(.success)
        case .undo: UISelectionFeedbackGenerator().selectionChanged()
        case .none: break
        }
        #endif
    }

    static func failure() {
        #if os(watchOS)
        WKInterfaceDevice.current().play(.failure)
        #else
        UINotificationFeedbackGenerator().notificationOccurred(.error)
        #endif
    }
}

/// The passcode lives in the device's keychain, never in the app's files.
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
