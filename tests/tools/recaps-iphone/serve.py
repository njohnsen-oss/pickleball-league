# Serves the site, with every page's clock moved to Monday Dec 28 2026, 9:30 AM
# Central, so last week's recap has just come out.
import http.server, os
SHIFT = b"""<script>(() => { const Real = Date; const key = 'probe-shift';
  let off = Number(sessionStorage.getItem(key)); if (!off) { off = Real.parse('2026-12-28T15:30:00Z') - Real.now(); sessionStorage.setItem(key, off); }
  class Shifted extends Real { constructor(...a) { if (a.length) super(...a); else super(Real.now() + off); } static now() { return Real.now() + off; } }
  window.Date = Shifted; window.__errors = [];
  addEventListener('error', (e) => __errors.push(String(e.message))); addEventListener('unhandledrejection', (e) => __errors.push(String(e.reason))); })();</script>"""
class H(http.server.SimpleHTTPRequestHandler):
    extensions_map = {**http.server.SimpleHTTPRequestHandler.extensions_map, '.mjs': 'text/javascript', '.webmanifest': 'application/manifest+json'}
    def do_GET(self):
        path = self.translate_path(self.path)
        if path.endswith('.html') and os.path.isfile(path):
            body = open(path, 'rb').read().replace(b'<head>', b'<head>' + SHIFT, 1)
            self.send_response(200); self.send_header('Content-Type', 'text/html; charset=utf-8'); self.send_header('Content-Length', str(len(body))); self.end_headers(); self.wfile.write(body); return
        super().do_GET()
    def end_headers(self):
        self.send_header('Cache-Control', 'no-store'); super().end_headers()
    def log_message(self, *a): pass
http.server.ThreadingHTTPServer(('127.0.0.1', 8765), H).serve_forever()
