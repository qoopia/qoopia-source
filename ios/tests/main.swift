import Foundation

func reject(_ input: String) { precondition((try? Workspace(input)) == nil, "Accepted unsafe workspace: \(input)") }

for address in ["https://qoopia.ai.", "https://auth.qoopia.ai.", "https://c-abc.qoopia.ai.", "https://2130706433", "https://0177.0.0.1", "https://0.0.0.0", "https://[::ffff:127.0.0.1]", "https://[::]", "http://workspace.example", "https://user:secret@workspace.example", "https://workspace.example/dashboard?token=secret", "https://workspace.example/mcp", "https://localhost", "https://127.0.0.1", "https://[::1]", "https://auth.qoopia.ai", "https://qoopia.ai", "https://c-example.qoopia.ai", "javascript:alert(1)", "https://workspace.example/#secret"] { reject(address) }
let workspace = try Workspace(" https://WORKSPACE.example:443/dashboard ")
precondition(workspace.origin.absoluteString == "https://workspace.example")
precondition(workspace.contains(URL(string: "https://workspace.example/api/dashboard/files/1")!))
precondition(!workspace.contains(URL(string: "https://workspace.example.evil.test/dashboard")!))
precondition(!workspace.contains(URL(string: "https://workspace.example:444/dashboard")!))
precondition(!workspace.contains(URL(string: "http://workspace.example/dashboard")!))
precondition(URLPolicy.workspaceLink(URL(string: "https://workspace.example/dashboard?install=1")!) == workspace)
precondition(URLPolicy.workspaceLink(URL(string: "https://workspace.example/dashboard?token=secret")!) == nil)
precondition(URLPolicy.workspaceLink(URLPolicy.account) == nil)
// A plain link to another site's home page is not a workspace offer; on the account page it is.
precondition(URLPolicy.workspaceLink(URL(string: "https://github.com/")!) == nil)
precondition(URLPolicy.workspaceLink(URL(string: "https://workspace.example/dashboard")!, from: URL(string: "https://evil.test/")) == nil)
precondition(URLPolicy.workspaceLink(URL(string: "https://workspace.example/dashboard")!, from: URLPolicy.account) == workspace)
precondition(!URLPolicy.safeExternal(URL(string: "file:///private/data")!))
precondition(!URLPolicy.safeExternal(URL(string: "http://workspace.example")!))
precondition(URLPolicy.safeExternal(URL(string: "https://claude.ai/oauth")!))
// Connection, memory and bridge files are built in the page and downloaded from a blob: URL.
precondition(workspace.contains(URLPolicy.owner(URL(string: "blob:https://workspace.example/4f8a2c1e-0b7d-4a51-9c3e-1d2f3a4b5c6d")!)))
precondition(!workspace.contains(URLPolicy.owner(URL(string: "blob:https://evil.test/4f8a2c1e-0b7d-4a51-9c3e-1d2f3a4b5c6d")!)))
precondition(!workspace.contains(URLPolicy.owner(URL(string: "blob:null/4f8a2c1e")!)))
precondition(!workspace.contains(URL(string: "blob:https://workspace.example/4f8a2c1e")!))
precondition((try? Workspace("https://workspace.example.")) == workspace)
precondition((try? Workspace("https://10.0.0.5")) != nil)
// Retry after a failed switch: the web view still holds the previous workspace's page, which must not come back.
let other = try Workspace("https://other.example")
precondition(URLPolicy.reloadsInPlace(workspace.dashboard, active: workspace))
precondition(!URLPolicy.reloadsInPlace(workspace.dashboard, active: other))
precondition(!URLPolicy.reloadsInPlace(workspace.dashboard, active: nil))
precondition(URLPolicy.reloadsInPlace(URLPolicy.account, active: other))
precondition(URLPolicy.reloadsInPlace(URLPolicy.account, active: nil))
precondition(!URLPolicy.reloadsInPlace(nil, active: workspace))
precondition(!URLPolicy.reloadsInPlace(URL(string: "https://evil.test/dashboard")!, active: workspace))
print("iOS workspace URL policy: passed")

