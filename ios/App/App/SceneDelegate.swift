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
/// In the App Store build (Debug / Release) everything inside `#if STAGING` is
/// compiled out, so the real app contains no staging URL and no way to be
/// pointed at one.
///
/// In the "MGZ Staging" build (scheme "MadGigz Staging", docs/staging.md) it
/// loads the staging web app instead of madgigz.app. The override lives here in
/// native code, keyed on a compile flag that only the Staging configuration
/// sets, rather than in capacitor.config.json: that file is generated, shared
/// by every build, and "forgot to sync it back before archiving" would ship
/// staging to the App Store.
///
/// Nothing here deals with staging's lock. The site asks for its access code on
/// an ordinary page (/staging-access), which the webview shows like any other.
class MadGigzBridgeViewController: CAPBridgeViewController {
    /// App-local plugins. Capacitor only auto-registers the ones that come from
    /// packages; anything written in this target is added by hand here.
    override func capacitorDidLoad() {
        bridge?.registerPluginInstance(LibraryPickerPlugin())
    }

    #if STAGING
    private static let stagingOrigin = "https://madgigz-app-git-staging-aura-sonic.vercel.app"

    override func instanceDescriptor() -> InstanceDescriptor {
        let descriptor = super.instanceDescriptor()
        // Origin only, no path or query: Capacitor treats a navigation as "inside
        // the app" when its URL starts with this string, and hands anything else
        // to Safari.
        descriptor.serverURL = Self.stagingOrigin
        // Safari's Web Inspector, which a Release-style build otherwise turns off.
        // Being able to see the console on a real phone is the point of this app.
        descriptor.isWebDebuggable = true
        return descriptor
    }
    #endif
}
