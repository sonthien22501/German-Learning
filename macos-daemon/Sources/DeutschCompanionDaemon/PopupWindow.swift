import AppKit
import DeutschCompanionCore
import WebKit

@MainActor
private final class FocusablePopupPanel: NSPanel {
    override var canBecomeKey: Bool { true }
    override var canBecomeMain: Bool { true }

    override func mouseDown(with event: NSEvent) {
        NSApp.activate(ignoringOtherApps: true)
        makeKeyAndOrderFront(nil)
        super.mouseDown(with: event)
    }
}

@MainActor
private final class WeakScriptMessageHandler: NSObject, WKScriptMessageHandler {
    weak var target: (any WKScriptMessageHandler)?

    init(target: any WKScriptMessageHandler) {
        self.target = target
    }

    func userContentController(
        _ userContentController: WKUserContentController,
        didReceive message: WKScriptMessage
    ) {
        target?.userContentController(userContentController, didReceive: message)
    }
}

@MainActor
final class PopupWindow: NSObject, WKNavigationDelegate, WKScriptMessageHandler, NSWindowDelegate {
    private let baseURL: URL
    private let popupURL: URL
    private let panel: NSPanel
    private let webView: WKWebView
    var onSnoozeReceived: ((Date?) -> Void)?

    init(baseURL: URL) {
        self.baseURL = baseURL
        var components = URLComponents(url: baseURL, resolvingAgainstBaseURL: false)
        components?.queryItems = [URLQueryItem(name: "mode", value: "popup")]
        self.popupURL = components?.url ?? baseURL

        let panel = FocusablePopupPanel(
            contentRect: NSRect(x: 0, y: 0, width: 480, height: 640),
            styleMask: [.titled, .closable, .resizable, .utilityWindow],
            backing: .buffered,
            defer: false
        )
        panel.title = "DeutschCompanion · Micro-Practice"
        panel.isFloatingPanel = true
        panel.level = .floating
        panel.hidesOnDeactivate = false
        panel.isReleasedWhenClosed = false
        panel.becomesKeyOnlyIfNeeded = false
        panel.minSize = NSSize(width: 380, height: 480)
        panel.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary]

        let webConfig = WKWebViewConfiguration()
        let webView = WKWebView(frame: panel.contentView?.bounds ?? .zero, configuration: webConfig)
        webView.autoresizingMask = [.width, .height]

        self.panel = panel
        self.webView = webView
        super.init()

        webConfig.userContentController.add(WeakScriptMessageHandler(target: self), name: "dcSnooze")
        panel.delegate = self
        webView.navigationDelegate = self
        panel.contentView = webView
        panel.center()
    }

    deinit {
        webView.configuration.userContentController.removeScriptMessageHandler(forName: "dcSnooze")
    }

    var isVisible: Bool {
        panel.isVisible
    }

    func hide() {
        panel.orderOut(nil)
    }

    func show(reason: TriggerReason? = nil, activateApp: Bool = false) {
        panel.title = Self.title(for: reason)
        if !panel.isVisible {
            loadPopup()
        }
        if activateApp {
            NSApp.activate(ignoringOtherApps: true)
            panel.makeKeyAndOrderFront(nil)
            panel.makeFirstResponder(webView)
        } else {
            panel.orderFrontRegardless()
        }
    }

    func userContentController(
        _ userContentController: WKUserContentController,
        didReceive message: WKScriptMessage
    ) {
        guard message.name == "dcSnooze" else { return }
        let body = message.body as? [String: Any]
        let rawUntil = body?["snoozed_until"] as? String
        let snoozeDate = TickerWord.parseISO8601(rawUntil)
        onSnoozeReceived?(snoozeDate)
        hide()
    }

    func windowDidBecomeKey(_ notification: Notification) {
        panel.makeFirstResponder(webView)
    }

    func loadPopup() {
        var request = URLRequest(url: popupURL)
        request.cachePolicy = .reloadIgnoringLocalCacheData
        webView.load(request)
    }

    static func openFullStudio(baseURL: URL) {
        NSWorkspace.shared.open(baseURL)
    }

    private static func title(for reason: TriggerReason?) -> String {
        switch reason {
        case .postGame:
            return "DeutschCompanion · Post-Game Warmup"
        case .screenUnlock:
            return "DeutschCompanion · Quick Check-In"
        case .browserBreak:
            return "DeutschCompanion · 20-Min Break"
        case nil:
            return "DeutschCompanion · Micro-Practice"
        }
    }

    nonisolated func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: any Error) {
        Task { @MainActor [weak self] in
            self?.renderOfflineFallback(errorMessage: error.localizedDescription)
        }
    }

    nonisolated func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: any Error) {
        Task { @MainActor [weak self] in
            self?.renderOfflineFallback(errorMessage: error.localizedDescription)
        }
    }

    private func renderOfflineFallback(errorMessage: String) {
        let escapedURL = popupURL.absoluteString
            .replacingOccurrences(of: "&", with: "&amp;")
            .replacingOccurrences(of: "\"", with: "&quot;")
        let escapedError = errorMessage
            .replacingOccurrences(of: "&", with: "&amp;")
            .replacingOccurrences(of: "<", with: "&lt;")
            .replacingOccurrences(of: ">", with: "&gt;")
        let html = """
        <!doctype html>
        <html lang="en">
        <head>
          <meta charset="utf-8" />
          <style>
            body {
              font-family: -apple-system, BlinkMacSystemFont, sans-serif;
              background: #0f172a;
              color: #e2e8f0;
              display: flex;
              align-items: center;
              justify-content: center;
              min-height: 100vh;
              margin: 0;
              padding: 24px;
              box-sizing: border-box;
            }
            .card {
              max-width: 360px;
              background: #1e293b;
              border: 1px solid #334155;
              border-radius: 14px;
              padding: 24px;
              text-align: center;
            }
            h2 { margin: 0 0 8px; font-size: 18px; }
            p { margin: 0 0 16px; color: #94a3b8; font-size: 13px; line-height: 1.5; }
            a {
              display: inline-block;
              background: #2563eb;
              color: #ffffff;
              text-decoration: none;
              padding: 9px 18px;
              border-radius: 8px;
              font-size: 13px;
              font-weight: 600;
            }
          </style>
        </head>
        <body>
          <div class="card">
            <h2>Backend Restarting</h2>
            <p>Could not reach DeutschCompanion at <code>127.0.0.1:8765</code>.<br/>\(escapedError)</p>
            <a href="\(escapedURL)">Retry</a>
          </div>
        </body>
        </html>
        """
        webView.loadHTMLString(html, baseURL: baseURL)
    }
}
