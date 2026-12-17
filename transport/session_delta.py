"""In-memory reconstruction of a single sequential SSH request stream."""

import hashlib
import hmac
import re


class DeltaMismatch(ValueError):
    """The frame was rejected before any model request was started."""


class DeltaDecoder:
    def __init__(self):
        self.reset()

    def reset(self):
        self._base = b""
        self._digest = None

    def decode(self, header: str, payload: bytes) -> bytes:
        base, base_hash = self._base, self._digest
        self.reset()
        if not isinstance(payload, bytes) or not isinstance(header, str):
            raise DeltaMismatch("Invalid request frame")
        if header == "-":
            return payload
        if header.startswith("d2."):
            match = re.fullmatch(
                r"d2\.([1-9][0-9]{0,7})\.(0|[1-9][0-9]{0,7})\.([1-9][0-9]{0,7})"
                r"\.([0-9a-f]{64})\.([0-9a-f]{64})", header)
            if match is None:
                raise DeltaMismatch("Invalid suffix frame")
            size, prefix, suffix = int(match[1]), int(match[2]), int(match[3])
            reference, expected = match[4], match[5]
        else:
            match = re.fullmatch(
                r"d1\.([1-9][0-9]{0,7})\.(0|[1-9][0-9]{0,7})\.(-|[0-9a-f]{64})\.([0-9a-f]{64})",
                header,
            )
            if match is None:
                raise DeltaMismatch("Invalid request header")
            size, prefix, suffix = int(match[1]), int(match[2]), 0
            reference, expected = match[3], match[4]
        if not 65536 <= size <= 32 * 1024 * 1024 or prefix + suffix + len(payload) != size:
            raise DeltaMismatch("Invalid request length")
        if prefix or suffix:
            if (base_hash is None or not hmac.compare_digest(base_hash, reference)
                    or prefix + suffix > len(base) or suffix % 16384
                    or (prefix != len(base) and prefix % 16384)):
                raise DeltaMismatch("Request base unavailable")
            view = memoryview(base)
            body = b"".join((view[:prefix], payload, view[len(base) - suffix:]))
        elif reference == "-":
            body = payload
        else:
            raise DeltaMismatch("Unexpected base reference")
        digest = hashlib.sha256(body).hexdigest()
        if not hmac.compare_digest(digest, expected):
            raise DeltaMismatch("Request checksum mismatch")
        self._base, self._digest = body, digest
        return body
