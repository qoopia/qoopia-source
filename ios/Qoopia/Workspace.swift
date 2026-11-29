import Foundation

/// Only connection addresses belong in preferences. Cookies stay in WebKit's data store.
struct Workspace: Codable, Identifiable, Equatable {
    let origin: URL
    var id: String { origin.absoluteString }
    var name: String { origin.host ?? "Qoopia" }
    var dashboard: URL { origin.appendingPathComponent("dashboard") }

    init(_ address: String) throws {
        // "qoopia.ai." is qoopia.ai: the trailing root dot must not slip past the checks below.
        guard let parts = URLComponents(string: address.trimmingCharacters(in: .whitespacesAndNewlines)),
              parts.scheme?.lowercased() == "https", let host = parts.host?.lowercased().replacingOccurrences(of: #"\.+$"#, with: "", options: .regularExpression),
              !host.isEmpty, parts.user == nil, parts.password == nil, !URLPolicy.loopback(host),
              parts.query == nil, parts.fragment == nil,
              ["", "/", "/dashboard", "/dashboard/", "/local-login"].contains(parts.path),
              !["localhost", "localhost.", "0.0.0.0", "::1", "[::1]", "qoopia.ai", "www.qoopia.ai", "auth.qoopia.ai"].contains(host),
              !host.hasPrefix("127."), !host.hasSuffix(".localhost"),
              !(host.hasPrefix("c-") && host.hasSuffix(".qoopia.ai")) else {
            throw WorkspaceError.invalidAddress
        }
        var canonical = URLComponents()
        canonical.scheme = "https"
        canonical.host = host
        canonical.port = parts.port == 443 ? nil : parts.port
        guard let url = canonical.url else { throw WorkspaceError.invalidAddress }
        origin = url
    }

    func contains(_ url: URL) -> Bool { URLPolicy.sameOrigin(origin, url) }
}

enum WorkspaceError: Error { case invalidAddress }

struct AppleSignInRequest: Equatable { let id: String; let nonce: String }

enum URLPolicy {
    static let account = URL(string: "https://auth.qoopia.ai/profile?app=ios")!

    static func accountWorkspace(_ url: URL, from source: URL?) -> Workspace? {
        guard let source, sameOrigin(account, source),
              var parts = URLComponents(url: url, resolvingAgainstBaseURL: false),
              parts.path == "/dashboard", parts.query == "signin=account", parts.fragment == nil else { return nil }
        parts.query = nil
        return parts.url.flatMap { try? Workspace($0.absoluteString) }
    }

    /// Any spelling of this device: 2130706433, 0177.0.0.1, 0.0.0.0, ::1, ::ffff:127.0.0.1.
    static func loopback(_ host: String) -> Bool {
        var v4 = in_addr()
        if inet_aton(host, &v4) == 1 { let address = UInt32(bigEndian: v4.s_addr); return address >> 24 == 127 || address == 0 }
        var v6 = in6_addr()
        guard inet_pton(AF_INET6, host.trimmingCharacters(in: CharacterSet(charactersIn: "[]")), &v6) == 1 else { return false }
        let bytes = withUnsafeBytes(of: v6) { Array($0) }
        if bytes[0..<15].allSatisfy({ $0 == 0 }) { return bytes[15] <= 1 }
        return bytes[0..<10].allSatisfy({ $0 == 0 }) && bytes[10] == 0xff && bytes[11] == 0xff && (bytes[12] == 127 || bytes[12...15].allSatisfy({ $0 == 0 }))
    }

    static func sameOrigin(_ lhs: URL, _ rhs: URL) -> Bool {
        lhs.scheme == "https" && rhs.scheme == "https" &&
        lhs.host?.lowercased() == rhs.host?.lowercased() &&
        (lhs.port ?? 443) == (rhs.port ?? 443) && rhs.user == nil && rhs.password == nil
    }

    /// Retry reloads the shown page only when it belongs to the active workspace or is the account page.
    /// After a failed switch the web view still holds the previous workspace's page: the active one is opened instead.
    static func reloadsInPlace(_ current: URL?, active: Workspace?) -> Bool {
        guard let current else { return false }
        return active?.contains(current) == true || sameOrigin(account, current)
    }

    /// A file the page builds itself (URL.createObjectURL) is a blob: URL whose origin is the inner URL.
    static func owner(_ url: URL) -> URL {
        url.scheme?.lowercased() == "blob" ? URL(string: String(url.absoluteString.dropFirst(5))) ?? url : url
    }

