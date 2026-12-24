"""A tiny server that caches, and remembers every request it served.

    python3 cachefixture.py 8781 /tmp/site-a.log

Serves /index.html and /asset.js with Cache-Control: max-age=600, so a second
visit is served from the browser cache and NOT from here. That is what makes the
test possible: if the log grows, the browser really did go out to the network.
"""
import sys
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

PORT = int(sys.argv[1])
LOG = sys.argv[2]
NAME = sys.argv[3] if len(sys.argv) > 3 else "site"

PAGE = f"""<!doctype html><html><head><meta charset="utf-8"><title>{NAME}</title>
<script src="/asset.js"></script></head><body><h1>{NAME}</h1><p>{NAME} page</p></body></html>"""

ASSET = f"window.{NAME.replace('-', '_')}Loaded = true;"

class H(BaseHTTPRequestHandler):
    def log_message(self, *a):
        pass
    def _send(self, body, ctype):
        data = body.encode()
        self.send_response(200)
        self.send_header("Content-Type", ctype)
        self.send_header("Cache-Control", "max-age=600")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)
    def do_GET(self):
        with open(LOG, "a") as fh:
            fh.write(self.path + "\n")
        if self.path.startswith("/asset.js"):
            self._send(ASSET, "application/javascript")
        elif self.path == "/" or self.path.startswith("/index.html"):
            self._send(PAGE, "text/html")
        else:
            self.send_response(404); self.end_headers()

ThreadingHTTPServer(("127.0.0.1", PORT), H).serve_forever()
