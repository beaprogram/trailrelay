"""Exercise a bundled TrailRelay APK on an isolated Android emulator."""

import argparse
from collections import Counter
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
from pathlib import Path
import re
import socket
import subprocess
import sys
from threading import Thread
import time
from urllib.error import HTTPError
from urllib.request import Request, urlopen
import uuid
import xml.etree.ElementTree as ET


class Device:
    def __init__(self, adb, serial):
        if not re.fullmatch(r"emulator-\d+", serial):
            raise ValueError("Use a disposable Android emulator")
        self.command = [adb, "-s", serial]

    def adb(self, *args):
        return subprocess.check_output([*self.command, *args], stderr=subprocess.STDOUT, timeout=60)

    def shell(self, *args):
        return self.adb("shell", *args)

    def nodes(self):
        dump = self.shell("uiautomator dump /sdcard/trailrelay-test.xml >/dev/null && cat /sdcard/trailrelay-test.xml")
        return list(ET.fromstring(dump).iter("node"))

    def node(self, *labels, scroll=False, role=None):
        visible = set()
        deadline = time.monotonic() + 75
        while time.monotonic() < deadline:
            for item in self.nodes():
                values = [item.get(key) for key in ("text", "content-desc", "resource-id")]
                visible.update(value for value in values if value)
                if any(value in labels for value in values) and (role is None or item.get("class") == role):
                    return item
            if scroll:
                self.swipe(toward_top=scroll == "up")
        raise AssertionError(f"Missing {labels}. Visible: {sorted(visible)}")

    def swipe(self, toward_top):
        coordinates = re.search(rb"(\d+)x(\d+)", self.shell("wm", "size"))
        width, height = map(int, coordinates.groups())
        start, end = height * 4 // 5, height // 4
        if toward_top:
            start, end = end, start
        self.shell("input", "swipe", str(width // 2), str(start),
                   str(width // 2), str(end), "310")

    def tap(self, *labels, scroll=False, role=None):
        bounds = self.node(*labels, scroll=scroll, role=role).get("bounds")
        left, top, right, bottom = map(int, re.findall(r"\d+", bounds))
        self.shell("input", "tap", str((left + right) // 2), str((top + bottom) // 2))

    def offline(self, enabled):
        self.shell("cmd", "connectivity", "airplane-mode", "enable" if enabled else "disable")
        assert self.shell("settings", "get", "global", "airplane_mode_on").strip() == (b"1" if enabled else b"0")
        if enabled:
            self.adb("reverse", "--remove", "tcp:8056")
        else:
            self.adb("reverse", "tcp:8056", "tcp:8058")


def call(url, path, payload=None):
    request = Request(url + path)
    if payload is not None:
        request = Request(url + path, data=json.dumps(payload).encode(), method="PUT",
                          headers={"Content-Type": "application/json"})
    with urlopen(request, timeout=8) as response:
        return json.load(response)


def proxy(api):
    attempts = Counter()
    replays = Counter()
    injected_titles = set()

    class Handler(BaseHTTPRequestHandler):
        def log_message(self, *_args):
            pass

        def relay(self):
            body = self.rfile.read(int(self.headers["Content-Length"])) if self.command == "PUT" else None
            request = Request(api + self.path, data=body, method=self.command)
            if body is not None:
                request.add_header("Content-Type", "application/json")
            try:
                result = urlopen(request, timeout=8)
            except HTTPError as error:
                result = error
            with result:
                content = result.read()
                response = json.loads(content)
                if self.command == "PUT" and result.status == 200:
                    submitted = json.loads(body)
                    operation = submitted["operation"]
                    attempts[operation] += 1
                    if response.get("replayed"):
                        replays[operation] += 1
                    title = submitted["payload"]["title"]
                    if title in injected_titles and attempts[operation] == 1:
                        self.connection.shutdown(socket.SHUT_RDWR)
                        self.close_connection = True
                        return
                self.send_response(result.status)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(content)))
                self.end_headers()
                self.wfile.write(content)

        do_GET = do_PUT = relay

    server = ThreadingHTTPServer(("127.0.0.1", 8058), Handler)
    loop = Thread(target=server.serve_forever, daemon=True)
    loop.start()
    return server, attempts, replays, injected_titles


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--adb", default="adb")
    parser.add_argument("--serial", required=True)
    parser.add_argument("--apk", type=Path, required=True)
    parser.add_argument("--trials", type=int, default=2, choices=(1, 2, 3))
    parser.add_argument("--screenshot", type=Path)
    args = parser.parse_args()
    device = Device(args.adb, args.serial)
    package = "dev.beaprogram.trailrelay"
    api = "http://127.0.0.1:8056"
    device.adb("install", "-r", str(args.apk))
    device.shell("pm", "grant", package, "android.permission.CAMERA")

    def start():
        device.shell("am", "start", "-W", "-n", package + "/.MainActivity")
        device.node("Field log")

    server, attempts, replays, injected_titles = proxy(api)
    results = []
    try:
        device.offline(False)
        device.shell("am", "force-stop", package)
        start()
        for trial in range(1, args.trials + 1):
            title = "Offline rail " + uuid.uuid4().hex[:8]
            injected_titles.add(title)
            print(f"Trial {trial}: take and save a photo offline.", file=sys.stderr)
            device.offline(True)
            device.tap("New observation")
            device.tap("Title", role="android.widget.EditText")
            device.shell("input", "text", title.replace(" ", "%s"))
            device.shell("input", "keyevent", "4")
            device.node(title, role="android.widget.EditText")
            device.tap("Take photo", scroll=True)
            shutter = ("Shutter", "com.android.camera2:id/shutter_button",
                       "com.google.android.GoogleCamera:id/shutter_button")
            control = device.node("ALLOW", "While using the app", *shutter)
            prompt = control.get("text")
            if prompt in {"ALLOW", "While using the app"}:
                device.tap(prompt)
            device.tap(*shutter)
            device.tap("Done", "OK", "Use photo", "com.android.camera2:id/done_button",
                       "com.google.android.GoogleCamera:id/done_button")
            device.node("Attached trail photo", scroll=True)
            device.tap("Save to device", scroll=True)
            device.node(title, role="android.view.View")
            device.node("Boardwalk · Routine · Waiting to sync")
            assert not any(row["payload"]["title"] == title for row in call(api, "/observations"))
            print(f"Trial {trial}: reopen the app offline.", file=sys.stderr)
            device.shell("am", "force-stop", package)
            start()
            device.node(title, scroll=True)
            device.node("Attached trail photo", scroll=True)
            if args.screenshot and not results:
                args.screenshot.write_bytes(device.adb("exec-out", "screencap", "-p"))
            previous = set(attempts)
            started = time.monotonic()
            print(f"Trial {trial}: reconnect and replay the dropped acknowledgement.", file=sys.stderr)
            device.offline(False)
            device.tap("Sync now", scroll="up")
            failed = "Sync couldn’t finish. Saved observations are still on this device."
            synced = "Saved observations synced."
            outcome = device.node(failed, synced, "Observations are up to date.")
            if outcome.get("text") == failed:
                device.tap("Sync now")
                device.node(synced, "Observations are up to date.")
            matching = [row for row in call(api, "/observations") if row["payload"]["title"] == title]
            assert len(matching) == 1 and matching[0]["version"] == 1
            assert matching[0]["payload"]["photo"].startswith("/9j/")
            operations = set(attempts) - previous
            assert len(operations) == 1
            operation = operations.pop()
            assert attempts[operation] == 2 and replays[operation] == 1
            results.append({"survived_offline_restart": True, "server_records": 1, "attachments": 1,
                            "http_attempts": attempts[operation], "replays": replays[operation],
                            "seconds_reconnect_to_verified": round(time.monotonic() - started, 2)})
        print(json.dumps({"android_api": device.shell("getprop", "ro.build.version.sdk").decode().strip(),
                          "run_type": "bundled APK",
                          "camera": "emulator virtual scene", "trials": results}, indent=2))
    finally:
        device.offline(False)
        device.adb("reverse", "tcp:8056", "tcp:8056")
        server.shutdown()
        server.server_close()


if __name__ == "__main__":
    main()
