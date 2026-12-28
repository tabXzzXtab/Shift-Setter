import UIKit
import Capacitor

/// Capacitor's own controller, with the scroll view a native screen has.
class MainViewController: CAPBridgeViewController {
    private var pageColour: NSKeyValueObservation?

    override func capacitorDidLoad() {
        super.capacitorDidLoad()
        guard let webView = webView else { return }

        // Capacitor sets bounces = false with no option for it. The page itself
        // turns it off again under dialogs and the tour, with
        // overscroll-behavior (src/app/globals.css).
        webView.scrollView.bounces = true
        webView.scrollView.alwaysBounceVertical = true

        // What a bounce uncovers is the scroll view. Capacitor paints it one
        // fixed colour; this keeps it the page's own, so the orange greeting
        // does not open onto a light band.
        pageColour = webView.observe(\.underPageBackgroundColor) { webView, _ in
            webView.scrollView.backgroundColor = webView.underPageBackgroundColor
        }
    }
}

class SceneDelegate: UIResponder, UIWindowSceneDelegate {
    var window: UIWindow?

    func scene(_ scene: UIScene, willConnectTo session: UISceneSession, options connectionOptions: UIScene.ConnectionOptions) {
        guard let windowScene = scene as? UIWindowScene else { return }

        window = UIWindow(windowScene: windowScene)
        window?.rootViewController = MainViewController()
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
