// Qoopia for Mac: the owner's dashboard in its own window, and the installation behind it. On every start the app asks
// the program inside it (`qoopia desktop`) for the dashboard: a first start sets Qoopia up or moves a 5.0 installation,
// an app update puts the new program in place; a Mac that uses another server (remote.json) opens that server. The
// answer is an address with a one-time code that signs the window in. The Q in the menu bar keeps Qoopia at hand:
// sections, a phone's sign-in as a QR code, the public address, updates (Sparkle), open at login, quit.
// Built by scripts/build-desktop.sh.
import AppKit
import CoreImage
import ServiceManagement
import WebKit
#if canImport(Sparkle)
import Sparkle
#endif

/// The approved Graphite Q, filled exactly as drawn (DESIGN.md); the menu bar draws it as a template image.
let markPath = "M44.1 10.68C36.26 12.36 29.78 15.88 23.86 21.8C15.46 30.2 10.9 40.36 9.94 52.36C7.78 81.56 32.82 102.84 59.7 94.44C63.7 93.24 71.3 89.4 71.3 88.6C71.3 88.36 69.7 86.2 67.7 83.72L64.1 79.16L59.14 81.16C45.94 86.52 31.38 80.84 25.22 67.96C22.1 61.4 21.62 52.36 24.1 45.08C32.58 19.56 64.1 15.72 75.46 38.84C77.94 43.8 78.1 44.76 78.1 52.2C78.1 59.32 77.86 60.76 75.86 65C74.66 67.64 73.06 70.36 72.34 71.16C71.22 72.44 71.46 72.92 75.22 77.72L79.3 83V93.8V104.6H84.9H90.5L90.74 81.56C90.98 48.2 90.9 44.68 89.3 39.4C85.14 24.76 74.66 14.28 60.5 10.6C54.82 9.16 50.98 9.16 44.1 10.68Z"

func markImage(size: CGFloat) -> NSImage {
    let ns = markPath as NSString
    let tokens = try! NSRegularExpression(pattern: "[MLCHVZ]|-?[0-9]+(?:\\.[0-9]+)?").matches(in: markPath, range: NSRange(location: 0, length: ns.length)).map { ns.substring(with: $0.range) }
    let path = CGMutablePath()
    var i = 0
    func n() -> CGFloat { defer { i += 1 }; return CGFloat(Double(tokens[i]) ?? 0) }
    while i < tokens.count {
        let command = tokens[i]; i += 1
        switch command {
        case "M": path.move(to: CGPoint(x: n(), y: n()))
        case "C": let a = CGPoint(x: n(), y: n()), b = CGPoint(x: n(), y: n()), c = CGPoint(x: n(), y: n()); path.addCurve(to: c, control1: a, control2: b)
        case "L": path.addLine(to: CGPoint(x: n(), y: n()))
        case "H": path.addLine(to: CGPoint(x: n(), y: path.currentPoint.y))
        case "V": path.addLine(to: CGPoint(x: path.currentPoint.x, y: n()))
        case "Z": path.closeSubpath()
        default: break
        }
    }
    let box = path.boundingBoxOfPath
    let image = NSImage(size: NSSize(width: size, height: size), flipped: true) { rect in
        guard let ctx = NSGraphicsContext.current?.cgContext else { return false }
        let scale = min((rect.width - 2) / box.width, (rect.height - 2) / box.height)
        ctx.translateBy(x: (rect.width - box.width * scale) / 2 - box.minX * scale, y: (rect.height - box.height * scale) / 2 - box.minY * scale)
        ctx.scaleBy(x: scale, y: scale)
        ctx.addPath(path)
        ctx.setFillColor(NSColor.black.cgColor)
        ctx.fillPath()
        return true
    }
    image.isTemplate = true
    image.accessibilityDescription = "Qoopia"
    return image
}

/// A plain page in the window's own style, for the moments before and instead of the dashboard.
func page(_ title: String, _ text: String, button: String? = nil) -> String {
    let esc = { (s: String) in s.replacingOccurrences(of: "&", with: "&amp;").replacingOccurrences(of: "<", with: "&lt;") }
    return """
    <!doctype html><meta charset="utf-8"><meta name="color-scheme" content="light dark"><style>
    :root{color-scheme:light dark}body{font:14px -apple-system,system-ui;display:grid;place-items:center;height:100vh;margin:0;background:light-dark(#f6f4ef,#111110);color:light-dark(#1d1c1a,#f2efe9)}
    div{max-width:420px;text-align:center;padding:24px}h2{font-weight:600;font-size:19px;margin:0 0 10px}p{opacity:.72;line-height:1.55;margin:0 0 18px;white-space:pre-line}
    button{font:inherit;padding:7px 18px;border-radius:8px;border:1px solid currentColor;background:none;color:inherit;cursor:pointer}
    </style><div><h2>\(esc(title))</h2><p>\(esc(text))</p>\(button.map { "<button onclick=\"location.href='qoopia:retry'\">\(esc($0))</button>" } ?? "")</div>
    """
}

