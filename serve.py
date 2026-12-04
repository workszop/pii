"""Local static server: 127.0.0.1 only, cross-origin isolation headers."""
import http.server
import os
import sys

ROOT = os.path.dirname(os.path.abspath(__file__))
BLOCKED = (".superpowers", "superpowers")


class Handler(http.server.SimpleHTTPRequestHandler):
    extensions_map = {
        **http.server.SimpleHTTPRequestHandler.extensions_map,
        ".mjs": "text/javascript",
        ".js": "text/javascript",
        ".wasm": "application/wasm",
    }

    def _blocked(self):
        real = os.path.realpath(self.translate_path(self.path))
        for name in BLOCKED:
            base = os.path.realpath(os.path.join(ROOT, name))
            if os.path.commonpath([real, base]) == base:
                return True
        return False

    def send_head(self):
        if self._blocked():
            self.send_error(404, "File not found")
            return None
        return super().send_head()

    def list_directory(self, path):
        self.send_error(404, "File not found")
        return None

    def end_headers(self):
        self.send_header("Cross-Origin-Opener-Policy", "same-origin")
        self.send_header("Cross-Origin-Embedder-Policy", "require-corp")
        self.send_header("Cache-Control", "no-store")
        super().end_headers()


if __name__ == "__main__":
    port = int(sys.argv[1]) if len(sys.argv) > 1 else 8930
    os.chdir(ROOT)
    http.server.ThreadingHTTPServer(("127.0.0.1", port), Handler).serve_forever()
