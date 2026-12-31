#!/usr/bin/env python3
"""Live screen viewer for the Cloud Tower session."""

import os
import secrets
import subprocess
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlparse

HOST = "127.0.0.1"
PORT = int(os.environ.get("LIVE_VIEW_PORT", "8765"))
TOKEN = os.environ.get("LIVE_VIEW_TOKEN") or secrets.token_urlsafe(18)
FPS = os.environ.get("LIVE_VIEW_FPS", "10")

latest = {"jpeg": b"", "updated": 0.0}
lock = threading.Lock()

PAGE = """<!DOCTYPE html>
<html lang="pt-BR">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
  <meta name="apple-mobile-web-app-capable" content="yes">
  <meta name="mobile-web-app-capable" content="yes">
  <title>Cloud Tower ao vivo</title>
  <style>
    :root { color-scheme: dark; }
    * { box-sizing: border-box; }
    html, body {
      margin: 0;
      width: 100%;
      height: 100%;
      height: 100dvh;
      background: #000;
      overflow: hidden;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
    }
    #stage {
      position: fixed;
      inset: 0;
      display: flex;
      align-items: center;
      justify-content: center;
      background: #000;
    }
    #live {
      width: 100%;
      height: 100%;
      object-fit: contain;
      background: #000;
      transform-origin: center center;
    }
    #bar {
      position: fixed;
      left: 0;
      right: 0;
      top: 0;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      padding: calc(8px + env(safe-area-inset-top)) 12px 8px;
      background: linear-gradient(to bottom, rgba(0,0,0,.72), rgba(0,0,0,0));
      color: #fff;
      z-index: 2;
    }
    #bar.hidden { opacity: 0; pointer-events: none; }
    .live {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      font-weight: 700;
      letter-spacing: .04em;
      font-size: 13px;
    }
    .dot {
      width: 8px;
      height: 8px;
      border-radius: 50%;
      background: #ff3b30;
      box-shadow: 0 0 0 4px rgba(255,59,48,.25);
    }
    button {
      border: 0;
      border-radius: 999px;
      padding: 8px 12px;
      background: rgba(255,255,255,.16);
      color: #fff;
      font-size: 14px;
    }
    #hint {
      position: fixed;
      left: 12px;
      right: 12px;
      bottom: calc(12px + env(safe-area-inset-bottom));
      text-align: center;
      color: rgba(255,255,255,.8);
      font-size: 13px;
      z-index: 2;
    }
    #hint.hidden { display: none; }
  </style>
</head>
<body>
  <div id="stage">
    <img id="live" alt="Transmissao ao vivo do Cloud Tower">
  </div>
  <div id="bar">
    <div class="live"><span class="dot"></span> AO VIVO</div>
    <button id="full" type="button">Tela cheia</button>
  </div>
  <div id="hint">Gire o celular para ver em pe ou deitado. Toque na tela para esconder os botoes.</div>
  <script>
    const img = document.getElementById("live");
    const bar = document.getElementById("bar");
    const hint = document.getElementById("hint");
    const key = new URLSearchParams(location.search).get("k") || "";
    const streamUrl = "/stream?k=" + encodeURIComponent(key);
    let frames = false;
    img.src = streamUrl;
    setTimeout(() => {
      if (!img.naturalWidth) frames = true;
    }, 1800);
    setInterval(() => {
      if (frames) img.src = "/frame.jpg?k=" + encodeURIComponent(key) + "&t=" + Date.now();
    }, 120);

    function fit() {
      const portrait = window.innerHeight > window.innerWidth;
      if (portrait) {
        img.style.width = window.innerHeight + "px";
        img.style.height = window.innerWidth + "px";
        img.style.objectFit = "cover";
        img.style.transform = "rotate(90deg)";
      } else {
        img.style.width = window.innerWidth + "px";
        img.style.height = window.innerHeight + "px";
        img.style.objectFit = "contain";
        img.style.transform = "none";
      }
    }
    fit();
    window.addEventListener("resize", fit);
    window.addEventListener("orientationchange", () => setTimeout(fit, 250));
    setTimeout(() => hint.classList.add("hidden"), 4000);

    document.getElementById("full").addEventListener("click", async () => {
      const root = document.documentElement;
      try {
        if (!document.fullscreenElement && root.requestFullscreen) await root.requestFullscreen();
        else if (document.fullscreenElement) await document.exitFullscreen();
      } catch (err) {}
      fit();
      hint.classList.add("hidden");
    });

    document.getElementById("stage").addEventListener("click", () => {
      bar.classList.toggle("hidden");
      hint.classList.add("hidden");
    });

    img.addEventListener("error", () => { frames = true; });
  </script>
</body>
</html>
"""