    static func workspaceLink(_ url: URL, from source: URL? = nil) -> Workspace? {
        // Strip only the known install hint from our profile. Never import a credential URL.
        // Any other site's home page (a link in a chat answer) opens in Safari, not as a workspace offer:
        // only the install hint or a link on the account page names a workspace.
        let fromAccount = source.map { sameOrigin(account, $0) } ?? false
        guard var parts = URLComponents(url: url, resolvingAgainstBaseURL: false),
              parts.query == "install=1" || parts.query == nil && fromAccount, parts.fragment == nil else { return nil }
        parts.query = nil
        return parts.url.flatMap { try? Workspace($0.absoluteString) }
    }

    static let appleNative = URL(string: "https://auth.qoopia.ai/apple/native")!

    /// Native Sign in with Apple, requested only by the account page with its own request ID and nonce.
    static func appleSignIn(_ url: URL, from source: URL?) -> AppleSignInRequest? {
        guard url.scheme == "qoopia-app", url.host == "apple-sign-in", url.path.isEmpty, url.fragment == nil,
              let source, sameOrigin(account, source),
              let items = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems, items.count == 2,
              let id = items.first(where: { $0.name == "request" })?.value,
              let nonce = items.first(where: { $0.name == "nonce" })?.value,
              [id, nonce].allSatisfy({ $0.range(of: #"^[A-Za-z0-9_-]{43}$"#, options: .regularExpression) != nil }) else { return nil }
        return AppleSignInRequest(id: id, nonce: nonce)
    }

    static func safeExternal(_ url: URL) -> Bool {
        ["https", "mailto", "tg"].contains(url.scheme?.lowercased() ?? "") &&
        url.user == nil && url.password == nil
    }
}

/// One server-side sign-out: the request and the answers that mean «no session remains there».
struct SignOutCall: Sendable {
    let host: String
    let request: URLRequest
    let accepted: Set<Int>
}

extension URLPolicy {
    static let accountLogout = URL(string: "https://auth.qoopia.ai/profile/logout")!

    /// Cookies WebKit would send to `url`: host-only or domain match, path prefix, Secure only over HTTPS, not expired.
    static func cookies(_ cookies: [HTTPCookie], for url: URL, now: Date = Date()) -> [HTTPCookie] {
        guard let host = url.host?.lowercased() else { return [] }
        let path = url.path.isEmpty ? "/" : url.path
        return cookies.filter { cookie in
            let domain = cookie.domain.lowercased()
            let domainMatches = domain.hasPrefix(".")
                ? host == String(domain.dropFirst()) || host.hasSuffix(domain)
                : host == domain
            let cookiePath = cookie.path.isEmpty ? "/" : cookie.path
            let pathMatches = path == cookiePath || path.hasPrefix(cookiePath.hasSuffix("/") ? cookiePath : cookiePath + "/")
            return domainMatches && pathMatches && (!cookie.isSecure || url.scheme == "https") && (cookie.expiresDate.map { $0 > now } ?? true)
        }
    }

    /// Server-side sign-out for every session this iPhone holds: each saved workspace's dashboard session
    /// (POST /api/dashboard/logout, as the dashboard's own Sign out does) and the Qoopia account
    /// (POST /profile/logout). A server where this iPhone holds no cookie is not called.
    static func signOutCalls(workspaces: [Workspace], cookies all: [HTTPCookie], now: Date = Date()) -> [SignOutCall] {
        func call(_ url: URL, origin: URL, accepted: Set<Int>, json: Bool) -> SignOutCall? {
            let sent = cookies(all, for: url, now: now)
            guard !sent.isEmpty, let host = url.host else { return nil }
            var request = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 15)
            request.httpMethod = "POST"
            request.httpShouldHandleCookies = false
            for (name, value) in HTTPCookie.requestHeaderFields(with: sent) { request.setValue(value, forHTTPHeaderField: name) }
            request.setValue(origin.absoluteString, forHTTPHeaderField: "Origin")
            if json {
                request.setValue("application/json", forHTTPHeaderField: "Content-Type")
                request.httpBody = Data("{}".utf8)
            } else {
                // The workspace refuses a cookie-only logout without the header a no-cors request cannot send.
                request.setValue("1", forHTTPHeaderField: "X-Qoopia-CSRF")
            }
            return SignOutCall(host: host, request: request, accepted: accepted)
        }
        var calls: [SignOutCall] = []
        for workspace in workspaces {
            // 200 is returned once the cookie is cleared, and the session version is raised when the cookie was valid.
            if let logout = call(workspace.origin.appendingPathComponent("api/dashboard/logout"), origin: workspace.origin, accepted: [200], json: false) {
                calls.append(logout)
            }
        }
        // 401: the account session had already ended on the server.
        if let account = call(accountLogout, origin: URL(string: "https://auth.qoopia.ai")!, accepted: [200, 401], json: true) {
            calls.append(account)
        }
        return calls
    }
}
