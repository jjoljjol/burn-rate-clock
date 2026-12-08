#!/usr/bin/env python3
"""app-core 단위 테스트(tests/unit.html)를 headless Chromium에서 실행한다.

사용법: python3 scripts/test_unit.py
종료 코드: 실패가 하나라도 있으면 1
"""
from __future__ import annotations

import functools
import http.server
import socketserver
import threading
from pathlib import Path

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]


class Server(socketserver.ThreadingTCPServer):
    allow_reuse_address = True
    daemon_threads = True


class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *_args):
        pass


def main() -> int:
    handler = functools.partial(Quiet, directory=str(ROOT))
    httpd = Server(("127.0.0.1", 0), handler)
    port = httpd.server_address[1]
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    results = None
    try:
        with sync_playwright() as p:
            browser = p.chromium.launch()
            page = browser.new_page()
            errors = []
            page.on("pageerror", lambda err: errors.append(str(err)))
            page.on("console", lambda msg: errors.append(msg.text) if msg.type == "error" else None)
            page.goto(f"http://127.0.0.1:{port}/tests/unit.html")
            page.wait_for_function("window.__RESULTS__ !== undefined", timeout=20000)
            results = page.evaluate("window.__RESULTS__")
            print(page.inner_text("#out"))
            if errors:
                print("\n브라우저 오류:")
                for err in errors:
                    print(f"  {err}")
            browser.close()
    finally:
        httpd.shutdown()
        httpd.server_close()

    print(f"\n{results['passed']} passed, {results['failed']} failed")
    return 0 if results["failed"] == 0 else 1


if __name__ == "__main__":
    raise SystemExit(main())
