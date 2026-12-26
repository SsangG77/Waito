import Foundation
import Observation

/// 설정의 숨은 관리자 모드. 버전 5번 탭 뒤 등록된 Apple 계정으로 로그인해야만 켜진다.
@MainActor
@Observable
final class AdminAccessViewModel {
    private static let enabledKey = "admin_mode_apple"
    private static let tapsToTrigger = 5

    private(set) var isEnabled = UserDefaults.standard.bool(forKey: enabledKey)
    private(set) var errorMessage = ""
    var isShowingError = false

    private var tapCount = 0
    private let service: AdminAccessServicing

    init(service: AdminAccessServicing? = nil) {
        self.service = service ?? AppleAdminAccessService()
    }

    /// 5번째 탭이면 true
    func registerVersionTap() -> Bool {
        tapCount += 1
        guard tapCount >= Self.tapsToTrigger else { return false }
        tapCount = 0
        return true
    }

    func unlock() async {
        switch await service.requestAccess() {
        case .granted: setEnabled(true)
        case .cancelled: break
        case .denied: showError("관리자 계정이 아닙니다.")
        case .failed: showError("Apple 계정을 확인하지 못했습니다. 잠시 뒤 다시 시도해 주세요.")
        }
    }

    func disable() { setEnabled(false) }

    /// 비밀번호로 열었던 관리자 모드와 그때 켠 효과를 지운다. 옛 비밀번호가 공개됐던 적이 있어 이어받지 않는다.
    static func clearPasswordEraState(in defaults: UserDefaults = .standard) {
        guard defaults.object(forKey: "admin_mode") != nil else { return }
        defaults.removeObject(forKey: "admin_mode")
        defaults.removeObject(forKey: SubscriptionManager.debugUnlockKey)
        defaults.removeObject(forKey: TrackingService.showDummyDataKey)
    }

    private func setEnabled(_ value: Bool) {
        isEnabled = value
        UserDefaults.standard.set(value, forKey: Self.enabledKey)
    }

    private func showError(_ message: String) {
        errorMessage = message
        isShowingError = true
    }
}
