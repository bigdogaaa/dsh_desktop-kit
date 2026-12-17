"""Requests over SSH stdio. Executed by the model server's Python."""
import base64
import http.client
import hashlib
import json
import os
import re
import select
import socket
import sys
import threading
import time
from pathlib import Path


def frame(data):
    sys.stdout.buffer.write(len(data).to_bytes(4, 'big'))
    sys.stdout.buffer.write(data)
    sys.stdout.buffer.flush()


def image_cache_root(namespace):
    if re.fullmatch(r"[a-f0-9]{32}", namespace) is None:
        raise ValueError("invalid cache namespace")
    return Path("/dev/shm") / f"dsh-media-{os.getuid()}-{namespace}"


def check_image_cache(root):
    if root.is_symlink() or not root.is_dir() or root.stat().st_uid != os.getuid() or root.stat().st_mode & 0o077:
        raise ValueError("unsafe image cache directory")


def remove_image_cache(root):
    if not root.exists():
        return
    check_image_cache(root)
    for path in root.iterdir():
        if re.fullmatch(r"[a-f0-9]{64}(?:\.\d+)?", path.name):
            path.unlink(missing_ok=True)
    root.rmdir()


def prepare_images(raw, namespace):
    """Rebuild the original image URLs before forwarding to vLLM."""
    root = image_cache_root(namespace)
    root.mkdir(mode=0o700, exist_ok=True)
    check_image_cache(root)
    os.utime(root, None)
    body = json.loads(raw)
    now = time.time()
    for directory in root.parent.glob(f"dsh-media-{os.getuid()}-*"):
        if directory == root or re.fullmatch(f"dsh-media-{os.getuid()}-[a-f0-9]{{32}}", directory.name) is None:
            continue
        try:
            if now - directory.stat().st_mtime > 1800:
                remove_image_cache(directory)
        except (ValueError, OSError):
            pass
    files = []
    for path in root.iterdir():
        if re.fullmatch(r"[a-f0-9]{64}", path.name) and path.is_file() and not path.is_symlink():
            try:
                changed = path.stat().st_mtime
                if now - changed > 1800:
                    path.unlink()
                else:
                    files.append((changed, path))
            except FileNotFoundError:
                pass
    # Bounded per launch even if a long conversation visits many image sets.
    for _, path in sorted(files)[:-72]:
        path.unlink(missing_ok=True)
    for message in body.get("messages", []):
        if not isinstance(message.get("content"), list):
            continue
        for part in message["content"]:
            if part.get("type") != "image_url" or not isinstance(part.get("image_url"), dict):
                continue
            image = part["image_url"]
            url = image.get("url")
            if not isinstance(url, str):
                continue
            if url.startswith("dsh-media:"):
                digest = url.removeprefix("dsh-media:")
                if re.fullmatch(r"[a-f0-9]{64}", digest) is None:
                    raise KeyError("invalid image reference")
                path = root / digest
                try:
                    cached = path.read_bytes()
                    if hashlib.sha256(cached).hexdigest() != digest:
                        raise KeyError("image cache checksum mismatch")
                    image["url"] = cached.decode("ascii")
                    os.utime(path, None)
                except FileNotFoundError as error:
                    raise KeyError("image cache miss") from error
            elif url.startswith("data:image/") and len(url) <= 2_000_000:
                cached = url.encode("ascii")
                path = root / hashlib.sha256(cached).hexdigest()
                if not path.exists():
                    temporary = path.with_name(path.name + f".{os.getpid()}")
                    with temporary.open("xb") as stream:
                        stream.write(cached)
                    temporary.replace(path)
                else:
                    os.utime(path, None)
    return json.dumps(body, ensure_ascii=False, separators=(",", ":")).encode()


def read_key(encoded_path):
    """Resolve the service key on the SSH host; never send it to the client."""
    if encoded_path == "-":
        return os.environ.get("VLLM_API_KEY") or os.environ.get("API_KEY")
    path = Path(base64.b64decode(encoded_path, validate=True).decode("utf-8")).expanduser()
    if not path.is_absolute() or not path.is_file():
        raise ValueError("credential file unavailable")
    with path.open(encoding="utf-8-sig") as stream:
        text = stream.read(65537).strip()
    if not text or len(text) > 65536:
        raise ValueError("invalid credential file")
    values = {}
    for line in text.splitlines():
        name, separator, value = line.strip().removeprefix("export ").partition("=")
        if separator and name.strip() in {"VLLM_API_KEY", "API_KEY"}:
            value = value.strip()
            if len(value) >= 2 and value[0] in ("'", '"') and value[0] == value[-1]:
                value = value[1:-1]
            values[name.strip()] = value
    if values:
        return values.get("VLLM_API_KEY") or values.get("API_KEY")
    if re.fullmatch(r"[A-Za-z0-9._~+/-]+=*", text):
        return text
    raise ValueError("no API key")


