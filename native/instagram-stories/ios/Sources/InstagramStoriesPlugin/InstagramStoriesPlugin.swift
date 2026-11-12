import Foundation
import Capacitor
import UIKit

// "Post to Instagram Stories" for the poster wall (#228). Instagram's own
// iOS hand-off is a URL scheme: put the image on the general pasteboard under
// `com.instagram.sharedSticker.backgroundImage`, then open
// `instagram-stories://share?source_application=<Meta app id>`. Instagram
// opens straight into the Stories composer with the image as the background.
// `canOpenURL` only answers truthfully if `instagram-stories` is listed under
// LSApplicationQueriesSchemes in the app's Info.plist.
@objc(InstagramStoriesPlugin)
public class InstagramStoriesPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "InstagramStoriesPlugin"
    public let jsName = "InstagramStories"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "isAvailable", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "shareToStory", returnType: CAPPluginReturnPromise)
    ]

    private static let shareURL = "instagram-stories://share"
    private static let backgroundImageKey = "com.instagram.sharedSticker.backgroundImage"
    private static let appIDKey = "com.instagram.sharedSticker.appID"

    @objc func isAvailable(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            let installed = URL(string: Self.shareURL).map { UIApplication.shared.canOpenURL($0) } ?? false
            call.resolve(["value": installed])
        }
    }

    @objc func shareToStory(_ call: CAPPluginCall) {
        guard let path = call.getString("path"), let fileURL = URL(string: path) else {
            call.reject("Must provide the path of the image to share", "INVALID")
            return
        }
        guard let appID = call.getString("sourceApplication"), !appID.isEmpty else {
            call.reject("Must provide the Meta app id as sourceApplication", "INVALID")
            return
        }
        guard let image = try? Data(contentsOf: fileURL), !image.isEmpty else {
            call.reject("Couldn't read the image at \(path)", "INVALID")
            return
        }
        var components = URLComponents(string: Self.shareURL)
        components?.queryItems = [URLQueryItem(name: "source_application", value: appID)]
        guard let url = components?.url else {
            call.reject("Couldn't build the Instagram URL", "FAILED")
            return
        }

        DispatchQueue.main.async {
            guard UIApplication.shared.canOpenURL(url) else {
                call.reject("Instagram is not installed", "UNAVAILABLE")
                return
            }
            // The pasteboard is how the image crosses into Instagram. It expires
            // on its own so the fan's clipboard isn't left holding a 1080x1920
            // JPEG for the rest of the day.
            let items: [[String: Any]] = [[
                Self.backgroundImageKey: image,
                Self.appIDKey: appID
            ]]
            let options: [UIPasteboard.OptionsKey: Any] = [
                .expirationDate: Date().addingTimeInterval(5 * 60)
            ]
            UIPasteboard.general.setItems(items, options: options)
            UIApplication.shared.open(url, options: [:]) { opened in
                if opened {
                    call.resolve(["value": true])
                } else {
                    call.reject("Couldn't open Instagram", "FAILED")
                }
            }
        }
    }
}
