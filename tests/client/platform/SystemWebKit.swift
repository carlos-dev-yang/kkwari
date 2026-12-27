// Independent macOS system WKWebView test. No Safari data store, UI or preferences.
import Cocoa
import Foundation
import WebKit

func send(_ object: [String: Any]) {
  let json = try! JSONSerialization.data(withJSONObject: object)
  FileHandle.standardOutput.write(json)
  FileHandle.standardOutput.write(Data([10]))
}
@MainActor
final class Harness: NSObject, WKScriptMessageHandler {
  var views: [Int: WKWebView] = [:]
  var nextID = 0
  let dataStore = WKWebsiteDataStore.nonPersistent()
  func userContentController(
    _ userContentController: WKUserContentController, didReceive message: WKScriptMessage
  ) {
    if let text = message.body as? String { send(["event": text]) }
  }
  func handle(_ data: Data) async {
    var id = 0
    do {
      let req = try JSONSerialization.jsonObject(with: data) as! [String: Any]
      id = req["id"] as! Int
      let key = req["view"] as? Int ?? -1
      let cmd = req["cmd"] as! String
      let v = views[key]
      var result: Any = NSNull()
      switch cmd {
      case "ready":
        result =
          Bundle(for: WKWebView.self).object(forInfoDictionaryKey: "CFBundleVersion") as? String
          ?? "unknown"
      case "new":
        nextID += 1
        let options = WKWebViewConfiguration()
        options.websiteDataStore = dataStore
        let uc = options.userContentController
        uc.add(self, name: "diagnose")
        let check = #"""
          addEventListener("error",e=>window.webkit.messageHandlers.diagnose.postMessage(e.message || 'error'))
          addEventListener("unhandledrejection",e=>window.webkit.messageHandlers.diagnose.postMessage(String(e.reason)))
          addEventListener("securitypolicyviolation",e=>window.webkit.messageHandlers.diagnose.postMessage(e.violatedDirective))
          """#
        uc.addUserScript(
          WKUserScript(source: check, injectionTime: .atDocumentStart, forMainFrameOnly: true))
        let page = WKWebView(
          frame: NSRect(x: 0, y: 0, width: 1440, height: 1000), configuration: options)
        if #available(macOS 14.0, *) {
          page.configuration.preferences.inactiveSchedulingPolicy = .none
        }
        views[nextID] = page
        result = nextID
      case "size":
        v!.setFrameSize(NSSize(width: req["width"] as! Int, height: req["height"] as! Int))
      case "go":
        let u = URL(string: req["url"] as! String)!
        guard u.host == "127.0.0.1" && u.scheme == "http" else {
          throw NSError(domain: "loopback only", code: 7)
        }
        v!.load(URLRequest(url: u))
      case "run":
        let value = try await v!.evaluateJavaScript(req["source"] as! String)
        result = value ?? NSNull()
      case "close":
        guard let page = views.removeValue(forKey: key) else {
          throw NSError(domain: "unknown view", code: 9)
        }
        page.stopLoading()
        page.configuration.userContentController.removeScriptMessageHandler(forName: "diagnose")
        result = views.count
      case "finish":
        for view in views.values { view.stopLoading() }
        views.removeAll()
        send(["id": id, "result": true])
        exit(0)
      default: throw NSError(domain: "unknown command", code: 8)
      }
      send(["id": id, "result": result])
    } catch { send(["id": id, "error": String(describing: error).prefix(460).description]) }
  }
}

let app = NSApplication.shared
app.setActivationPolicy(.prohibited)
let harness = Harness()
DispatchQueue.global(qos: .userInitiated).async {
  while let line = readLine() {
    let data = Data(line.utf8)
    Task { @MainActor in await harness.handle(data) }
  }
  exit(0)
}
app.run()
