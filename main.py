#!/usr/bin/env python3
"""Purple China Journey v6 local/mobile launcher.

Run this file directly. It starts a LAN-accessible HTTP server, opens the
computer browser, and writes a phone URL + QR code for Android/iOS devices on
the same Wi-Fi network.
"""
from __future__ import annotations

import contextlib
import http.server
import os
import socket
import socketserver
import sys
import threading
import time
import webbrowser
from pathlib import Path

PROJECT_ROOT = Path(__file__).resolve().parent
DEFAULT_PORT = 8000
HOST = "0.0.0.0"


class ReusableTCPServer(socketserver.ThreadingTCPServer):
    allow_reuse_address = True
    daemon_threads = True


class QuietHandler(http.server.SimpleHTTPRequestHandler):
    def log_message(self, format: str, *args: object) -> None:
        print(f"[HTTP] {self.address_string()} - {format % args}")


def get_lan_ip() -> str:
    try:
        with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as sock:
            sock.connect(("8.8.8.8", 80))
            return sock.getsockname()[0]
    except Exception:
        return "127.0.0.1"


def find_available_port(start: int = DEFAULT_PORT, attempts: int = 30) -> int:
    for port in range(start, start + attempts):
        with contextlib.closing(socket.socket(socket.AF_INET, socket.SOCK_STREAM)) as sock:
            try:
                sock.bind((HOST, port))
            except OSError:
                continue
            return port
    raise RuntimeError("No available local port was found.")


def write_mobile_files(url: str) -> None:
    text = (
        "紫境食旅手机访问链接\n"
        f"{url}\n\n"
        "使用方法：电脑和手机连接同一个 Wi-Fi，用安卓或 iOS 浏览器打开上面的链接。\n"
        "iOS 可通过 Safari 分享按钮添加到主屏幕；安卓可在浏览器菜单选择安装/添加到主屏幕。\n"
    )
    (PROJECT_ROOT / "mobile_link.txt").write_text(text, encoding="utf-8")
    try:
        import qrcode  # type: ignore

        img = qrcode.make(url)
        img.save(PROJECT_ROOT / "mobile_qr.png")
    except Exception as exc:
        print(f"[WARN] QR code was not generated: {exc}")


def open_browser(url: str) -> None:
    time.sleep(0.9)
    webbrowser.open_new_tab(url)


def main() -> int:
    os.chdir(PROJECT_ROOT)
    port = find_available_port()
    local_url = f"http://127.0.0.1:{port}/"
    lan_ip = get_lan_ip()
    lan_url = f"http://{lan_ip}:{port}/"
    write_mobile_files(lan_url)

    print("=" * 72)
    print(" 紫境食旅 v6 - Local + Mobile Frontend Server")
    print(f" Project:       {PROJECT_ROOT}")
    print(f" Computer URL:  {local_url}")
    print(f" Phone URL:     {lan_url}")
    print(f" QR Code:       {PROJECT_ROOT / 'mobile_qr.png'}")
    print(" Phone usage: Android/iOS devices must be on the same Wi-Fi.")
    print(" Press Ctrl+C to stop the server.")
    print("=" * 72)

    threading.Thread(target=open_browser, args=(local_url,), daemon=True).start()
    try:
        with ReusableTCPServer((HOST, port), QuietHandler) as server:
            server.serve_forever()
    except KeyboardInterrupt:
        print("\nServer stopped.")
        return 0
    except Exception as exc:
        print(f"Startup failed: {exc}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
