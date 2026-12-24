import SwiftUI
import UIKit
import WebKit

/// The league site (GitHub Pages), so every feature of the site works in the
/// app and site updates reach the app without an App Store update.
enum Site {
    static let base = URL(string: "https://njohnsen-oss.github.io/pickleball-league/")!
    static let host = "njohnsen-oss.github.io"

    static func url(_ page: String) -> URL {
        URL(string: page, relativeTo: base)?.absoluteURL ?? base
    }

    /// The app has its own tab bar, so the site's is hidden.
    static let appStyle = "nav.tab-bar{display:none!important}main{padding-bottom:28px!important}"

    static var userScript: WKUserScript {
        let js = """
        (function () {
          var s = document.createElement('style');
          s.textContent = '\(appStyle)';
          document.documentElement.appendChild(s);
          document.documentElement.classList.add('in-app');
        })();
        """
        return WKUserScript(source: js, injectionTime: .atDocumentStart, forMainFrameOnly: true)
    }
}

struct WebPage: UIViewRepresentable {
    let page: String
    /// Called with the passcode the site was unlocked with, so the native
    /// Score tab can score without asking again.
    var onPasscode: ((String) -> Void)?

    func makeCoordinator() -> Coordinator { Coordinator(self) }

    func makeUIView(context: Context) -> WKWebView {
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .default() // every tab shares the site's saved settings
        config.applicationNameForUserAgent = "PickleballersApp/1.0"
        config.userContentController.addUserScript(Site.userScript)
        let web = WKWebView(frame: .zero, configuration: config)
        web.navigationDelegate = context.coordinator
        web.uiDelegate = context.coordinator
        web.allowsBackForwardNavigationGestures = true
        web.isOpaque = false
        web.backgroundColor = UIColor(Arena.bg)
        web.scrollView.backgroundColor = UIColor(Arena.bg)
        let refresh = UIRefreshControl()
        refresh.tintColor = UIColor(Arena.lime)
        refresh.addTarget(context.coordinator, action: #selector(Coordinator.pullToRefresh(_:)), for: .valueChanged)
        web.scrollView.refreshControl = refresh
        context.coordinator.web = web
        web.load(URLRequest(url: Site.url(page)))
        return web
    }

    func updateUIView(_ web: WKWebView, context: Context) {}

    @MainActor
    final class Coordinator: NSObject, WKNavigationDelegate, WKUIDelegate {
        let parent: WebPage
        weak var web: WKWebView?

        init(_ parent: WebPage) {
            self.parent = parent
        }

        @objc func pullToRefresh(_ sender: UIRefreshControl) {
            if web?.url?.host == Site.host { web?.reload() } else { web?.load(URLRequest(url: Site.url(parent.page))) }
            sender.endRefreshing()
        }

        /// League pages open here; anything else (a GitHub link, mail) opens
        /// in Safari or its own app.
        func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction) async -> WKNavigationActionPolicy {
            guard let url = navigationAction.request.url else { return .cancel }
            if url.scheme == "about" || url.scheme == "data" { return .allow }
            if url.host == Site.host, url.path.hasPrefix("/pickleball-league") { return .allow }
            if navigationAction.targetFrame?.isMainFrame == false { return .allow }
            await UIApplication.shared.open(url)
            return .cancel
        }

        // The site's own questions ("Delete this game?") and notes (Phase 28).
        // An app has to show these itself: without this every "Are you sure?"
        // answered No on its own, so deleting a game, discarding a live one or
        // deleting an account did nothing.
        func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (Bool) -> Void) {
            ask(message, over: webView, canCancel: true, answer: completionHandler)
        }

        func webView(_ webView: WKWebView, runJavaScriptAlertPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping () -> Void) {
            ask(message, over: webView, canCancel: false) { _ in completionHandler() }
        }

        private func ask(_ message: String, over webView: WKWebView, canCancel: Bool, answer: @escaping (Bool) -> Void) {
            guard var screen = webView.window?.rootViewController else { answer(false); return }
            while let next = screen.presentedViewController { screen = next } // a sheet (Start a game) may be up
            let alert = UIAlertController(title: nil, message: message, preferredStyle: .alert)
            if canCancel { alert.addAction(UIAlertAction(title: "Cancel", style: .cancel) { _ in answer(false) }) }
            alert.addAction(UIAlertAction(title: "OK", style: .default) { _ in answer(true) })
            screen.present(alert, animated: true)
        }

        /// A link meant for a new tab ("Open viewer" on the TV link) opens here.
        func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration, for navigationAction: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
            if navigationAction.targetFrame == nil { webView.load(navigationAction.request) }
            return nil
        }

        func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
            guard webView.url?.host == Site.host else { return }
            webView.evaluateJavaScript("localStorage.getItem('pickleballAdminPasscode') || ''") { [weak self] result, _ in
                guard let code = result as? String, !code.isEmpty else { return }
                Task { @MainActor in self?.parent.onPasscode?(code) }
            }
        }

        func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
            showOffline(webView, error)
        }

        func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
            showOffline(webView, error)
        }

        private func showOffline(_ webView: WKWebView, _ error: Error) {
            if (error as NSError).code == NSURLErrorCancelled { return }
            let retry = Site.url(parent.page).absoluteString
            let html = """
            <!doctype html><html><head><meta name="viewport" content="width=device-width, initial-scale=1">
            <style>body{background:#0A0A0C;color:#F4F6FA;font:17px -apple-system,sans-serif;text-align:center;padding:30vh 28px 0}
            p{color:#AEB6C6;line-height:1.5}a{display:inline-block;margin-top:18px;padding:12px 22px;border-radius:12px;background:#C8FF2E;color:#0A0A0C;font-weight:700;text-decoration:none}</style>
            </head><body><h2>Can't reach the league</h2><p>Check your connection, then try again. Practice games on the Score tab work offline.</p><a href="\(retry)">Try again</a></body></html>
            """
            webView.loadHTMLString(html, baseURL: nil)
        }
    }
}