def request(args, credentials, body=None, framed=False):
    def write(data):
        if framed:
            return frame(data)
        sys.stdout.buffer.write(data)
        sys.stdout.buffer.flush()

    def header(*values):
        write((json.dumps(values) + "\n").encode())

    method, path, *target = args
    if (method, path) not in {("GET", "/v1/models"), ("POST", "/v1/chat/completions")}:
        raise ValueError("unsupported model request")
    port = int(target[0])
    if not 1 <= port <= 65535:
        raise ValueError("invalid model port")
    try:
        token = read_key(credentials)
        if not token or not re.fullmatch(r"[!-~]+", token):
            raise ValueError("missing API key")
    except (ValueError, OSError):
        header(503, "application/json")
        write(b'{"error":{"message":"Remote model credential unavailable"}}')
        return
    extended = len(target) >= 2 and target[1] == "long" and method == "POST"
    image_cache = target[2] if extended and len(target) == 3 else None
    native_images = image_cache == "uuid"
    connection = http.client.HTTPConnection("127.0.0.1", port, timeout=3300 if extended else 300)
    finished = threading.Event()
    try:
        if not framed and method == "POST":
            body = sys.stdin.buffer.read()
        if image_cache is not None and not native_images:
            try:
                body = prepare_images(body, image_cache)
            except (KeyError, OSError):
                header(409, "application/json", {"imageCacheMiss": True})
                write(b'{"error":{"message":"Image transport cache miss"}}')
                return
        connection.request(method, path, body, {
            "Authorization": "Bearer " + token, "Content-Type": "application/json"
        })
        if extended and connection.sock is not None and hasattr(select, 'poll'):
            request_socket = connection.sock

            def stop_on_closed_pipe():
                poller = select.poll()
                poller.register(sys.stdout.fileno(), select.POLLERR | select.POLLHUP | select.POLLNVAL)
                while not finished.is_set():
                    if poller.poll(1000):
                        try:
                            request_socket.shutdown(socket.SHUT_RDWR)
                        except OSError:
                            pass
                        return

            threading.Thread(target=stop_on_closed_pipe, daemon=True).start()
        response = connection.getresponse()
        metadata = [response.status, response.getheader("Content-Type", "application/json")]
        data = None
        if native_images and response.status == 400:
            # Only the explicit pre-inference miss is safe to refill. Preserve
            # unrelated 400s and never replay a failed or interrupted generation.
            data = response.read(4096)
            try:
                message = json.loads(data)["error"]["message"]
            except (KeyError, TypeError, ValueError):
                message = None
            if isinstance(message, str) and re.fullmatch(
                    r"Cache miss for image at index [0-9]+(?:, [0-9]+)* but data is not provided\.", message):
                header(409, "application/json", {"nativeImageMiss": True})
                return
        header(*metadata)
        if data:
            write(data)
        while True:
            chunk = response.read1(65536)
            if not chunk:
                break
            write(chunk)
    finally:
        finished.set()
        connection.close()


def main():
    credentials = sys.argv.pop(1)
    if len(sys.argv) == 3 and sys.argv[1] == "clear-image-cache":
        remove_image_cache(image_cache_root(sys.argv[2]))
    elif sys.argv[1:] in (["session"], ["session-v2"]):
        decoder = None
        if sys.argv[1] == "session-v2":
            decoder = DeltaDecoder()
        while True:
            line = sys.stdin.buffer.readline(512)
            if not line:
                break
            length, *args = line.decode("ascii").split()
            size = int(length)
            if size < 0 or not line.endswith(b"\n"):
                raise ValueError("invalid frame")
            body = sys.stdin.buffer.read(size)
            if len(body) != size:
                break
            if decoder is not None:
                try:
                    body = decoder.decode(args.pop(0), body)
                except DeltaMismatch:
                    del body
                    frame(b'[409,"application/json",{"deltaMiss":true}]\n')
                    frame(b"")
                    continue
            request(args, credentials, body, framed=True)
            del body
            frame(b"")
    else:
        request(sys.argv[1:], credentials)


if __name__ == "__main__":
    main()
