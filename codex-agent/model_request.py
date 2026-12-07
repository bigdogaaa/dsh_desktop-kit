"""Forward one Codex model request over SSH without exporting the server key."""

import http.client
import json
import select
import socket
import sys
import threading
from pathlib import Path


def server_key(path):
    values = {}
    for line in Path(path).read_text(encoding="utf-8").splitlines():
        name, _, value = line.strip().removeprefix("export ").partition("=")
        if name in {"VLLM_API_KEY", "API_KEY"}:
            values[name] = value.strip().strip("'").strip('"')
    return values.get("VLLM_API_KEY") or values["API_KEY"]


def main():
    method, path, port, key_path = sys.argv[1:]
    if (method, path) not in {
        ("GET", "/v1/models"),
        ("POST", "/v1/responses"),
    }:
        raise ValueError("unsupported model route")
    key = server_key(key_path)
    body = sys.stdin.buffer.read() if method == "POST" else None
    connection = http.client.HTTPConnection("127.0.0.1", int(port), timeout=3300)
    stopped = threading.Event()
    try:
        connection.connect()
        request_socket = connection.sock

        def cancel_when_client_disconnects():
            poller = select.poll()
            poller.register(sys.stdout.fileno(), select.POLLERR | select.POLLHUP)
            while not stopped.is_set():
                if poller.poll(1000):
                    try:
                        request_socket.shutdown(socket.SHUT_RDWR)
                    except OSError:
                        pass
                    return

        threading.Thread(target=cancel_when_client_disconnects, daemon=True).start()
        connection.request(method, path, body, {
            "Authorization": "Bearer " + key, "Content-Type": "application/json",
        })
        response = connection.getresponse()
        print(json.dumps([response.status, response.getheader(
            "Content-Type", "application/json"
        )]), flush=True)
        while chunk := response.read1(65536):
            sys.stdout.buffer.write(chunk)
            sys.stdout.buffer.flush()
    finally:
        stopped.set()
        connection.close()


if __name__ == "__main__":
    main()