final class App: NSObject, NSApplicationDelegate, WKNavigationDelegate, WKUIDelegate {
    var window: NSWindow!
    var web: WKWebView!
    var status: NSStatusItem!
    var loginItem: NSMenuItem!
    var addressItem: NSMenuItem!
    var home: URL?
    var legacy: Process?
    var preparing = false
    let store = UserDefaults.standard
    #if canImport(Sparkle)
    var updater: SPUStandardUpdaterController?
    #endif
    /// The program inside the app: Qoopia itself (server, CLI, setup).
    let program = Bundle.main.resourceURL!.appendingPathComponent("qoopia/qoopia")

    func applicationDidFinishLaunching(_ note: Notification) {
        buildMenu()
        buildStatusItem()
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .default()
        config.applicationNameForUserAgent = "QoopiaDesktop/6"
        web = WKWebView(frame: .zero, configuration: config)
        web.navigationDelegate = self
        web.uiDelegate = self
        web.allowsBackForwardNavigationGestures = true
        web.pageZoom = store.object(forKey: "zoom") as? CGFloat ?? 1
        window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 1180, height: 800), styleMask: [.titled, .closable, .miniaturizable, .resizable],
                          backing: .buffered, defer: false)
        window.title = "Qoopia"
        window.minSize = NSSize(width: 420, height: 480)
        window.contentView = web
        window.isReleasedWhenClosed = false
        window.center()
        window.setFrameAutosaveName("QoopiaMain")
        window.makeKeyAndOrderFront(nil)
        #if canImport(Sparkle)
        if Bundle.main.object(forInfoDictionaryKey: "SUPublicEDKey") != nil {
            updater = SPUStandardUpdaterController(startingUpdater: true, updaterDelegate: nil, userDriverDelegate: nil)
        }
        #endif
        prepare()
        NSApp.activate(ignoringOtherApps: true)
    }

    func applicationWillTerminate(_ note: Notification) { legacy?.terminate() }

    func applicationShouldHandleReopen(_ app: NSApplication, hasVisibleWindows: Bool) -> Bool {
        if !hasVisibleWindows { window.makeKeyAndOrderFront(nil) }
        return true
    }

    /// Runs the program inside the app with arguments, off the main thread; the last line of its output is JSON.
    func ask(_ args: [String], _ done: @escaping ([String: Any]) -> Void) {
        DispatchQueue.global(qos: .userInitiated).async {
            let p = Process(), out = Pipe()
            p.executableURL = self.program
            p.arguments = args
            p.standardOutput = out
            p.standardError = FileHandle.nullDevice
            var answer: [String: Any] = ["error": "START", "message": "Qoopia could not start its program."]
            if (try? p.run()) != nil {
                let data = out.fileHandleForReading.readDataToEndOfFile()
                p.waitUntilExit()
                let text = String(decoding: data, as: UTF8.self).trimmingCharacters(in: .whitespacesAndNewlines)
                let last = text.split(separator: "\n").last.map(String.init) ?? text
                if let j = (try? JSONSerialization.jsonObject(with: Data(text.utf8))) as? [String: Any] { answer = j }
                else if let j = (try? JSONSerialization.jsonObject(with: Data(last.utf8))) as? [String: Any] { answer = j }
            }
            DispatchQueue.main.async { done(answer) }
        }
    }

    /// The dashboard: set up, moved or updated first when needed, then signed in with a one-time code.
    func prepare() {
        if preparing { return }
        preparing = true
        web.loadHTMLString(page("Opening Qoopia", "A first start sets Qoopia up on this Mac, or moves your Qoopia 5.0 with all its memory. It takes up to a minute."), baseURL: nil)
        ask(["desktop"]) { r in
            self.preparing = false
            if let raw = r["url"] as? String, let url = URL(string: raw) {
                var base = URLComponents(url: url, resolvingAgainstBaseURL: false)!
                base.queryItems = nil
                self.home = base.url
                self.web.load(URLRequest(url: url))
                self.refreshAddress()
                return
            }
            let message = r["message"] as? String ?? "Qoopia could not open."
            if let old = r["fallback"] as? String { self.openLegacy(old, because: message) }
            else { self.web.loadHTMLString(page("Qoopia could not open", message, button: "Try again"), baseURL: nil) }
        }
    }

    /// A move to 6.0 that did not pass leaves 5.0 and its file as they were: its own program opens it as before.
    func openLegacy(_ path: String, because reason: String) {
        let p = Process(), out = Pipe()
        p.executableURL = URL(fileURLWithPath: path)
        p.arguments = ["open", "--desktop"]
        p.standardOutput = out
        p.standardError = FileHandle.nullDevice
        var buffer = ""
        out.fileHandleForReading.readabilityHandler = { h in
            let chunk = String(decoding: h.availableData, as: UTF8.self)
            if chunk.isEmpty { h.readabilityHandler = nil; return }
            DispatchQueue.main.async {
                buffer += chunk
                for line in buffer.split(separator: "\n") {
                    guard let j = (try? JSONSerialization.jsonObject(with: Data(line.utf8))) as? [String: Any], j["event"] as? String == "workspace",
                          let raw = j["url"] as? String, let url = URL(string: raw), ["127.0.0.1", "localhost"].contains(url.host ?? "") else { continue }
                    self.home = url
                    self.web.load(URLRequest(url: url))
                    buffer = ""
                }
            }
        }
        legacy = p
        if (try? p.run()) == nil { web.loadHTMLString(page("Qoopia could not open", reason, button: "Try again"), baseURL: nil); return }
        let alert = NSAlert()
        alert.messageText = "Qoopia stays on 5.0 for now"
        alert.informativeText = reason + "\n\nYour data is unchanged and Qoopia 5.0 keeps working. The move is tried again at the next start."
        alert.beginSheetModal(for: window) { _ in }
    }

    // The Q in the menu bar: Qoopia stays at hand when its window is closed.
    func buildStatusItem() {
        status = NSStatusBar.system.statusItem(withLength: NSStatusItem.squareLength)
        status.button?.image = markImage(size: 18)
        status.button?.toolTip = "Qoopia"
        let menu = NSMenu()
        func add(_ title: String, _ action: Selector, _ key: String = "") -> NSMenuItem {
            let item = menu.addItem(withTitle: title, action: action, keyEquivalent: key)
            item.target = self
            return item
        }
        _ = add("Open Qoopia", #selector(showWindow))
        menu.addItem(.separator())
        for (title, view) in [("Overview", "overview"), ("Conversations", "agentcomm"), ("Agents", "agents"), ("Memory", "memory")] {
            add(title, #selector(openSection(_:))).representedObject = view
        }
        menu.addItem(.separator())
        _ = add("Connect iPhone…", #selector(connectPhone))
        addressItem = add("Public Address", #selector(toggleAddress))
        _ = add("Open in Browser", #selector(openInBrowser))
        menu.addItem(.separator())
        _ = add("Check for Updates…", #selector(checkUpdates))
        loginItem = add("Open at Login", #selector(toggleLogin))
        loginItem.state = SMAppService.mainApp.status == .enabled ? .on : .off
        menu.addItem(.separator())
        let quit = menu.addItem(withTitle: "Quit Qoopia", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
        quit.target = NSApp
        status.menu = menu
    }

    @objc func showWindow() {
        window.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)
    }

    @objc func openSection(_ sender: NSMenuItem) {
        guard let home = home, var parts = URLComponents(url: home, resolvingAgainstBaseURL: false) else { return prepare() }
        let view = sender.representedObject as? String ?? "overview"
        parts.queryItems = view == "overview" ? nil : [URLQueryItem(name: "view", value: view)]
        if let url = parts.url { web.load(URLRequest(url: url)) }
        showWindow()
    }

    /// A phone signs in by scanning a code: the address it reaches with a one-time code, ten minutes, once.
    @objc func connectPhone() {
        ask(["desktop", "--phone"]) { r in
            let alert = NSAlert()
            guard let raw = r["url"] as? String, let qr = self.qrImage(raw) else {
                alert.messageText = "A phone cannot reach Qoopia yet"
                alert.informativeText = r["message"] as? String ?? "Try again in a moment."
                alert.runModal()
                return
            }
            alert.messageText = "Scan with the iPhone camera"
            alert.informativeText = "The dashboard opens and remembers the phone. The code works once, for ten minutes. Then Share, Add to Home Screen."
            let view = NSImageView(frame: NSRect(x: 0, y: 0, width: 220, height: 220))
            view.image = qr
            alert.accessoryView = view
            alert.addButton(withTitle: "Done")
            alert.addButton(withTitle: "Copy Link")
            if alert.runModal() == .alertSecondButtonReturn {
                NSPasteboard.general.clearContents()
                NSPasteboard.general.setString(raw, forType: .string)
            }
        }
    }

    func qrImage(_ text: String) -> NSImage? {
        guard let f = CIFilter(name: "CIQRCodeGenerator") else { return nil }
        f.setValue(Data(text.utf8), forKey: "inputMessage")
        f.setValue("M", forKey: "inputCorrectionLevel")
        guard let ci = f.outputImage?.transformed(by: CGAffineTransform(scaleX: 8, y: 8)) else { return nil }
        let rep = NSCIImageRep(ciImage: ci), image = NSImage(size: NSSize(width: 220, height: 220))
        image.addRepresentation(rep)
        return image
    }

    /// The public address (https://c-….qoopia.ai): ChatGPT, claude.ai and a phone reach this Mac through it.
    func refreshAddress() {
        guard FileManager.default.fileExists(atPath: program.path) else { return }
        ask(["tunnel", "status"]) { r in
            let url = r["url"] as? String
            self.addressItem.state = url == nil ? .off : .on
            self.addressItem.toolTip = url.map { "MCP address: \($0)/mcp" }
        }
    }

    @objc func toggleAddress() {
        let on = addressItem.state == .off
        let alert = NSAlert()
        alert.messageText = on ? "Turn on the public address?" : "Turn off the public address?"
        alert.informativeText = on
            ? "This Mac gets an address like https://c-….qoopia.ai through Cloudflare. ChatGPT and claude.ai connect to it, and a phone opens the dashboard there. No account is needed; off gives it back, and on brings the same address again."
            : "ChatGPT, claude.ai and phones outside this Mac stop reaching Qoopia until it is on again. The address stays yours."
        alert.addButton(withTitle: on ? "Turn On" : "Turn Off")
        alert.addButton(withTitle: "Cancel")
        guard alert.runModal() == .alertFirstButtonReturn else { return }
        ask(["tunnel", on ? "on" : "off"]) { r in
            self.refreshAddress()
            let done = NSAlert()
            if let mcp = r["mcp"] as? String {
                done.messageText = "The public address is on"
                done.informativeText = "MCP address for ChatGPT and claude.ai:\n\(mcp)\n\nAdd it as a connector there, then approve the connection in Qoopia, Connections."
                done.addButton(withTitle: "Copy Address")
                done.addButton(withTitle: "Done")
                if done.runModal() == .alertFirstButtonReturn { NSPasteboard.general.clearContents(); NSPasteboard.general.setString(mcp, forType: .string) }
            } else if r["off"] == nil {
                done.messageText = "The public address did not change"
                done.informativeText = r["message"] as? String ?? r["error"] as? String ?? "Try again in a moment."
                done.runModal()
            }
        }
    }

    @objc func checkUpdates() {
        #if canImport(Sparkle)
        if let updater = updater { return updater.checkForUpdates(nil) }
        #endif
        let alert = NSAlert()
        alert.messageText = "This copy of Qoopia does not update itself"
        alert.informativeText = "Download the current version from qoopia.ai."
        alert.runModal()
    }

    @objc func toggleLogin() {
        do {
            if SMAppService.mainApp.status == .enabled { try SMAppService.mainApp.unregister() } else { try SMAppService.mainApp.register() }
        } catch {
            let alert = NSAlert()
            alert.messageText = "Qoopia could not change Open at Login"
            alert.informativeText = error.localizedDescription
            alert.runModal()
        }
        loginItem.state = SMAppService.mainApp.status == .enabled ? .on : .off
    }

    // Pages of this Qoopia stay in the window; everything else opens in the default browser.
    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        guard let url = action.request.url else { return decisionHandler(.cancel) }
        if url.scheme == "qoopia" { prepare(); return decisionHandler(.cancel) }
        if url.scheme == "about" || (url.host == home?.host && url.port == home?.port) { return decisionHandler(.allow) }
        if ["https", "http", "mailto"].contains(url.scheme ?? "") { NSWorkspace.shared.open(url) }
        decisionHandler(.cancel)
    }

    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration, for action: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        if let url = action.request.url { NSWorkspace.shared.open(url) }
        return nil
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        window.title = webView.url?.scheme == "about" ? "Qoopia" : webView.title?.replacingOccurrences(of: " · Qoopia", with: "") ?? "Qoopia"
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        if (error as NSError).code == NSURLErrorCancelled { return }
        let local = home?.host == "127.0.0.1"
        webView.loadHTMLString(page("Qoopia is not reachable", local ? "The Qoopia service on this Mac did not answer." : "Check that this Mac is online and can reach your Qoopia server.", button: "Try again"), baseURL: nil)
    }

    func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (Bool) -> Void) {
        let alert = NSAlert()
        alert.messageText = message
        alert.addButton(withTitle: "OK")
        alert.addButton(withTitle: "Cancel")
        alert.beginSheetModal(for: window) { completionHandler($0 == .alertFirstButtonReturn) }
    }

    func webView(_ webView: WKWebView, runJavaScriptAlertPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping () -> Void) {
        let alert = NSAlert()
        alert.messageText = message
        alert.beginSheetModal(for: window) { _ in completionHandler() }
    }

    @objc func reload() { if web.url == nil || web.url?.scheme == "about" { prepare() } else { web.reload() } }
    @objc func goHome() { if let home = home { web.load(URLRequest(url: home)) } else { prepare() } }
    @objc func goBack() { web.goBack() }
    @objc func goForward() { web.goForward() }
    @objc func zoomIn() { setZoom(web.pageZoom + 0.1) }
    @objc func zoomOut() { setZoom(web.pageZoom - 0.1) }
    @objc func zoomReset() { setZoom(1) }
    func setZoom(_ z: CGFloat) { web.pageZoom = min(2, max(0.6, z)); store.set(web.pageZoom, forKey: "zoom") }
    @objc func openInBrowser() { if let u = web.url, u.scheme?.hasPrefix("http") == true { NSWorkspace.shared.open(u) } }

    func buildMenu() {
        let main = NSMenu()
        func menu(_ title: String, _ items: [NSMenuItem]) {
            let holder = NSMenuItem()
            let m = NSMenu(title: title)
            items.forEach { m.addItem($0) }
            holder.submenu = m
            main.addItem(holder)
        }
        func item(_ title: String, _ action: Selector?, _ key: String, _ mods: NSEvent.ModifierFlags = .command) -> NSMenuItem {
            let i = NSMenuItem(title: title, action: action, keyEquivalent: key)
            i.keyEquivalentModifierMask = mods
            return i
        }
        let updates = item("Check for Updates…", #selector(checkUpdates), "")
        updates.target = self
        menu("Qoopia", [item("About Qoopia", #selector(NSApplication.orderFrontStandardAboutPanel(_:)), ""), updates, .separator(),
                        item("Hide Qoopia", #selector(NSApplication.hide(_:)), "h"), item("Hide Others", #selector(NSApplication.hideOtherApplications(_:)), "h", [.command, .option]),
                        .separator(), item("Quit Qoopia", #selector(NSApplication.terminate(_:)), "q")])
        menu("Edit", [item("Undo", Selector(("undo:")), "z"), item("Redo", Selector(("redo:")), "z", [.command, .shift]), .separator(),
                      item("Cut", #selector(NSText.cut(_:)), "x"), item("Copy", #selector(NSText.copy(_:)), "c"), item("Paste", #selector(NSText.paste(_:)), "v"),
                      item("Select All", #selector(NSText.selectAll(_:)), "a")])
        let view: [NSMenuItem] = [item("Reload", #selector(reload), "r"), item("Overview", #selector(goHome), "1"), .separator(),
                                  item("Back", #selector(goBack), "["), item("Forward", #selector(goForward), "]"), .separator(),
                                  item("Actual Size", #selector(zoomReset), "0"), item("Zoom In", #selector(zoomIn), "+"), item("Zoom Out", #selector(zoomOut), "-"),
                                  .separator(), item("Open in Browser", #selector(openInBrowser), "o", [.command, .shift])]
        view.forEach { if $0.action != nil { $0.target = self } }
        menu("View", view)
        menu("Window", [item("Minimize", #selector(NSWindow.performMiniaturize(_:)), "m"), item("Close", #selector(NSWindow.performClose(_:)), "w")])
        NSApp.mainMenu = main
    }
}

let app = NSApplication.shared
let delegate = App()
app.delegate = delegate
app.setActivationPolicy(.regular)
app.run()
