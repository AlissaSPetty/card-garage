import UIKit
import Capacitor

/// Card Garage's bridge view controller (Main.storyboard's root).
///
/// Turns on WKWebView's edge-swipe back/forward gesture. The app has no browser
/// chrome, and the SPA's in-app navigation is real history (pushState), so the
/// standard iOS swipe-from-the-left-edge gesture is the native "back" a user
/// expects — without it the only way back from a deep page is the page's own
/// back link, where one exists.
class MainViewController: CAPBridgeViewController {
    override func capacitorDidLoad() {
        webView?.allowsBackForwardNavigationGestures = true
    }
}
