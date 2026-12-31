// oalpEditor for macOS: a document window around index.html.
import Cocoa
import WebKit
import UniformTypeIdentifiers

@objc(OalpDocument)
final class OalpDocument: NSDocument, WKScriptMessageHandler, WKNavigationDelegate, WKUIDelegate {
    private var text: String?      // nil: a new document, which starts with the sample
    private var web: WKWebView?
    private var ready = false

    override class var autosavesInPlace: Bool { false }

    override func makeWindowControllers() {
        let config = WKWebViewConfiguration()
        config.userContentController.add(self, name: "host")
        let web = WKWebView(frame: .zero, configuration: config)
        web.navigationDelegate = self
        web.uiDelegate = self
        self.web = web
        let window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 1100, height: 740),
                              styleMask: [.titled, .closable, .miniaturizable, .resizable],
                              backing: .buffered, defer: false)
        window.minSize = NSSize(width: 640, height: 420)
        window.contentView = web
        window.center()
        window.isReleasedWhenClosed = false
        let controller = NSWindowController(window: window)
        controller.shouldCascadeWindows = true
        addWindowController(controller)
        let page = Bundle.main.url(forResource: "index", withExtension: "html", subdirectory: "editor")!
        web.loadFileURL(page, allowingReadAccessTo: page.deletingLastPathComponent())
    }

    override func close() {
        // The web view keeps its message handler, and so this document, alive.
        web?.configuration.userContentController.removeScriptMessageHandler(forName: "host")
        super.close()
    }

    // MARK: Page <-> document

    func userContentController(_ c: WKUserContentController, didReceive message: WKScriptMessage) {
        guard let body = message.body as? [String: Any] else { return }
        switch body["t"] as? String {
        case "ready":
            ready = true
            showInPage()
        case "text":
            guard let new = body["text"] as? String, new != text else { return }
            text = new
            updateChangeCount(.changeDone)
        case "stick": StickUpdater.shared.look(for: self)
        case "stickLatest": StickUpdater.shared.lookUpRelease(for: self)
        case "stickSave", "stickUpdate": StickUpdater.shared.handle(body, from: self)
        default: break
        }
    }

    private func showInPage() {
        guard ready, let web else { return }
        if let text {
            web.callAsyncJavaScript("App.open(text, name, files)",
                                    arguments: ["text": text, "name": displayName ?? "", "files": folder()], in: nil, in: .page)
        } else {
            web.callAsyncJavaScript("App.open(App.sample(), ''); return App.sample()", arguments: [:], in: nil, in: .page) { result in
                if self.text == nil, case .success(let sample) = result { self.text = sample as? String }
            }
        }
        web.window?.makeFirstResponder(web)
    }

    // Names next to the file, so that a misspelled launch can be pointed out.
    private func folder() -> Any {
        guard let dir = fileURL?.deletingLastPathComponent(),
              let names = try? FileManager.default.contentsOfDirectory(atPath: dir.path) else { return NSNull() }
        return names.filter { !$0.hasPrefix(".") }
    }

    // Calls App.stick.<function>(value, more) in the page.
    func stickPage(_ function: String, _ value: Any?, _ more: Any? = nil) {
        web?.callAsyncJavaScript("App.stick[f](a, b)", arguments: ["f": function, "a": value ?? NSNull(), "b": more ?? NSNull()], in: nil, in: .page)
    }

    private func js(_ code: String) { web?.evaluateJavaScript(code) }

    // MARK: Files

    override func data(ofType typeName: String) throws -> Data { Data((text ?? "").utf8) }

    override func read(from data: Data, ofType typeName: String) throws {
        text = String(decoding: data, as: UTF8.self)
        showInPage()
    }

    override func save(to url: URL, ofType type: String, for op: NSDocument.SaveOperationType,
                       completionHandler: @escaping (Error?) -> Void) {
        super.save(to: url, ofType: type, for: op) { error in
            if error == nil {
                self.web?.callAsyncJavaScript("App.saved(name, files)",
                                              arguments: ["name": self.displayName ?? "", "files": self.folder()], in: nil, in: .page)
            }
            completionHandler(error)
        }
    }

    override func fileNameExtension(forType typeName: String, saveOperation: NSDocument.SaveOperationType) -> String? { "OALP" }

    // MARK: Menu

    @objc func undoEdit(_ sender: Any?) { js("App.undo()") }
    @objc func redoEdit(_ sender: Any?) { js("App.redo()") }
    @objc func runProgram(_ sender: Any?) { js("App.run()") }
    @objc func openStick(_ sender: Any?) { js("App.stick.open()") }
    @objc func showText(_ sender: Any?) { js("App.view('text')") }
    @objc func showBlocks(_ sender: Any?) { js("App.view('blocks')") }

    // The page's confirm() questions.
    func webView(_ w: WKWebView, runJavaScriptConfirmPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo,
                 completionHandler: @escaping (Bool) -> Void) {
        let alert = NSAlert()
        alert.messageText = message
        alert.addButton(withTitle: "OK")
        alert.addButton(withTitle: "Cancel")
        completionHandler(alert.runModal() == .alertFirstButtonReturn)
    }

    // Links never leave the page.
    func webView(_ w: WKWebView, decidePolicyFor action: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        decisionHandler(action.request.url?.isFileURL == true ? .allow : .cancel)
    }
}

