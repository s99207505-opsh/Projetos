#!/usr/bin/env python3
"""Live screen viewer with cloud-game controls for the Cloud Tower session."""

import base64
import hashlib
import json
import os
import queue
import secrets
import socket
import struct
import subprocess
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlparse

HOST = "127.0.0.1"
PORT = int(os.environ.get("LIVE_VIEW_PORT", "8765"))
TOKEN = os.environ.get("LIVE_VIEW_TOKEN") or secrets.token_urlsafe(18)
FPS = os.environ.get("LIVE_VIEW_FPS", "120")
ROOT = Path(__file__).resolve().parent
# Full display, same view as the Mac screen.
CROP_X = 0
CROP_Y = 0
CROP_W = 1280
CROP_H = 800

ALLOWED_KEYS = {
    0, 1, 2, 13, 49, 56,  # A S D W space shift
    123, 124, 125, 126,  # arrows
}
SPECIAL_KEYS = {"backspace": 51, "enter": 36, "escape": 53}

latest = {"jpeg": b"", "updated": 0.0, "seq": 0}
frame_lock = threading.Lock()
frame_ready = threading.Condition(frame_lock)
input_lock = threading.Lock()
helper = None
sessions = 0
sessions_lock = threading.Lock()
input_q = queue.Queue()


def compile_helper():
    binary = Path("/tmp/cloud-tower-input")
    source = ROOT / "input.swift"
    if not binary.exists() or binary.stat().st_mtime < source.stat().st_mtime:
        subprocess.check_call(["swiftc", "-O", "-o", str(binary), str(source)])
    return binary


def drain_helper(proc):
    try:
        while proc.stdout is not None:
            line = proc.stdout.readline()
            if not line:
                break
    except Exception:
        pass


def start_helper():
    global helper
    binary = compile_helper()
    helper = subprocess.Popen(
        [str(binary)],
        stdin=subprocess.PIPE,
        stdout=subprocess.PIPE,
        stderr=subprocess.DEVNULL,
        text=True,
        bufsize=1,
    )
    threading.Thread(target=drain_helper, args=(helper,), daemon=True).start()


def send_input(line):
    global helper
    if helper is None or helper.poll() is not None or helper.stdin is None:
        start_helper()
    with input_lock:
        helper.stdin.write(line + "\n")
        helper.stdin.flush()


def release_all():
    try:
        send_input("release")
    except Exception:
        pass


def clamp(value, limit):
    return max(-limit, min(limit, value))


def handle_input(msg):
    kind = msg.get("t")
    if kind == "assume":
        send_input("focus")
        return
    if kind == "release":
        release_all()
        return
    if kind == "key":
        code = int(msg.get("code", -1))
        if code not in ALLOWED_KEYS:
            return
        send_input(("down " if msg.get("down") else "up ") + str(code))
        return
    if kind == "text":
        text = str(msg.get("v", ""))[:80]
        text = "".join(ch for ch in text if ch.isprintable() and ch not in "\r\n")
        if text:
            send_input("text " + text)
        return
    if kind == "special":
        code = SPECIAL_KEYS.get(str(msg.get("v", "")))
        if code is not None:
            send_input("tap " + str(code))
        return
    if kind == "click":
        x = float(msg.get("x", -1))
        y = float(msg.get("y", -1))
        if 0 <= x <= 1 and 0 <= y <= 1:
            send_input(f"click {CROP_X + x * CROP_W:.1f} {CROP_Y + y * CROP_H:.1f}")
        return
    if kind == "mclick":
        send_input("mclick")
        return
    if kind == "rclick":
        send_input("rclick")
        return
    if kind == "mdown":
        send_input("mdown")
        return
    if kind == "mup":
        send_input("mup")
        return
    if kind == "rel":
        dx = clamp(float(msg.get("dx", 0)), 180.0)
        dy = clamp(float(msg.get("dy", 0)), 180.0)
        if dx or dy:
            send_input(f"rel {dx:.1f} {dy:.1f}")
        return
    if kind == "look":
        dx = clamp(float(msg.get("dx", 0)), 80.0)
        dy = clamp(float(msg.get("dy", 0)), 80.0)
        send_input(f"look {dx:.1f} {dy:.1f}")
        return
    if kind == "lookend":
        send_input("lookend")
        return
    if kind == "scroll":
        dy = int(clamp(int(msg.get("dy", 0)), 80))
        send_input("scroll " + str(dy))


