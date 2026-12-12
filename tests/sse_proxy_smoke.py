"""SSE 流式透传冒烟：假上游（chunked SSE）-> preview_server 代理 -> 逐行计时校验。

跑法：py tests/sse_proxy_smoke.py
判定：5 条 delta 逐条到达（首末间隔 >= 0.9s 即证明代理没有整包攒完再吐）、
      内容拼接正确、尾部 [DONE] 完整、响应头无写死 Content-Length。
"""
import http.client
import json
import subprocess
import sys
import threading
import time
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
PROXY_PORT = 8792
UPSTREAM_PORT = 8801
PIECES = ["你", "好", "，", "主", "人"]
GAP = 0.35

MODE = {"stream": True}


class UpstreamHandler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, *args):
        pass

    def do_POST(self):
        length = int(self.headers.get("Content-Length") or 0)
        if length:
            self.rfile.read(length)
        if MODE["stream"]:
            self.send_response(200)
            self.send_header("Content-Type", "text/event-stream; charset=utf-8")
            self.send_header("Transfer-Encoding", "chunked")
            self.end_headers()
            for piece in PIECES:
                ev = {"choices": [{"delta": {"content": piece}, "finish_reason": None}]}
                payload = ("data: " + json.dumps(ev, ensure_ascii=False) + "\n\n").encode()
                self.wfile.write(b"%x\r\n%s\r\n" % (len(payload), payload))
                self.wfile.flush()
                time.sleep(GAP)
            done = b"data: [DONE]\n\n"
            self.wfile.write(b"%x\r\n%s\r\n" % (len(done), done))
            self.wfile.write(b"0\r\n\r\n")
            self.wfile.flush()
        else:
            body = json.dumps({"choices": [{"message": {"content": "你好，主人。"}}]}, ensure_ascii=False).encode()
            self.send_response(200)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)


def wait_ready(url: str, timeout=15.0) -> None:
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
    deadline = time.time() + timeout
    while time.time() < deadline:
        try:
            with opener.open(url, timeout=1.0) as r:
                if r.status == 200:
                    return
        except Exception:
            time.sleep(0.15)
    raise RuntimeError("preview_server 未在 %.0fs 内就绪" % timeout)


def read_stream(target: str):
    conn = http.client.HTTPConnection("127.0.0.1", PROXY_PORT, timeout=30)
    body = json.dumps({"stream": True, "messages": [{"role": "user", "content": "hi"}]})
    conn.request("POST", "/__api_proxy__/v1/chat/completions", body=body,
                 headers={"Content-Type": "application/json", "X-Api-Target": target})
    resp = conn.getresponse()
    headers = dict(resp.getheaders())
    t0 = time.time()
    lines = []
    while True:
        raw = resp.readline()
        if not raw:
            break
        text = raw.decode("utf-8", "replace").strip()
        if text:
            lines.append((round(time.time() - t0, 3), text))
    conn.close()
    return resp.status, headers, lines


def main() -> int:
    upstream = ThreadingHTTPServer(("127.0.0.1", UPSTREAM_PORT), UpstreamHandler)
    threading.Thread(target=upstream.serve_forever, daemon=True).start()

    proc = subprocess.Popen([sys.executable, str(ROOT / "preview_server.py"), str(PROXY_PORT)],
                            cwd=str(ROOT), stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    fails = []
    try:
        wait_ready("http://127.0.0.1:%d/__preview_proxy_ok__" % PROXY_PORT)
        target = "http://127.0.0.1:%d/v1/chat/completions" % UPSTREAM_PORT

        MODE["stream"] = True
        status, headers, lines = read_stream(target)
        data_lines = [(t, s) for t, s in lines if s.startswith("data:")]
        print("[stream] status=%s content-length=%r lines=%d" % (status, headers.get("Content-Length"), len(data_lines)))
        for t, s in lines:
            print("  +%5.2fs  %s" % (t, s[:70]))

        if status != 200:
            fails.append("流式请求状态码 %s != 200" % status)
        if "Content-Length" in headers:
            fails.append("流式响应仍带写死的 Content-Length=%s（会攒包）" % headers["Content-Length"])
        joined = "".join(json.loads(s[5:])["choices"][0]["delta"]["content"]
                         for t, s in data_lines if not s.endswith("[DONE]"))
        if joined != "".join(PIECES):
            fails.append("拼接内容不一致：%r" % joined)
        if not any(s.endswith("[DONE]") for t, s in data_lines):
            fails.append("缺少结尾 [DONE]")
        if data_lines:
            span = data_lines[-1][0] - data_lines[0][0]
            print("[stream] 首末 data 行到达间隔 = %.2fs（应 >= %.2fs）" % (span, (len(PIECES) - 1) * GAP * 0.6))
            if span < (len(PIECES) - 1) * GAP * 0.6:
                fails.append("首末间隔仅 %.2fs，疑似整包攒完再吐（未真透传）" % span)

        MODE["stream"] = False
        conn = http.client.HTTPConnection("127.0.0.1", PROXY_PORT, timeout=30)
        conn.request("POST", "/__api_proxy__/v1/chat/completions", body="{}",
                     headers={"Content-Type": "application/json", "X-Api-Target": target})
        r2 = conn.getresponse()
        body2 = r2.read().decode()
        print("[json]   status=%s content-length=%r body=%s" % (r2.status, r2.getheader("Content-Length"), body2[:60]))
        if r2.status != 200 or "你好" not in body2:
            fails.append("非流式 JSON 回退异常：%s %s" % (r2.status, body2[:80]))
        conn.close()
    finally:
        proc.terminate()
        try:
            proc.wait(timeout=5)
        except subprocess.TimeoutExpired:
            proc.kill()
        upstream.shutdown()

    if fails:
        print("\nFAIL:")
        for f in fails:
            print(" - " + f)
        return 1
    print("\nPASS: SSE 逐条透传、[DONE] 完整、无写死 Content-Length；JSON 回退正常")
    return 0


if __name__ == "__main__":
    sys.exit(main())
