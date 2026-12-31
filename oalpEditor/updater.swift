// Updates the system on a 1app Linux stick, from the newest GitHub release or a file.
// The work on the stick itself is done by update-stick.sh.
import Cocoa
import CryptoKit
import UniformTypeIdentifiers

private let latest = URL(string: "https://api.github.com/repos/jgm240/1app-linux/releases/latest")!

final class StickUpdater: NSObject, URLSessionDownloadDelegate {
    static let shared = StickUpdater()

    struct Stick {
        let url: URL
        let version: String?
        var name: String { url.lastPathComponent }
    }
    struct Release {
        let version: String, url: URL, size: Int64, sha256: String
    }

    private var busy = false
    private var panel: NSPanel?
    private let bar = NSProgressIndicator()
    private let label = NSTextField(labelWithString: "")
    private var cancel: (() -> Void)?
    private var downloaded: ((Result<URL, Error>) -> Void)?

    @objc func updateStick(_ sender: Any?) { start() }

    func start() {
        guard !busy else { panel?.makeKeyAndOrderFront(nil); return }
        busy = true
        let sticks = Self.findSticks()
        guard !sticks.isEmpty else {
            return finish("No 1app Linux stick found", "Plug in the stick and wait until it appears in the Finder.")
        }
        fetchRelease { release in self.ask(sticks, release) }
    }

    static func findSticks() -> [Stick] {
        let fm = FileManager.default
        let volumes = fm.mountedVolumeURLs(includingResourceValuesForKeys: nil, options: .skipHiddenVolumes) ?? []
        return volumes.filter { v in
            let has = { fm.fileExists(atPath: v.appendingPathComponent($0).path) }
            return has("1APPCFG.TXT") && (has("1app") || has("1app.old"))
        }.map { Stick(url: $0, version: version(in: try? String(contentsOf: $0.appendingPathComponent("1APPL.VER"), encoding: .utf8))) }
    }

    static func version(in text: String?) -> String? {
        text?.split(whereSeparator: \.isNewline).first { $0.hasPrefix("VERSION=") }.map { $0.dropFirst(8).trimmingCharacters(in: .whitespaces) }
    }

    private func fetchRelease(_ done: @escaping (Release?) -> Void) {
        var request = URLRequest(url: latest, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 10)
        request.setValue("oalpEditor", forHTTPHeaderField: "User-Agent")
        URLSession.shared.dataTask(with: request) { data, _, _ in
            var release: Release?
            if let data, let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
               let tag = json["tag_name"] as? String,
               let asset = (json["assets"] as? [[String: Any]])?.first(where: { $0["name"] as? String == "1app-update.zip" }),
               let link = asset["browser_download_url"] as? String, let url = URL(string: link), url.scheme == "https",
               let digest = asset["digest"] as? String, digest.hasPrefix("sha256:") {
                release = Release(version: tag.hasPrefix("v") ? String(tag.dropFirst()) : tag, url: url,
                                  size: (asset["size"] as? NSNumber)?.int64Value ?? 0, sha256: String(digest.dropFirst(7)))
            }
            DispatchQueue.main.async { done(release) }
        }.resume()
    }

    // MARK: Asking

    private func ask(_ sticks: [Stick], _ release: Release?) {
        let alert = NSAlert()
        alert.messageText = sticks.count == 1 ? "Update the stick “\(sticks[0].name)”?" : "Which stick do you want to update?"
        var lines = sticks.map { "On \($0.name): \($0.version.map { "version \($0)" } ?? "a version before 1.1")" }
        if let release {
            let size = ByteCountFormatter.string(fromByteCount: release.size, countStyle: .file)
            lines.append("Newest: version \(release.version) (\(size) download)")
            if sticks.count == 1, sticks[0].version == release.version { lines.append("The stick is up to date.") }
        } else {
            lines.append("The newest version could not be looked up. You can still use an update file.")
        }
        lines.append("\nYour settings, programs and saved files stay on the stick. Do not unplug it during the update.")
        alert.informativeText = lines.joined(separator: "\n")
        let choice = NSPopUpButton(frame: NSRect(x: 0, y: 0, width: 260, height: 26))
        if sticks.count > 1 {
            for s in sticks { choice.menu?.addItem(NSMenuItem(title: s.name, action: nil, keyEquivalent: "")) }
            alert.accessoryView = choice
        }
        if release != nil { alert.addButton(withTitle: "Download and Update") }
        alert.addButton(withTitle: "Use a File…")
        alert.addButton(withTitle: "Cancel").keyEquivalent = "\u{1b}"
        let answer = alert.runModal().rawValue - NSApplication.ModalResponse.alertFirstButtonReturn.rawValue + (release == nil ? 1 : 0)
        let stick = sticks[max(0, sticks.count > 1 ? choice.indexOfSelectedItem : 0)]
        if answer == 0, let release { download(release, for: stick) }
        else if answer == 1 { chooseFile(for: stick) }
        else { busy = false }
    }

    private func chooseFile(for stick: Stick) {
        let open = NSOpenPanel()
        open.allowedContentTypes = [.zip]
        open.message = "Choose 1app-update.zip"
        guard open.runModal() == .OK, let file = open.url else { busy = false; return }
        install(file, on: stick) {}
    }

    // MARK: Downloading