final class AppDelegate: NSObject, NSApplicationDelegate {
    func applicationWillFinishLaunching(_ n: Notification) { NSApp.mainMenu = makeMenu() }
    func applicationDidFinishLaunching(_ n: Notification) { NSApp.activate(ignoringOtherApps: true) }

    private func makeMenu() -> NSMenu {
        let bar = NSMenu()
        func menu(_ title: String, _ items: [NSMenuItem]) {
            let m = NSMenu(title: title), holder = NSMenuItem()
            items.forEach(m.addItem)
            holder.submenu = m
            bar.addItem(holder)
        }
        func item(_ title: String, _ action: Selector?, _ key: String = "", _ mods: NSEvent.ModifierFlags = .command) -> NSMenuItem {
            let i = NSMenuItem(title: title, action: action, keyEquivalent: key)
            i.keyEquivalentModifierMask = mods
            return i
        }
        menu("oalpEditor", [
            item("About oalpEditor", #selector(NSApplication.orderFrontStandardAboutPanel(_:))), .separator(),
            item("Hide oalpEditor", #selector(NSApplication.hide(_:)), "h"), .separator(),
            item("Quit oalpEditor", #selector(NSApplication.terminate(_:)), "q")])
        menu("File", [
            item("New", #selector(NSDocumentController.newDocument(_:)), "n"),
            item("Open…", #selector(NSDocumentController.openDocument(_:)), "o"), .separator(),
            item("Close", #selector(NSWindow.performClose(_:)), "w"),
            item("Save…", #selector(NSDocument.save(_:)), "s"),
            item("Save As…", #selector(NSDocument.saveAs(_:)), "s", [.command, .shift]),
            item("Revert to Saved", #selector(NSDocument.revertToSaved(_:)))])
        menu("Edit", [
            item("Undo", #selector(OalpDocument.undoEdit(_:)), "z"),
            item("Redo", #selector(OalpDocument.redoEdit(_:)), "z", [.command, .shift]), .separator(),
            item("Cut", #selector(NSText.cut(_:)), "x"),
            item("Copy", #selector(NSText.copy(_:)), "c"),
            item("Paste", #selector(NSText.paste(_:)), "v"),
            item("Select All", #selector(NSText.selectAll(_:)), "a")])
        menu("Program", [
            item("Run Preview", #selector(OalpDocument.runProgram(_:)), "r"), .separator(),
            item("Text", #selector(OalpDocument.showText(_:)), "1"),
            item("Blocks", #selector(OalpDocument.showBlocks(_:)), "2")])
        menu("Stick", [item("Settings and Update…", #selector(OalpDocument.openStick(_:)), "u")])
        menu("Window", [
            item("Minimize", #selector(NSWindow.performMiniaturize(_:)), "m"),
            item("Zoom", #selector(NSWindow.performZoom(_:)))])
        return bar
    }
}

// OALP needs straight quotes, so macOS must not turn them into curly ones.
for key in ["WebAutomaticQuoteSubstitutionEnabled", "WebAutomaticDashSubstitutionEnabled",
            "WebAutomaticTextReplacementEnabled", "WebAutomaticSpellingCorrectionEnabled",
            "NSAutomaticQuoteSubstitutionEnabled", "NSAutomaticDashSubstitutionEnabled"] {
    UserDefaults.standard.set(false, forKey: key)
}
let app = NSApplication.shared
let delegate = AppDelegate()
app.delegate = delegate
app.setActivationPolicy(.regular)
app.run()
