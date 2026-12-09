import Capacitor
import PhotosUI
import UIKit
import UniformTypeIdentifiers
import WebKit

/// Lets the web app swap iOS's three-option upload menu ("Photo Library / Take
/// Photo or Video / Choose File") for the Photos picker itself (#243).
///
/// The Upload button in the post flow is a plain `<input type="file">`. WebKit
/// answers one of those with that menu, and nothing in HTML removes it. From iOS
/// 18.4 the app may answer instead, through `WKUIDelegate`'s open-panel method -
/// and whatever it hands back arrives in the page as an ordinary `File`, so the
/// web upload path doesn't change at all.
///
/// But that method is all-or-nothing: implement it and EVERY file input in the
/// app comes here, including ones that want a CSV or a PDF, and it isn't told
/// which kind of file was asked for. So it is switched on only while the page
/// asks for it (`LibraryPicker.setEnabled`), by putting a stand-in delegate in
/// front of Capacitor's and taking it out again afterwards. Everywhere else, and
/// on anything older than iOS 18.4, file inputs behave exactly as before.
@objc(LibraryPickerPlugin)
class LibraryPickerPlugin: CAPInstancePlugin, CAPBridgedPlugin {
    let identifier = "LibraryPickerPlugin"
    let jsName = "LibraryPicker"
    let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "setEnabled", returnType: CAPPluginReturnPromise)
    ]

    /// Kept for the plugin's lifetime once made: `WKWebView.uiDelegate` is weak.
    private var standIn: NSObject?
    private var navigationObserver: NSObjectProtocol?

    override func load() {
        LibraryPickerFiles.clear()
        // A full page load means whichever screen asked for the picker is gone
        // without having said so. Don't leave it on for the next page.
        navigationObserver = NotificationCenter.default.addObserver(
            forName: .capacitorDecidePolicyForNavigationAction, object: nil, queue: .main
        ) { [weak self] note in
            guard let action = note.object as? WKNavigationAction,
                  action.targetFrame?.isMainFrame == true
            else { return }
            self?.apply(enabled: false)
        }
    }

    deinit {
        if let navigationObserver { NotificationCenter.default.removeObserver(navigationObserver) }
    }

    @objc func setEnabled(_ call: CAPPluginCall) {
        let enabled = call.getBool("enabled", false)
        DispatchQueue.main.async {
            call.resolve(["supported": self.apply(enabled: enabled)])
        }
    }

    /// Returns whether this iOS can do it at all.
    @discardableResult
    private func apply(enabled: Bool) -> Bool {
        guard #available(iOS 18.4, *), let webView = bridge?.webView else { return false }

        if enabled {
            if webView.uiDelegate is LibraryPickerUIDelegate { return true }
            let delegate = (standIn as? LibraryPickerUIDelegate) ?? LibraryPickerUIDelegate()
            delegate.inner = webView.uiDelegate
            delegate.presenter = bridge?.viewController
            standIn = delegate
            webView.uiDelegate = delegate
        } else if let delegate = webView.uiDelegate as? LibraryPickerUIDelegate {
            webView.uiDelegate = delegate.inner
        }
        return true
    }
}

