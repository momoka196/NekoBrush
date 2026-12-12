import ipaddress
import json
import sys
import urllib.error
import urllib.request
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlparse

ROOT_DIR = Path(__file__).resolve().parent
SRC_DIR = ROOT_DIR / "src"
DEFAULT_TARGET = "http://192.168.1.100:8188"
PROXY_PREFIX = "/__comfy_proxy__"
API_PROXY_PREFIX = "/__api_proxy__"

_NO_PROXY_OPENER = urllib.request.build_opener(urllib.request.ProxyHandler({}))


def _is_lan_url(url: str) -> bool:
    try:
        host = (urlparse(url).hostname or "").strip().lower()
    except Exception:
        return False
    if not host:
        return False
    if host in ("localhost", "127.0.0.1", "::1"):
        return True
    try:
        ip = ipaddress.ip_address(host)
        return ip.is_private or ip.is_loopback
    except ValueError:
        return host.endswith(".local")


class MossProxyHandler(SimpleHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def end_headers(self) -> None:
        self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def log_message(self, format: str, *args) -> None:
        # Keep console output quiet for clean daemon logs
        pass

    def _write_chunk(self, data: bytes) -> None:
        if not data:
            return
        self.wfile.write(b"%x\r\n" % len(data) + data + b"\r\n")
        self.wfile.flush()

    def _send_json(self, code: int, data: dict) -> None:
        body = json.dumps(data, ensure_ascii=False).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def _resolve_target_url(self) -> str:
        raw_target = (self.headers.get("X-Comfy-Target") or DEFAULT_TARGET).strip().rstrip("/")
        if not (raw_target.startswith("http://") or raw_target.startswith("https://")):
            raise ValueError("Invalid X-Comfy-Target scheme")
        rest = self.path[len(PROXY_PREFIX):]
        if not rest.startswith("/"):
            rest = "/" + rest
        return raw_target + rest

    def _proxy(self, method: str) -> None:
        try:
            upstream_url = self._resolve_target_url()
        except ValueError as e:
            self._send_json(400, {"error": str(e)})
            return

        req_body = None
        headers = {}
        moss_key = self.headers.get("X-Moss-Key")
        if moss_key:
            headers["X-Moss-Key"] = moss_key
        if method == "POST":
            try:
                length = int(self.headers.get("Content-Length") or 0)
            except ValueError:
                length = 0
            req_body = self.rfile.read(length) if length > 0 else b""
            ctype = self.headers.get("Content-Type")
            if ctype:
                headers["Content-Type"] = ctype

        req = urllib.request.Request(upstream_url, data=req_body, headers=headers, method=method)
        try:
            resp_ctx = _NO_PROXY_OPENER.open(req, timeout=300.0) if _is_lan_url(upstream_url) else urllib.request.urlopen(req, timeout=300.0)
            with resp_ctx as resp:
                data = resp.read()
                self.send_response(resp.status)
                ctype = resp.headers.get("Content-Type") or "application/octet-stream"
                self.send_header("Content-Type", ctype)
                self.send_header("Content-Length", str(len(data)))
                self.end_headers()
                self.wfile.write(data)
        except urllib.error.HTTPError as e:
            err_data = b""
            try:
                err_data = e.read()
            except Exception:
                pass
            self.send_response(e.code)
            ctype = e.headers.get("Content-Type") if e.headers else None
            self.send_header("Content-Type", ctype or "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(err_data)))
            self.end_headers()
            if err_data:
                self.wfile.write(err_data)
        except Exception as e:
            self._send_json(502, {"error": str(e)})

    def _proxy_api(self, method: str = "POST") -> None:
        target_url = (self.headers.get("X-Api-Target") or "").strip()
        if not (target_url.startswith("http://") or target_url.startswith("https://")):
            self._send_json(400, {"error": "Invalid X-Api-Target scheme"})
            return

        req_body = None
        if method == "POST":
            try:
                length = int(self.headers.get("Content-Length") or 0)
            except ValueError:
                length = 0
            req_body = self.rfile.read(length) if length > 0 else b""

        headers = {}
        for h in ("Content-Type", "Authorization", "HTTP-Referer", "X-Title", "User-Agent"):
            val = self.headers.get(h)
            if val:
                headers[h] = val
        if "User-Agent" not in headers:
            headers["User-Agent"] = "MOSS-Studio-Mobile/1.0"
        # 流式透传前提：不让上游压缩，否则 SSE 会被攒成一块
        headers["Accept-Encoding"] = "identity"

        req = urllib.request.Request(target_url, data=req_body, headers=headers, method=method)
        try:
            resp_ctx = _NO_PROXY_OPENER.open(req, timeout=120.0) if _is_lan_url(target_url) else urllib.request.urlopen(req, timeout=120.0)
            with resp_ctx as resp:
                ctype = resp.headers.get("Content-Type") or "application/json; charset=utf-8"
                is_sse = "text/event-stream" in ctype.lower()
                te = str(resp.headers.get("Transfer-Encoding") or "").lower()
                no_len = resp.headers.get("Content-Length") is None
                if is_sse or (no_len and "chunked" in te):
                    # 边收边转发：SSE 逐行 flush，其余按块 flush（chunked 编码）
                    self.send_response(resp.status)
                    self.send_header("Content-Type", ctype)
                    self.send_header("Cache-Control", "no-cache, no-transform")
                    self.send_header("X-Accel-Buffering", "no")
                    self.send_header("Transfer-Encoding", "chunked")
                    self.end_headers()
                    try:
                        if is_sse:
                            for line in resp:
                                if not line:
                                    break
                                self._write_chunk(line)
                        else:
                            while True:
                                block = resp.read(4096)
                                if not block:
                                    break
                                self._write_chunk(block)
                    except (BrokenPipeError, ConnectionResetError):
                        self.close_connection = True
                        return
                    try:
                        self.wfile.write(b"0\r\n\r\n")
                        self.wfile.flush()
                    except Exception:
                        self.close_connection = True
                    return
                data = resp.read()
                self.send_response(resp.status)
                self.send_header("Content-Type", ctype)
                self.send_header("Content-Length", str(len(data)))
                self.end_headers()
                self.wfile.write(data)
        except urllib.error.HTTPError as e:
            err_data = b""
            try:
                err_data = e.read()
            except Exception:
                pass
            self.send_response(e.code)
            ctype = e.headers.get("Content-Type") if e.headers else None
            self.send_header("Content-Type", ctype or "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(err_data)))
            self.end_headers()
            if err_data:
                self.wfile.write(err_data)
        except Exception as e:
            self._send_json(502, {"error": str(e)})

    def do_GET(self) -> None:
        if self.path == "/__preview_proxy_ok__" or self.path.startswith("/__preview_proxy_ok__?"):
            self._send_json(200, {"ok": True, "api_proxy": True, "api_proxy_get": True})
            return
        if self.path.startswith(API_PROXY_PREFIX):
            self._proxy_api("GET")
            return
        if self.path.startswith(PROXY_PREFIX):
            self._proxy("GET")
            return
        super().do_GET()

    def do_POST(self) -> None:
        if self.path.startswith(API_PROXY_PREFIX):
            self._proxy_api("POST")
            return
        if self.path.startswith(PROXY_PREFIX):
            self._proxy("POST")
            return
        self._send_json(405, {"error": "Method not allowed"})


def main() -> None:
    port = int(sys.argv[1]) if len(sys.argv) > 1 else 8790
    handler_cls = partial(MossProxyHandler, directory=str(SRC_DIR))
    server = ThreadingHTTPServer(("0.0.0.0", port), handler_cls)
    print(f"MOSS Mobile preview server with proxy listening on http://0.0.0.0:{port}", flush=True)
    server.serve_forever()


if __name__ == "__main__":
    main()
