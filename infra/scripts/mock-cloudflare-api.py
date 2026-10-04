#!/usr/bin/env python3
"""A tiny stand-in for the Cloudflare tunnel API, used by the failover drill in CI (no account, no network).
Supports only what failover.sh and failback.sh call: GET tunnel, PATCH tunnel (secret rotation), GET token.
Usage: mock-cloudflare-api.py PORT [CONNECTIONS]   -- prints one JSON line per request to stdout."""
import hashlib, json, sys
from http.server import BaseHTTPRequestHandler, HTTPServer

state = {"secret": "initial", "connections": int(sys.argv[2]) if len(sys.argv) > 2 else 0}

class H(BaseHTTPRequestHandler):
    def _send(self, obj, code=200):
        body = json.dumps(obj).encode()
        self.send_response(code); self.send_header("Content-Type", "application/json"); self.send_header("Content-Length", str(len(body))); self.end_headers(); self.wfile.write(body)
    def _ok(self):
        return self.headers.get("Authorization", "").startswith("Bearer ") and "/cfd_tunnel/" in self.path
    def log_message(self, *a): pass
    def _record(self, extra=None):
        print(json.dumps({"method": self.command, "path": self.path, **(extra or {})}), flush=True)
    def do_GET(self):
        self._record()
        if not self._ok(): return self._send({"success": False}, 401)
        if self.path.endswith("/token"):
            return self._send({"success": True, "result": "token-" + hashlib.sha256(state["secret"].encode()).hexdigest()[:16]})
        conns = [{"id": str(i)} for i in range(state["connections"])]
        return self._send({"success": True, "result": {"id": "mock", "status": "healthy" if conns else "down", "connections": conns}})
    def do_PATCH(self):
        raw = self.rfile.read(int(self.headers.get("Content-Length", 0)) or 0)
        self._record({"rotated": "tunnel_secret" in json.loads(raw or b"{}")})
        if not self._ok(): return self._send({"success": False}, 401)
        body = json.loads(raw or b"{}")
        if "tunnel_secret" in body: state["secret"] = body["tunnel_secret"]; state["connections"] = 0
        return self._send({"success": True, "result": {"id": "mock"}})

HTTPServer(("127.0.0.1", int(sys.argv[1])), H).serve_forever()