let appleID = String(repeating: "a", count: 43), appleNonce = String(repeating: "B", count: 43)
let appleLink = URL(string: "qoopia-app://apple-sign-in?request=\(appleID)&nonce=\(appleNonce)")!
precondition(URLPolicy.appleSignIn(appleLink, from: URL(string: "https://auth.qoopia.ai/profile?app=ios")) == AppleSignInRequest(id: appleID, nonce: appleNonce))
precondition(URLPolicy.appleSignIn(appleLink, from: URL(string: "https://evil.test/profile")) == nil)
precondition(URLPolicy.appleSignIn(appleLink, from: workspace.dashboard) == nil)
precondition(URLPolicy.appleSignIn(appleLink, from: nil) == nil)
precondition(URLPolicy.appleSignIn(URL(string: "qoopia-app://apple-sign-in?request=short&nonce=\(appleNonce)")!, from: URLPolicy.account) == nil)
precondition(URLPolicy.appleSignIn(URL(string: "qoopia-app://apple-sign-in?request=\(appleID)&nonce=\(appleNonce)&token=x")!, from: URLPolicy.account) == nil)
precondition(URLPolicy.appleSignIn(URL(string: "qoopia-app://settings?request=\(appleID)&nonce=\(appleNonce)")!, from: URLPolicy.account) == nil)
precondition(URLPolicy.appleSignIn(URL(string: "https://auth.qoopia.ai/apple-sign-in?request=\(appleID)&nonce=\(appleNonce)")!, from: URLPolicy.account) == nil)
print("iOS Sign in with Apple link policy: passed")

precondition(URLPolicy.accountWorkspace(URL(string: "https://workspace.example/dashboard?signin=account")!, from: URLPolicy.account) == workspace)
precondition(URLPolicy.accountWorkspace(URL(string: "https://workspace.example/dashboard?signin=account")!, from: URL(string: "https://evil.test")) == nil)
precondition(URLPolicy.accountWorkspace(URL(string: "https://workspace.example/dashboard?signin=account&token=secret")!, from: URLPolicy.account) == nil)
precondition(URLPolicy.accountWorkspace(URL(string: "https://localhost/dashboard?signin=account")!, from: URLPolicy.account) == nil)
print("iOS account workspace policy: passed")

// Native sign-out: each server that issued a session to this iPhone is asked to end it.
func cookie(_ name: String, _ domain: String, path: String = "/", expires: Date? = nil) -> HTTPCookie {
    var properties: [HTTPCookiePropertyKey: Any] = [.name: name, .value: "v-" + name, .domain: domain, .path: path, .secure: "TRUE"]
    if let expires { properties[.expires] = expires }
    return HTTPCookie(properties: properties)!
}
let now = Date()
let jar = [
    cookie("__Host-qoopia_dashboard", "workspace.example"),
    cookie("__Host-qoopia_profile", "auth.qoopia.ai"),
    cookie("qoopia_language", ".qoopia.ai"),
    cookie("stale", "workspace.example", expires: now.addingTimeInterval(-60)),
    cookie("narrow", "workspace.example", path: "/files"),
    cookie("foreign", "evil.test"),
]
let logoutURL = workspace.origin.appendingPathComponent("api/dashboard/logout")
precondition(URLPolicy.cookies(jar, for: logoutURL, now: now).map(\.name) == ["__Host-qoopia_dashboard"])
precondition(Set(URLPolicy.cookies(jar, for: URLPolicy.accountLogout, now: now).map(\.name)) == ["__Host-qoopia_profile", "qoopia_language"])
precondition(URLPolicy.cookies(jar, for: URL(string: "https://notqoopia.ai/profile/logout")!, now: now).isEmpty)
let calls = URLPolicy.signOutCalls(workspaces: [workspace, other], cookies: jar, now: now)
precondition(calls.map(\.host) == ["workspace.example", "auth.qoopia.ai"], "only servers holding this iPhone's session are called")
let workspaceCall = calls[0].request, accountCall = calls[1].request
precondition(workspaceCall.httpMethod == "POST" && workspaceCall.url == URL(string: "https://workspace.example/api/dashboard/logout"))
precondition(workspaceCall.value(forHTTPHeaderField: "X-Qoopia-CSRF") == "1")
precondition(workspaceCall.value(forHTTPHeaderField: "Origin") == "https://workspace.example")
precondition(workspaceCall.value(forHTTPHeaderField: "Cookie") == "__Host-qoopia_dashboard=v-__Host-qoopia_dashboard")
precondition(!workspaceCall.httpShouldHandleCookies)
precondition(calls[0].accepted == [200])
precondition(accountCall.httpMethod == "POST" && accountCall.url == URLPolicy.accountLogout)
precondition(accountCall.value(forHTTPHeaderField: "Origin") == "https://auth.qoopia.ai")
precondition(accountCall.value(forHTTPHeaderField: "Content-Type") == "application/json" && accountCall.httpBody == Data("{}".utf8))
precondition(accountCall.value(forHTTPHeaderField: "Cookie")?.contains("v-__Host-qoopia_dashboard") == false)
precondition(calls[1].accepted == [200, 401])
precondition(URLPolicy.signOutCalls(workspaces: [workspace], cookies: [], now: now).isEmpty)
let ported = try Workspace("https://workspace.example:8443")
let portedCall = URLPolicy.signOutCalls(workspaces: [ported], cookies: [cookie("s", "workspace.example")], now: now)
precondition(portedCall.first?.request.value(forHTTPHeaderField: "Origin") == "https://workspace.example:8443")
print("iOS native sign-out requests: passed")
