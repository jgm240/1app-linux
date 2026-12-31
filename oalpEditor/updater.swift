// Works on 1app Linux sticks for the Stick page: finds them, saves 1APPCFG.TXT,
// and updates the system from the newest GitHub release or a file.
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
    private var release: Release?
    private var panel: NSPanel?
    private let bar = NSProgressIndicator()
    private let label = NSTextField(labelWithString: "")
    private var cancel: (() -> Void)?
    private var downloaded: ((Result<URL, Error>) -> Void)?

    private weak var page: OalpDocument?

    // MARK: Stick page

    func look(for page: OalpDocument) {
        sendSticks(to: page)
        lookUpRelease(for: page)
    }

    func lookUpRelease(for page: OalpDocument) {
        fetchRelease { release, problem in
            self.release = release
            page.stickPage("showLatest", release.map { ["version": $0.version, "size": $0.size] }, problem)
        }
    }

    private func sendSticks(to page: OalpDocument) {
        page.stickPage("show", Self.findSticks().map { s -> [String: Any] in
            let names = (try? FileManager.default.contentsOfDirectory(atPath: s.url.path)) ?? []
            return ["path": s.url.path, "name": s.name, "version": s.version ?? "",
                    "config": Self.config(of: s) ?? "", "files": names.filter { !$0.hasPrefix(".") }]
        })
    }

    static func config(of stick: Stick) -> String? {
        (try? Data(contentsOf: stick.url.appendingPathComponent("1APPCFG.TXT"))).map { String(decoding: $0, as: UTF8.self) }
    }

    func handle(_ body: [String: Any], from page: OalpDocument) {
        // Only ever touch a disk that is still a 1app Linux stick.
        guard let path = body["path"] as? String, let stick = Self.findSticks().first(where: { $0.url.path == path }) else {
            page.stickPage("saved", "The stick is no longer connected.")
            return
        }
        if body["t"] as? String == "stickSave" {
            guard let config = body["config"] as? String else { return }
            guard Self.config(of: stick) == body["before"] as? String else {
                page.stickPage("saved", "1APPCFG.TXT was changed by something else. Click Refresh and try again.")
                return
            }
            do {
                try Data(config.utf8).write(to: stick.url.appendingPathComponent("1APPCFG.TXT"), options: .atomic)
                page.stickPage("saved", nil, config)
            } catch { page.stickPage("saved", error.localizedDescription) }
            return
        }
        guard !busy else { panel?.makeKeyAndOrderFront(nil); return }
        busy = true
        self.page = page
        if body["file"] as? Bool == true { chooseFile(for: stick) }
        else if let release { download(release, for: stick) }
        else { busy = false }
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

    // Gives the release, or the reason why there is none.
    private func fetchRelease(_ done: @escaping (Release?, String?) -> Void) {
        var request = URLRequest(url: latest, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 10)
        request.setValue("oalpEditor", forHTTPHeaderField: "User-Agent")
        URLSession.shared.dataTask(with: request) { data, response, error in
            var release: Release?
            let status = (response as? HTTPURLResponse)?.statusCode ?? 0
            if let data, let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
               let tag = json["tag_name"] as? String,
               let asset = (json["assets"] as? [[String: Any]])?.first(where: { $0["name"] as? String == "1app-update.zip" }),
               let link = asset["browser_download_url"] as? String, let url = URL(string: link), url.scheme == "https",
               let digest = asset["digest"] as? String, digest.hasPrefix("sha256:") {
                release = Release(version: tag.hasPrefix("v") ? String(tag.dropFirst()) : tag, url: url,
                                  size: (asset["size"] as? NSNumber)?.int64Value ?? 0, sha256: String(digest.dropFirst(7)))
            }
            let problem: String? = release != nil ? nil
                : error.map { "GitHub could not be reached: \($0.localizedDescription)" }
                ?? (status == 404 ? "There is no published version on GitHub yet."
                    : status == 403 || status == 429 ? "GitHub allows no more requests from this network for now. Try again in an hour."
                    : status == 200 ? "The newest release on GitHub has no update file."
                    : "GitHub answered with error \(status).")
            DispatchQueue.main.async { done(release, problem) }
        }.resume()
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
        if let page { sendSticks(to: page) }
        let version = Self.findSticks().first { $0.url == stick.url }?.version
        let alert = NSAlert()
        alert.messageText = "The stick is up to date"
        alert.informativeText = "“\(stick.name)” now has 1app Linux \(version ?? ""). Eject it before you unplug it."
        alert.addButton(withTitle: "Eject")
        alert.addButton(withTitle: "Keep It Connected")
        guard alert.runModal() == .alertFirstButtonReturn else { return }
        do { try NSWorkspace.shared.unmountAndEjectDevice(at: stick.url)
            if let page { sendSticks(to: page) }
        } catch { finish("The stick could not be ejected", error.localizedDescription) }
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
