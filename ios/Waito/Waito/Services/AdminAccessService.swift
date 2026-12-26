import AuthenticationServices
import UIKit

enum AdminAccessResult {
    case granted
    /// 관리자로 등록된 Apple 계정이 아님
    case denied
    case cancelled
    case failed
}

@MainActor
protocol AdminAccessServicing {
    func requestAccess() async -> AdminAccessResult
}

/// Apple 로그인 창을 띄우고, 받은 토큰을 서버에 보내 관리자 계정인지 확인한다.
/// ⚠️ 저장소가 공개라 관리자 계정 정보는 앱에 두지 않는다. 판정은 서버만 한다.
@MainActor
final class AppleAdminAccessService: NSObject, AdminAccessServicing {
    private var continuation: CheckedContinuation<String, Error>?

    func requestAccess() async -> AdminAccessResult {
        do {
            let token = try await signIn()
            try await APIClient.shared.requestAdminAccess(identityToken: token)
            return .granted
        } catch let error as ASAuthorizationError where error.code == .canceled {
            return .cancelled
        } catch APIError.serverError(statusCode: 403, _) {
            return .denied
        } catch {
            return .failed
        }
    }

    private func signIn() async throws -> String {
        guard continuation == nil else { throw ASAuthorizationError(.canceled) }   // 이미 로그인 창이 떠 있음
        return try await withCheckedThrowingContinuation { continuation in
            self.continuation = continuation
            // 이름과 이메일은 요청하지 않는다. 계정 식별자만 있으면 된다
            let controller = ASAuthorizationController(authorizationRequests: [ASAuthorizationAppleIDProvider().createRequest()])
            controller.delegate = self
            controller.presentationContextProvider = self
            controller.performRequests()
        }
    }

    private func finish(_ result: Result<String, Error>) {
        continuation?.resume(with: result)
        continuation = nil
    }
}

extension AppleAdminAccessService: ASAuthorizationControllerDelegate, ASAuthorizationControllerPresentationContextProviding {
    func authorizationController(controller: ASAuthorizationController, didCompleteWithAuthorization authorization: ASAuthorization) {
        guard let credential = authorization.credential as? ASAuthorizationAppleIDCredential,
              let token = credential.identityToken else {
            finish(.failure(ASAuthorizationError(.invalidResponse)))
            return
        }
        finish(.success(String(decoding: token, as: UTF8.self)))
    }

    func authorizationController(controller: ASAuthorizationController, didCompleteWithError error: Error) {
        finish(.failure(error))
    }

    func presentationAnchor(for controller: ASAuthorizationController) -> ASPresentationAnchor {
        let scenes = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
        return scenes.first { $0.activationState == .foregroundActive }?.keyWindow ?? ASPresentationAnchor()
    }
}