def merge_inputs(batch):
    merged = []
    rel_dx = 0.0
    rel_dy = 0.0
    have_rel = False

    def flush_rel():
        nonlocal rel_dx, rel_dy, have_rel
        if have_rel and (rel_dx or rel_dy):
            merged.append({"t": "rel", "dx": rel_dx, "dy": rel_dy})
        rel_dx = 0.0
        rel_dy = 0.0
        have_rel = False

    for msg in batch:
        if msg.get("t") == "rel":
            rel_dx += float(msg.get("dx", 0))
            rel_dy += float(msg.get("dy", 0))
            have_rel = True
            continue
        flush_rel()
        merged.append(msg)
    flush_rel()
    return merged


def input_worker():
    while True:
        first = input_q.get()
        batch = [first]
        while True:
            try:
                batch.append(input_q.get_nowait())
            except queue.Empty:
                break
        for msg in merge_inputs(batch):
            try:
                handle_input(msg)
            except Exception:
                release_all()


def enqueue_input(msg):
    input_q.put(msg)


def compile_capture():
    binary = Path("/tmp/cloud-tower-capture")
    source = ROOT / "capture.swift"
    if not binary.exists() or binary.stat().st_mtime < source.stat().st_mtime:
        subprocess.check_call([
            "swiftc", "-O", "-o", str(binary), str(source),
            "-framework", "ScreenCaptureKit",
            "-framework", "CoreMedia",
            "-framework", "CoreVideo",
            "-framework", "ImageIO",
            "-framework", "UniformTypeIdentifiers",
        ])
    return binary


def read_exact(stream, size):
    buf = bytearray()
    while len(buf) < size:
        chunk = stream.read(size - len(buf))
        if not chunk:
            return None
        buf.extend(chunk)
    return bytes(buf)


def capture_loop():
    binary = compile_capture()
    while True:
        proc = subprocess.Popen(
            [str(binary)],
            stdout=subprocess.PIPE,
            stderr=open("/tmp/cloud-tower-capture.log", "ab"),
            bufsize=0,
        )
        try:
            while True:
                header = read_exact(proc.stdout, 4)
                if header is None:
                    break
                size = int.from_bytes(header, "big")
                if size < 100 or size > 4_000_000:
                    break
                frame = read_exact(proc.stdout, size)
                if frame is None or frame[:2] != b"\xff\xd8":
                    break
                with frame_ready:
                    latest["jpeg"] = frame
                    latest["updated"] = time.time()
                    latest["seq"] += 1
                    frame_ready.notify_all()
        finally:
            proc.kill()
            proc.wait()
        time.sleep(0.2)


def ws_accept(key):
    raw = key + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11"
    return base64.b64encode(hashlib.sha1(raw.encode()).digest()).decode()


def ws_read(rfile):
    header = rfile.read(2)
    if len(header) < 2:
        return None
    opcode = header[0] & 0x0F
    masked = header[1] & 0x80
    length = header[1] & 0x7F
    if length == 126:
        length = struct.unpack("!H", rfile.read(2))[0]
    elif length == 127:
        length = struct.unpack("!Q", rfile.read(8))[0]
    if length > 4096:
        return None
    mask = rfile.read(4) if masked else b""
    data = rfile.read(length)
    if masked:
        data = bytes(b ^ mask[i % 4] for i, b in enumerate(data))
    if opcode == 8:
        return None
    if opcode == 9:
        return ("ping", data)
    if opcode == 1:
        return ("text", data.decode("utf-8", "replace"))
    return ("other", data)


def ws_send(wfile, payload, opcode=1):
    data = payload if isinstance(payload, bytes) else payload.encode()
    header = bytes([0x80 | opcode])
    if len(data) < 126:
        header += bytes([len(data)])
    elif len(data) < 65536:
        header += bytes([126]) + struct.pack("!H", len(data))
    else:
        header += bytes([127]) + struct.pack("!Q", len(data))
    wfile.write(header + data)
    wfile.flush()


