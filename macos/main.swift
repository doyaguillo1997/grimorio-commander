import Cocoa
import WebKit

private func mimeType(for ext: String) -> String {
  switch ext.lowercased() {
  case "html", "htm":
    return "text/html; charset=utf-8"
  case "css":
    return "text/css; charset=utf-8"
  case "js", "mjs":
    return "text/javascript; charset=utf-8"
  case "json":
    return "application/json; charset=utf-8"
  case "svg":
    return "image/svg+xml"
  case "png":
    return "image/png"
  case "jpg", "jpeg":
    return "image/jpeg"
  case "ico":
    return "image/x-icon"
  default:
    return "application/octet-stream"
  }
}

final class AppSchemeHandler: NSObject, WKURLSchemeHandler {
  private let rootURL: URL
  private let rootPathPrefix: String

  init(root: URL) {
    self.rootURL = root.standardizedFileURL
    self.rootPathPrefix = self.rootURL.path.hasSuffix("/") ? self.rootURL.path : self.rootURL.path + "/"
    super.init()
  }

  func webView(_ webView: WKWebView, start urlSchemeTask: WKURLSchemeTask) {
    guard let url = urlSchemeTask.request.url else {
      sendStatus(400, text: "Bad Request", url: URL(string: "app://local/")!, task: urlSchemeTask)
      return
    }

    var relPath = url.path
    if relPath.isEmpty || relPath == "/" {
      relPath = "/index.html"
    }
    while relPath.hasPrefix("/") {
      relPath.removeFirst()
    }

    let candidate = rootURL.appendingPathComponent(relPath).standardizedFileURL
    guard candidate.path.hasPrefix(rootPathPrefix) else {
      sendStatus(403, text: "Forbidden", url: url, task: urlSchemeTask)
      return
    }

    var isDir: ObjCBool = false
    guard FileManager.default.fileExists(atPath: candidate.path, isDirectory: &isDir), !isDir.boolValue else {
      sendStatus(404, text: "Not found", url: url, task: urlSchemeTask)
      return
    }

    do {
      let data = try Data(contentsOf: candidate)
      let mime = mimeType(for: candidate.pathExtension)
      let headers: [String: String] = [
        "Content-Type": mime,
        "Content-Length": String(data.count),
        "Cache-Control": "no-cache",
      ]
      if let response = HTTPURLResponse(url: url, statusCode: 200, httpVersion: "HTTP/1.1", headerFields: headers) {
        urlSchemeTask.didReceive(response)
      }
      urlSchemeTask.didReceive(data)
      urlSchemeTask.didFinish()
    } catch {
      urlSchemeTask.didFailWithError(error)
    }
  }

  func webView(_ webView: WKWebView, stop urlSchemeTask: WKURLSchemeTask) {
    // Responses are served synchronously from local bundle.
  }

  private func sendStatus(_ code: Int, text: String, url: URL, task: WKURLSchemeTask) {
    let data = text.data(using: .utf8) ?? Data()
    let headers: [String: String] = [
      "Content-Type": "text/plain; charset=utf-8",
      "Content-Length": String(data.count),
    ]
    if let response = HTTPURLResponse(url: url, statusCode: code, httpVersion: "HTTP/1.1", headerFields: headers) {
      task.didReceive(response)
    }
    task.didReceive(data)
    task.didFinish()
  }
}

final class AppDelegate: NSObject, NSApplicationDelegate, WKNavigationDelegate, WKUIDelegate {
  var window: NSWindow!
  var webView: WKWebView!

  func applicationDidFinishLaunching(_ notification: Notification) {
    setupMenus()

    let config = WKWebViewConfiguration()
    if let resURL = Bundle.main.resourceURL {
      let webRoot = resURL.appendingPathComponent("web")
      config.setURLSchemeHandler(AppSchemeHandler(root: webRoot), forURLScheme: "app")
    }

    let script = WKUserScript(
      source: "document.documentElement.classList.add('native-mac');",
      injectionTime: .atDocumentStart,
      forMainFrameOnly: true
    )
    config.userContentController.addUserScript(script)

    let frame = NSRect(x: 0, y: 0, width: 1320, height: 860)
    window = NSWindow(
      contentRect: frame,
      styleMask: [.titled, .closable, .miniaturizable, .resizable],
      backing: .buffered,
      defer: false
    )
    window.title = "Calculadora de Torneos MTG"
    window.minSize = NSSize(width: 960, height: 640)
    window.center()
    window.setFrameAutosaveName("TournamentCalcMainWindow")

    webView = WKWebView(frame: frame, configuration: config)
    webView.navigationDelegate = self
    webView.uiDelegate = self
    webView.autoresizingMask = [.width, .height]
    window.contentView = webView

    if let startURL = URL(string: "app://local/index.html") {
      webView.load(URLRequest(url: startURL))
    }

    window.makeKeyAndOrderFront(nil)
    NSApp.activate(ignoringOtherApps: true)
  }

