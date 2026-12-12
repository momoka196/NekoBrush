#!/usr/bin/env python3
"""Read-only APK download server for MOSS Studio Mobile.

同时提供两个签名变体，覆盖不同证书环境下的覆盖安装：
  /MOSS_Studio_Mobile.apk           Android Debug 证书（可覆盖装在手机上的 debug 包）
  /MOSS_Studio_Mobile_release.apk   moss-release.jks 证书（可覆盖正式发布包）
两个包内容完全相同，只有签名证书不同。
"""

from __future__ import annotations

import hashlib
import html
import os
import shutil
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

HOST = "0.0.0.0"
PORT = int(os.environ.get("MOSS_APK_PORT", "8791"))
ROOT_DIR = Path(__file__).resolve().parent
EXPORT_DIR = ROOT_DIR / "exports"

VARIANTS: dict[str, dict[str, str]] = {
    "MOSS_Studio_Mobile.apk": {
        "label": "Debug 证书版",
        "cert": "Android Debug 证书（可覆盖手机上现有的 debug 包）",
        "note": "如果手机上是调试包，装这个；设置不会丢。",
    },
    "MOSS_Studio_Mobile_release.apk": {
        "label": "正式证书版",
        "cert": "moss-release.jks（可覆盖手机上现有的正式包）",
        "note": "如果手机上是正式包，装这个；设置不会丢。",
    },
}


def _stats(path: Path) -> tuple[int, str]:
    size = path.stat().st_size
    digest = hashlib.sha256()
    with path.open("rb") as fh:
        while True:
            chunk = fh.read(1024 * 1024)
            if not chunk:
                break
            digest.update(chunk)
    return size, digest.hexdigest()


class ApkDownloadHandler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, format: str, *args) -> None:
        return

    def _send_text(self, status: int, body: str, content_type: str) -> None:
        raw = body.encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(raw)))
        self.send_header("Cache-Control", "no-cache, no-store, must-revalidate")
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(raw)

    def _handle_apk(self, name: str) -> None:
        path = EXPORT_DIR / name
        if not path.is_file():
            self._send_text(HTTPStatus.NOT_FOUND, "APK not built yet", "text/plain; charset=utf-8")
            return
        size = path.stat().st_size
        self.send_response(HTTPStatus.OK)
        self.send_header("Content-Type", "application/vnd.android.package-archive")
        self.send_header("Content-Disposition", f'attachment; filename="{name}"')
        self.send_header("Content-Length", str(size))
        self.send_header("Cache-Control", "no-cache")
        self.end_headers()
        if self.command == "HEAD":
            return
        with path.open("rb") as fh:
            shutil.copyfileobj(fh, self.wfile, length=256 * 1024)

    def _handle_index(self) -> None:
        blocks = []
        for name, meta in VARIANTS.items():
            path = EXPORT_DIR / name
            if not path.is_file():
                blocks.append(f'<div class="meta"><div><strong>{html.escape(meta["label"])}</strong> 尚未生成</div></div>')
                continue
            size, sha256 = _stats(path)
            size_mb = f"{size / (1024 * 1024):.2f} MB"
            blocks.append(
                '<div class="meta">'
                f'<div><strong>{html.escape(meta["label"])}</strong>：{html.escape(meta["cert"])}</div>'
                f'<div><strong>文件名：</strong>{html.escape(name)}</div>'
                f'<div><strong>大小：</strong>{html.escape(size_mb)} ({size:,} bytes)</div>'
                f'<div><strong>SHA-256：</strong>{html.escape(sha256)}</div>'
                f'<div class="tip">{html.escape(meta["note"])}</div>'
                f'<a class="btn" href="/{html.escape(name)}">下载 {html.escape(name)}</a>'
                '</div>'
            )
        page = f"""<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1">
  <title>MOSS Studio Mobile 安装包下载</title>
  <style>
    :root {{ color-scheme: dark light; }}
    body {{
      margin: 0; padding: 24px 16px;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
      background: #0f1117; color: #f3f4f6;
      display: flex; justify-content: center;
    }}
    .card {{
      width: 100%; max-width: 460px;
      background: #171a23; border: 1px solid #2b3142;
      border-radius: 18px; padding: 24px 20px; box-sizing: border-box;
    }}
    h1 {{ margin: 0 0 8px; font-size: 20px; }}
    p {{ margin: 0 0 16px; font-size: 14px; color: #b4bccb; line-height: 1.5; }}
    .meta {{
      background: #10131a; border: 1px solid #252b3b; border-radius: 12px;
      padding: 12px; font-size: 12px; color: #cbd5e1; margin-bottom: 18px;
      word-break: break-all; line-height: 1.6;
    }}
    .btn {{
      display: block; text-align: center; text-decoration: none; margin-top: 10px;
      background: #6366f1; color: #fff; font-weight: 600; font-size: 15px;
      padding: 12px 16px; border-radius: 12px;
    }}
    .tip {{ margin-top: 8px; font-size: 12px; color: #94a3b8; }}
  </style>
</head>
<body>
  <main class="card">
    <h1>MOSS Studio Mobile</h1>
    <p>两个包内容完全相同，<strong>只有签名证书不同</strong>。装哪个取决于你手机上现在装的是哪个版本——装对了就不用卸载，设置全在。</p>
    {''.join(blocks)}
  </main>
</body>
</html>
"""
        self._send_text(HTTPStatus.OK, page, "text/html; charset=utf-8")

    def _dispatch(self) -> None:
        path = self.path.split("?", 1)[0]
        if path in ("/", "/index.html"):
            self._handle_index()
            return
        name = path.lstrip("/")
        if name in VARIANTS:
            self._handle_apk(name)
            return
        self._send_text(HTTPStatus.NOT_FOUND, "Not Found", "text/plain; charset=utf-8")

    def do_GET(self) -> None:
        self._dispatch()

    def do_HEAD(self) -> None:
        self._dispatch()


def main() -> None:
    server = ThreadingHTTPServer((HOST, PORT), ApkDownloadHandler)
    print(f"Serving APK variants from {EXPORT_DIR} at http://{HOST}:{PORT}/", flush=True)
    server.serve_forever()


if __name__ == "__main__":
    main()
