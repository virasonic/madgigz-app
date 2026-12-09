import UIKit
import Capacitor

class SceneDelegate: UIResponder, UIWindowSceneDelegate {
    var window: UIWindow?

    func scene(_ scene: UIScene, willConnectTo session: UISceneSession, options connectionOptions: UIScene.ConnectionOptions) {
        guard let windowScene = scene as? UIWindowScene else { return }

        window = UIWindow(windowScene: windowScene)
        window?.rootViewController = MadGigzBridgeViewController()
        window?.makeKeyAndVisible()

        SceneDelegateProxy.shared.scene(scene, willConnectTo: session, options: connectionOptions)
    }

    func scene(_ scene: UIScene, openURLContexts URLContexts: Set<UIOpenURLContext>) {
        SceneDelegateProxy.shared.scene(scene, openURLContexts: URLContexts)
    }

    func scene(_ scene: UIScene, continue userActivity: NSUserActivity) {
        SceneDelegateProxy.shared.scene(scene, continue: userActivity)
    }
}

/// The app's one view controller.
///
/// In the App Store build (Debug / Release) this is a plain
/// CAPBridgeViewController: everything inside `#if STAGING` is compiled out, so
/// the real app contains no staging URL and no way to be pointed at one.
///
/// In the "MGZ Staging" build (scheme "MadGigz Staging", see ios/staging.xcconfig
/// and docs/staging.md) it loads the staging web app instead of madgigz.app. The
/// override lives here in native code, keyed on a compile flag that only the
/// Staging configuration sets, rather than in capacitor.config.json: that file
/// is generated, shared by every build, and "forgot to sync it back before
/// archiving" would ship staging to the App Store.
class MadGigzBridgeViewController: CAPBridgeViewController {
    #if STAGING
    private static let stagingOrigin = "https://madgigz-app-git-staging-aura-sonic.vercel.app"

    override func instanceDescriptor() -> InstanceDescriptor {
        let descriptor = super.instanceDescriptor()
        // Origin only, no query: Capacitor treats a navigation as "inside the app"
        // when its URL starts with this string, and hands anything else to Safari.
        descriptor.serverURL = Self.stagingOrigin
        // Safari's Web Inspector, which a Release-style build otherwise turns off.
        // Being able to see the console on a real phone is the point of this app.
        descriptor.isWebDebuggable = true
        return descriptor
    }

    /// The Vercel protection-bypass secret baked in from ios/staging.secrets.xcconfig,
    /// or nil when that file is missing or still holds the example placeholder.
    private static var bypassSecret: String? {
        guard
            let secret = Bundle.main.object(forInfoDictionaryKey: "MGZStagingBypassSecret") as? String,
            !secret.isEmpty,
            !secret.hasPrefix("paste-")
        else { return nil }
        return secret
    }

    override func viewDidLoad() {
        super.viewDidLoad()

        // Staging is behind Vercel Authentication, which redirects to a login a
        // webview can't complete. Vercel's "Protection Bypass for Automation"
        // accepts a secret as a query parameter and, asked to, answers with a
        // cookie plus a redirect back to the clean URL - so one first request
        // carrying it unlocks every later page, script and server action.
        // super.viewDidLoad() has just started loading the bare origin; this load
        // supersedes it before that request can come back.
        guard
            let secret = Self.bypassSecret,
            var components = URLComponents(string: Self.stagingOrigin + "/")
        else { return }
        components.queryItems = [
            URLQueryItem(name: "x-vercel-protection-bypass", value: secret),
            URLQueryItem(name: "x-vercel-set-bypass-cookie", value: "true"),
        ]
        if let url = components.url {
            _ = webView?.load(URLRequest(url: url))
        }
    }

    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)

        // Without the secret the webview is sitting on Vercel's login wall, and
        // since it's MadGigz's own JS that dismisses the splash, the app would
        // just freeze on the logo. Say what's wrong instead.
        guard Self.bypassSecret == nil, presentedViewController == nil else { return }
        let alert = UIAlertController(
            title: "Staging secret missing",
            message: "This build can't get past Vercel's login without the protection-bypass secret. "
                + "Add it to ios/staging.secrets.xcconfig (see staging.secrets.xcconfig.example) and build again.",
            preferredStyle: .alert
        )
        alert.addAction(UIAlertAction(title: "OK", style: .default))
        present(alert, animated: true)
    }
    #endif
}