  func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool {
    return true
  }

  func webView(
    _ webView: WKWebView,
    decidePolicyFor navigationAction: WKNavigationAction,
    decisionHandler: @escaping (WKNavigationActionPolicy) -> Void
  ) {
    if let url = navigationAction.request.url {
      let scheme = (url.scheme ?? "").lowercased()
      if scheme != "app" && scheme != "about" {
        NSWorkspace.shared.open(url)
        decisionHandler(.cancel)
        return
      }
    }
    decisionHandler(.allow)
  }

  func webView(
    _ webView: WKWebView,
    createWebViewWith configuration: WKWebViewConfiguration,
    for navigationAction: WKNavigationAction,
    windowFeatures: WKWindowFeatures
  ) -> WKWebView? {
    if let url = navigationAction.request.url {
      NSWorkspace.shared.open(url)
    }
    return nil
  }

  private func setupMenus() {
    let mainMenu = NSMenu()

    // App menu
    let appMenuItem = NSMenuItem()
    mainMenu.addItem(appMenuItem)
    let appMenu = NSMenu()
    appMenuItem.submenu = appMenu
    appMenu.addItem(withTitle: "Acerca de Torneos MTG", action: #selector(NSApplication.orderFrontStandardAboutPanel(_:)), keyEquivalent: "")
    appMenu.addItem(NSMenuItem.separator())
    let hideItem = appMenu.addItem(withTitle: "Ocultar Torneos MTG", action: #selector(NSApplication.hide(_:)), keyEquivalent: "h")
    hideItem.keyEquivalentModifierMask = .command
    appMenu.addItem(withTitle: "Ocultar otros", action: #selector(NSApplication.hideOtherApplications(_:)), keyEquivalent: "h").keyEquivalentModifierMask = [.command, .option]
    appMenu.addItem(withTitle: "Mostrar todo", action: #selector(NSApplication.unhideAllApplications(_:)), keyEquivalent: "")
    appMenu.addItem(NSMenuItem.separator())
    appMenu.addItem(withTitle: "Salir de Torneos MTG", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")

    // Edit menu (required for Cmd+C/V/X/A/Z in WKWebView inputs)
    let editMenuItem = NSMenuItem()
    mainMenu.addItem(editMenuItem)
    let editMenu = NSMenu(title: "Editar")
    editMenuItem.submenu = editMenu
    editMenu.addItem(withTitle: "Deshacer", action: Selector(("undo:")), keyEquivalent: "z")
    let redoItem = editMenu.addItem(withTitle: "Rehacer", action: Selector(("redo:")), keyEquivalent: "Z")
    redoItem.keyEquivalentModifierMask = [.command, .shift]
    editMenu.addItem(NSMenuItem.separator())
    editMenu.addItem(withTitle: "Cortar", action: #selector(NSText.cut(_:)), keyEquivalent: "x")
    editMenu.addItem(withTitle: "Copiar", action: #selector(NSText.copy(_:)), keyEquivalent: "c")
    editMenu.addItem(withTitle: "Pegar", action: #selector(NSText.paste(_:)), keyEquivalent: "v")
    editMenu.addItem(withTitle: "Seleccionar todo", action: #selector(NSText.selectAll(_:)), keyEquivalent: "a")

    // Window menu
    let winMenuItem = NSMenuItem()
    mainMenu.addItem(winMenuItem)
    let winMenu = NSMenu(title: "Ventana")
    winMenuItem.submenu = winMenu
    winMenu.addItem(withTitle: "Minimizar", action: #selector(NSWindow.performMiniaturize(_:)), keyEquivalent: "m")
    winMenu.addItem(withTitle: "Zoom", action: #selector(NSWindow.performZoom(_:)), keyEquivalent: "")

    NSApp.mainMenu = mainMenu
    NSApp.windowsMenu = winMenu
  }
}

let app = NSApplication.shared
app.setActivationPolicy(.regular)
let delegate = AppDelegate()
app.delegate = delegate
app.run()