class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, fmt, *args):
        return

    def setup(self):
        super().setup()
        try:
            self.connection.setsockopt(socket.IPPROTO_TCP, socket.TCP_NODELAY, 1)
        except Exception:
            pass

    def authorized(self):
        query = parse_qs(urlparse(self.path).query)
        return query.get("k", [""])[0] == TOKEN

    def read_json(self):
        length = int(self.headers.get("Content-Length", "0") or 0)
        if length <= 0 or length > 4096:
            return None
        try:
            return json.loads(self.rfile.read(length).decode("utf-8"))
        except Exception:
            return None

    def do_POST(self):
        path = urlparse(self.path).path
        if path != "/input" or not self.authorized():
            self.send_response(404)
            self.send_header("Content-Length", "0")
            self.end_headers()
            return
        msg = self.read_json()
        if isinstance(msg, dict):
            enqueue_input(msg)
        body = b'{"ok":true}'
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        path = urlparse(self.path).path
        if path == "/health":
            self.send_response(200)
            self.send_header("Content-Type", "text/plain")
            self.send_header("Content-Length", "2")
            self.end_headers()
            self.wfile.write(b"ok")
            return
        if not self.authorized():
            self.send_response(404)
            self.send_header("Content-Length", "0")
            self.end_headers()
            return
        if path == "/ws":
            self.handle_ws()
            return
        if path in ("/", "/index.html"):
            body = (ROOT / "index.html").read_bytes()
            self.send_response(200)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.send_header("Cache-Control", "no-store")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
            return
        if path == "/frame.jpg":
            with frame_lock:
                frame = latest["jpeg"]
            if not frame:
                self.send_response(503)
                self.send_header("Content-Length", "0")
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
            self.send_header("X-Accel-Buffering", "no")
            self.end_headers()
            last = 0
            try:
                while True:
                    with frame_ready:
                        frame_ready.wait(timeout=0.25)
                        frame = latest["jpeg"]
                        seq = latest["seq"]
                    if frame and seq != last:
                        self.wfile.write(
                            b"--frame\r\nContent-Type: image/jpeg\r\nContent-Length: "
                            + str(len(frame)).encode()
                            + b"\r\n\r\n"
                            + frame
                            + b"\r\n"
                        )
                        self.wfile.flush()
                        last = seq
            except (BrokenPipeError, ConnectionResetError):
                return
        self.send_response(404)
        self.send_header("Content-Length", "0")
        self.end_headers()

    def handle_ws(self):
        key = self.headers.get("Sec-WebSocket-Key")
        if not key or self.headers.get("Upgrade", "").lower() != "websocket":
            self.send_response(400)
            self.send_header("Content-Length", "0")
            self.end_headers()
            return
        self.send_response(101, "Switching Protocols")
        self.send_header("Upgrade", "websocket")
        self.send_header("Connection", "Upgrade")
        self.send_header("Sec-WebSocket-Accept", ws_accept(key))
        self.end_headers()
        global sessions
        with sessions_lock:
            sessions += 1
        alive = {"on": True}
        write_lock = threading.Lock()

        def push_frames():
            last = 0
            try:
                while alive["on"]:
                    with frame_ready:
                        frame_ready.wait(timeout=0.25)
                        frame = latest["jpeg"]
                        seq = latest["seq"]
                    if not alive["on"]:
                        break
                    if frame and seq != last:
                        with write_lock:
                            ws_send(self.wfile, frame, opcode=2)
                        last = seq
            except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError, OSError):
                alive["on"] = False

        threading.Thread(target=push_frames, daemon=True).start()
        try:
            while alive["on"]:
                frame = ws_read(self.rfile)
                if frame is None:
                    break
                kind, data = frame
                if kind == "ping":
                    with write_lock:
                        ws_send(self.wfile, data, opcode=10)
                    continue
                if kind != "text":
                    continue
                try:
                    msg = json.loads(data)
                except Exception:
                    continue
                if isinstance(msg, dict):
                    enqueue_input(msg)
        except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError):
            pass
        finally:
            alive["on"] = False
            with sessions_lock:
                sessions -= 1
                last = sessions <= 0
            if last:
                enqueue_input({"t": "release"})


def main():
    token_path = os.environ.get("LIVE_VIEW_TOKEN_FILE", "/tmp/live-view-token.txt")
    with open(token_path, "w") as fh:
        fh.write(TOKEN)
    start_helper()
    threading.Thread(target=input_worker, daemon=True).start()
    threading.Thread(target=capture_loop, daemon=True).start()
    server = ThreadingHTTPServer((HOST, PORT), Handler)
    server.daemon_threads = True
    print(f"live view on http://{HOST}:{PORT}/?k={TOKEN}", flush=True)
    server.serve_forever()


if __name__ == "__main__":
    main()
