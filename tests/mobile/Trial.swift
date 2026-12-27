// Local Simulator harness. The device never receives test logic via a web
// request. Only the three literal phase names can cross the file bridge.
import UIKit
import WebKit

@main
final class Trial: UIResponder, UIApplicationDelegate {
    func application(_ app: UIApplication, configurationForConnecting session: UISceneSession,
                     options: UIScene.ConnectionOptions) -> UISceneConfiguration {
        let config = UISceneConfiguration(name: nil, sessionRole: session.role)
        config.delegateClass = Screen.self
        return config
    }
}

final class Screen: UIResponder, UIWindowSceneDelegate, WKScriptMessageHandler, WKNavigationDelegate {
    var window: UIWindow?
    let documents = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0]
    var view: WKWebView!
    var last = ""
    var events = ""
    func emit(_ line: String) {
        events += line + "\n"
        try! events.write(to: documents.appendingPathComponent("events.jsonl"), atomically: true, encoding: .utf8)
    }
    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        if message.frameInfo.isMainFrame, let line = message.body as? String { emit(line) }
    }
    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        emit(#"{"stage":"failed","reason":"WKWebView terminated"}"#)
    }
    func webView(_ webView: WKWebView, didFailProvisionalNavigation _: WKNavigation!, withError error: Error) {
        emit(#"{"stage":"failed","reason":"WKWebView navigation failed"}"#)
    }
    func scene(_ scene: UIScene, willConnectTo session: UISceneSession, options: UIScene.ConnectionOptions) {
        guard let scene = scene as? UIWindowScene else { return }
        let page = URL(string: ProcessInfo.processInfo.environment["KKWARI_PAGE"]!)!
        precondition(page.scheme == "http" && page.host == "127.0.0.1" && page.port != nil && page.path == "/room")
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .nonPersistent()
        let script = try! String(contentsOf: Bundle.main.url(forResource: "room", withExtension: "js")!, encoding: .utf8)
        config.userContentController.addUserScript(WKUserScript(source: script, injectionTime: .atDocumentStart, forMainFrameOnly: true))
        config.userContentController.add(self, name: "check")
        let controller = UIViewController()
        let frame = UIWindow(windowScene: scene)
        view = WKWebView(frame: frame.bounds, configuration: config)
        view.navigationDelegate = self
        controller.view = view
        frame.rootViewController = controller
        self.window = frame
        frame.makeKeyAndVisible()
        view.load(URLRequest(url: page))
        Timer.scheduledTimer(timeInterval: 0.08, target: self, selector: #selector(advance), userInfo: nil, repeats: true)
    }
    @objc func advance() {
        if let phase = try? String(contentsOf: documents.appendingPathComponent("phase"), encoding: .utf8),
           ["resume", "offline", "order"].contains(phase), phase != last {
            view.evaluateJavaScript("window.kkwariPhase = '\(phase)'")
            last = phase
        }
    }
    func sceneDidEnterBackground(_ scene: UIScene) { emit(#"{"stage":"background"}"#) }
    func sceneDidBecomeActive(_ scene: UIScene) { emit(#"{"stage":"active"}"#) }
}