/// Stands in front of Capacitor's own UI delegate. Everything except the open
/// panel is passed straight through to it, so alerts, new-window requests and
/// the camera/microphone permission answer all keep working as they did.
@available(iOS 18.4, *)
private final class LibraryPickerUIDelegate: NSObject, WKUIDelegate, PHPickerViewControllerDelegate,
    UIAdaptivePresentationControllerDelegate {
    weak var inner: (any WKUIDelegate)?
    weak var presenter: UIViewController?

    private var pending: (([URL]?) -> Void)?
    private var spinner: UIView?

    override func responds(to aSelector: Selector!) -> Bool {
        super.responds(to: aSelector) || (inner?.responds(to: aSelector) ?? false)
    }

    override func forwardingTarget(for aSelector: Selector!) -> Any? {
        if let inner, inner.responds(to: aSelector) { return inner }
        return super.forwardingTarget(for: aSelector)
    }

    func webView(
        _ webView: WKWebView,
        runOpenPanelWith parameters: WKOpenPanelParameters,
        initiatedByFrame frame: WKFrameInfo,
        completionHandler: @escaping @MainActor ([URL]?) -> Void
    ) {
        // WebKit requires the handler to be called exactly once, whatever happens.
        guard pending == nil, let presenter else {
            completionHandler(nil)
            return
        }
        pending = completionHandler
        LibraryPickerFiles.clear()

        // No `photoLibrary:` argument, so this runs out of process and needs no
        // photo-library permission: the app only ever sees what gets picked.
        var configuration = PHPickerConfiguration()
        configuration.filter = .any(of: [.images, .videos])
        configuration.selectionLimit = 1
        // Hand videos over as they are stored. The default re-encodes them first,
        // which for a few minutes of 4K is a long silent wait - and Cloudflare
        // Stream re-encodes on arrival anyway.
        configuration.preferredAssetRepresentationMode = .current

        let picker = PHPickerViewController(configuration: configuration)
        picker.delegate = self
        presenter.present(picker, animated: true) {
            picker.presentationController?.delegate = self
        }
    }

    func picker(_ picker: PHPickerViewController, didFinishPicking results: [PHPickerResult]) {
        picker.dismiss(animated: true)
        guard let provider = results.first?.itemProvider else {
            finish(nil)
            return
        }

        if provider.hasItemConformingToTypeIdentifier(UTType.movie.identifier) {
            showSpinner()
            provider.loadFileRepresentation(forTypeIdentifier: UTType.movie.identifier) { [weak self] url, _ in
                // The URL is only good inside this block, so copy before leaving it.
                let copy = url.flatMap { LibraryPickerFiles.keep($0, suggestedName: provider.suggestedName) }
                DispatchQueue.main.async { self?.finish(copy.map { [$0] }) }
            }
        } else if provider.canLoadObject(ofClass: UIImage.self) {
            showSpinner()
            // Through UIImage rather than the stored file: a HEIC straight off the
            // camera roll won't display in Chrome or on Android, and the web input
            // this replaces handed over a JPEG too.
            provider.loadObject(ofClass: UIImage.self) { [weak self] object, _ in
                let copy = (object as? UIImage).flatMap {
                    LibraryPickerFiles.keepJPEG($0, suggestedName: provider.suggestedName)
                }
                DispatchQueue.main.async { self?.finish(copy.map { [$0] }) }
            }
        } else {
            finish(nil)
        }
    }

    /// Swiped away rather than cancelled with the button.
    func presentationControllerDidDismiss(_ presentationController: UIPresentationController) {
        finish(nil)
    }

    private func finish(_ urls: [URL]?) {
        spinner?.removeFromSuperview()
        spinner = nil
        guard let handler = pending else { return }
        pending = nil
        handler(urls)
    }

    /// Copying a long video out of the library (or down from iCloud) takes a
    /// moment, and the page can't know it has started until the file arrives.
    private func showSpinner() {
        guard spinner == nil, let host = presenter?.view else { return }
        let dim = UIView(frame: host.bounds)
        dim.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        dim.backgroundColor = UIColor.black.withAlphaComponent(0.55)
        let indicator = UIActivityIndicatorView(style: .large)
        indicator.color = .white
        indicator.center = CGPoint(x: dim.bounds.midX, y: dim.bounds.midY)
        indicator.autoresizingMask = [
            .flexibleLeftMargin, .flexibleRightMargin, .flexibleTopMargin, .flexibleBottomMargin
        ]
        indicator.startAnimating()
        dim.addSubview(indicator)
        host.addSubview(dim)
        spinner = dim
    }
}

/// Where a picked item waits for the page to read it. One pick at a time, so
/// the folder is emptied at launch and before each new pick; the page reads the
/// file when it uploads, which is after the pick but before the next one.
private enum LibraryPickerFiles {
    private static var folder: URL {
        FileManager.default.temporaryDirectory.appendingPathComponent("library-picks", isDirectory: true)
    }

    static func clear() {
        try? FileManager.default.removeItem(at: folder)
    }

    private static func destination(suggestedName: String?, ext: String) -> URL? {
        do {
            try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        } catch {
            return nil
        }
        // The name reaches the web page, which falls back to its extension when a
        // file's type goes missing - so keep it plain and keep the extension.
        let cleaned = (suggestedName ?? "")
            .components(separatedBy: CharacterSet.alphanumerics.union(CharacterSet(charactersIn: "-_ ")).inverted)
            .joined()
            .trimmingCharacters(in: .whitespaces)
        let base = cleaned.isEmpty ? "library-\(Int(Date().timeIntervalSince1970))" : cleaned
        return folder.appendingPathComponent(base).appendingPathExtension(ext)
    }

    static func keep(_ source: URL, suggestedName: String?) -> URL? {
        let ext = source.pathExtension.isEmpty ? "mov" : source.pathExtension.lowercased()
        guard let target = destination(suggestedName: suggestedName, ext: ext) else { return nil }
        try? FileManager.default.removeItem(at: target)
        do {
            try FileManager.default.copyItem(at: source, to: target)
            return target
        } catch {
            return nil
        }
    }

    static func keepJPEG(_ image: UIImage, suggestedName: String?) -> URL? {
        guard let data = image.jpegData(compressionQuality: 0.9),
              let target = destination(suggestedName: suggestedName, ext: "jpg")
        else { return nil }
        do {
            try data.write(to: target, options: .atomic)
            return target
        } catch {
            return nil
        }
    }
}