def capture_loop():
    cmd = [
        "ffmpeg",
        "-hide_banner",
        "-loglevel",
        "error",
        "-f",
        "avfoundation",
        "-framerate",
        FPS,
        "-capture_cursor",
        "1",
        "-i",
        "Capture screen 0:none",
        "-vf",
        "crop=1280:698:0:30,scale=960:-2",
        "-q:v",
        "6",
        "-f",
        "image2pipe",
        "-vcodec",
        "mjpeg",
        "-",
    ]
    while True:
        proc = subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL)
        buf = b""
        try:
            while True:
                chunk = proc.stdout.read(4096)
                if not chunk:
                    break
                buf += chunk
                while True:
                    start = buf.find(b"\xff\xd8")
                    end = buf.find(b"\xff\xd9", start + 2) if start >= 0 else -1
                    if start < 0 or end < 0:
                        if start > 0:
                            buf = buf[start:]
                        break
                    frame = buf[start : end + 2]
                    buf = buf[end + 2 :]
                    with lock:
                        latest["jpeg"] = frame
                        latest["updated"] = time.time()
        finally:
            proc.kill()
            proc.wait()
        time.sleep(0.4)


class Handler(BaseHTTPRequestHandler):
    def log_message(self, fmt, *args):
        return

    def authorized(self):
        query = parse_qs(urlparse(self.path).query)
        return query.get("k", [""])[0] == TOKEN

    def do_GET(self):
        path = urlparse(self.path).path
        if path == "/health":
            self.send_response(200)
            self.send_header("Content-Type", "text/plain")
            self.end_headers()
            self.wfile.write(b"ok")
            return
        if not self.authorized():
            self.send_response(404)
            self.end_headers()
            return
        if path in ("/", "/index.html"):
            body = PAGE.encode("utf-8")
            self.send_response(200)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.send_header("Cache-Control", "no-store")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
            return
        if path == "/frame.jpg":
            with lock:
                frame = latest["jpeg"]
            if not frame:
                self.send_response(503)
                self.end_headers()
                return
            self.send_response(200)
            self.send_header("Content-Type", "image/jpeg")
            self.send_header("Cache-Control", "no-store")
            self.send_header("Content-Length", str(len(frame)))
            self.end_headers()
            self.wfile.write(frame)
            return
        if path == "/stream":
            self.send_response(200)
            self.send_header("Content-Type", "multipart/x-mixed-replace; boundary=frame")
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            last = b""
            try:
                while True:
                    with lock:
                        frame = latest["jpeg"]
                    if frame and frame != last:
                        self.wfile.write(b"--frame\r\nContent-Type: image/jpeg\r\nContent-Length: " + str(len(frame)).encode() + b"\r\n\r\n" + frame + b"\r\n")
                        self.wfile.flush()
                        last = frame
                    time.sleep(0.05)
            except (BrokenPipeError, ConnectionResetError):
                return
        self.send_response(404)
        self.end_headers()


def main():
    token_path = os.environ.get("LIVE_VIEW_TOKEN_FILE", "/tmp/live-view-token.txt")
    with open(token_path, "w") as fh:
        fh.write(TOKEN)
    threading.Thread(target=capture_loop, daemon=True).start()
    server = ThreadingHTTPServer((HOST, PORT), Handler)
    print(f"live view on http://{HOST}:{PORT}/?k={TOKEN}", flush=True)
    server.serve_forever()


if __name__ == "__main__":
    main()