    private func download(_ release: Release, for stick: Stick) {
        showProgress("Downloading version \(release.version)")
        let session = URLSession(configuration: .ephemeral, delegate: self, delegateQueue: .main)
        let task = session.downloadTask(with: release.url)
        cancel = { task.cancel() }
        downloaded = { result in
            session.finishTasksAndInvalidate()
            self.downloaded = nil
            switch result {
            case .failure(let error):
                (error as? URLError)?.code == .cancelled ? self.close() : self.finish("The download failed", error.localizedDescription)
            case .success(let file):
                self.label.stringValue = "Checking the download"
                self.cancel = nil
                DispatchQueue.global().async {
                    let good = Self.sha256(file) == release.sha256
                    DispatchQueue.main.async {
                        let remove = { try? FileManager.default.removeItem(at: file); return }
                        if good { self.install(file, on: stick, then: remove) } else {
                            remove()
                            self.finish("The download is damaged", "Nothing was changed on the stick. Please try again.")
                        }
                    }
                }
            }
        }
        task.resume()
    }

    func urlSession(_ s: URLSession, downloadTask: URLSessionDownloadTask, didWriteData _: Int64, totalBytesWritten done: Int64, totalBytesExpectedToWrite all: Int64) {
        if all > 0 { bar.doubleValue = Double(done) / Double(all) * 100 }
    }

    func urlSession(_ s: URLSession, downloadTask: URLSessionDownloadTask, didFinishDownloadingTo location: URL) {
        // The file is deleted when this method returns, so move it now.
        let file = FileManager.default.temporaryDirectory.appendingPathComponent("1app-update-\(UUID().uuidString).zip")
        let ok = (downloadTask.response as? HTTPURLResponse)?.statusCode == 200
        do {
            guard ok else { throw URLError(.badServerResponse) }
            try FileManager.default.moveItem(at: location, to: file)
            downloaded?(.success(file))
        } catch { downloaded?(.failure(error)) }
    }

    func urlSession(_ s: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
        if let error { downloaded?(.failure(error)) }
    }

    static func sha256(_ file: URL) -> String? {
        guard let handle = try? FileHandle(forReadingFrom: file) else { return nil }
        var hash = SHA256()
        while let part = try? handle.read(upToCount: 1 << 22), !part.isEmpty { hash.update(data: part) }
        return hash.finalize().map { String(format: "%02x", $0) }.joined()
    }

    // MARK: Installing

    func install(_ file: URL, on stick: Stick, then cleanUp: @escaping () -> Void) {
        showProgress("Updating \(stick.name)")
        let process = Process(), out = Pipe(), err = Pipe()
        process.executableURL = Bundle.main.url(forResource: "update-stick", withExtension: "sh")
        process.arguments = [file.path, stick.url.path]
        process.standardOutput = out
        process.standardError = err
        cancel = { process.terminate() }
        var rest = ""
        out.fileHandleForReading.readabilityHandler = { handle in
            let text = String(decoding: handle.availableData, as: UTF8.self)
            DispatchQueue.main.async {
                var lines = (rest + text).components(separatedBy: "\n")
                rest = lines.removeLast()
                for line in lines {
                    if line.hasPrefix("PROGRESS ") { self.bar.doubleValue = Double(line.dropFirst(9)) ?? 0 } else { self.label.stringValue = line }
                }
            }
        }
        process.terminationHandler = { p in
            out.fileHandleForReading.readabilityHandler = nil
            let problem = String(decoding: err.fileHandleForReading.readDataToEndOfFile(), as: UTF8.self)
            DispatchQueue.main.async {
                cleanUp()
                if p.terminationStatus == 0 { self.offerEject(stick) }
                else { self.finish("The stick was not updated", problem.isEmpty ? "The update was cancelled. The old system is still on the stick." : problem) }
            }
        }
        do { try process.run() } catch { cleanUp(); finish("The stick was not updated", error.localizedDescription) }
    }

    private func offerEject(_ stick: Stick) {
        close()
        let version = Self.findSticks().first { $0.url == stick.url }?.version
        let alert = NSAlert()
        alert.messageText = "The stick is up to date"
        alert.informativeText = "“\(stick.name)” now has 1app Linux \(version ?? ""). Eject it before you unplug it."
        alert.addButton(withTitle: "Eject")
        alert.addButton(withTitle: "Keep It Connected")
        guard alert.runModal() == .alertFirstButtonReturn else { return }
        do { try NSWorkspace.shared.unmountAndEjectDevice(at: stick.url) } catch { finish("The stick could not be ejected", error.localizedDescription) }
    }

    // MARK: Windows

    private func showProgress(_ text: String) {
        label.stringValue = text
        bar.doubleValue = 0
        guard panel == nil else { return }
        bar.isIndeterminate = false
        let button = NSButton(title: "Cancel", target: self, action: #selector(cancelUpdate))
        let stack = NSStackView(views: [label, bar, button])
        stack.orientation = .vertical
        stack.alignment = .leading
        stack.spacing = 12
        stack.edgeInsets = NSEdgeInsets(top: 20, left: 20, bottom: 20, right: 20)
        bar.widthAnchor.constraint(equalToConstant: 380).isActive = true
        let p = NSPanel(contentRect: NSRect(x: 0, y: 0, width: 420, height: 130), styleMask: [.titled], backing: .buffered, defer: false)
        p.title = "Update Stick"
        p.isReleasedWhenClosed = false
        p.contentView = stack
        p.center()
        p.makeKeyAndOrderFront(nil)
        panel = p
    }

    @objc private func cancelUpdate() { cancel?() }

    private func close() {
        panel?.close()
        panel = nil
        cancel = nil
        busy = false
    }

    private func finish(_ title: String, _ text: String) {
        close()
        let alert = NSAlert()
        alert.messageText = title
        alert.informativeText = text
        alert.runModal()
    }
}
