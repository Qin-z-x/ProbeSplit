"""Deterministic ZIPs and hash-pinned scripts for offline HTML."""

from __future__ import annotations

import base64
import hashlib
import io
import zipfile


def csp(value: str):
    return "'sha256-" + base64.b64encode(hashlib.sha256(value.encode()).digest()).decode() + "'"


def pack(members, *, deflate=False):
    """Use STORE in the static page so the exact bytes don't depend on a zlib release."""
    out = io.BytesIO()
    kind = zipfile.ZIP_DEFLATED if deflate else zipfile.ZIP_STORED
    with zipfile.ZipFile(out, "w") as archive:
        for name, data in sorted(members.items()):
            info = zipfile.ZipInfo(name)
            info.create_system = 3
            info.external_attr = 0o100644 << 16
            archive.writestr(info, data, compress_type=kind)
    return out.getvalue()


def encode(data):
    return {k: base64.b64encode(value).decode("ascii") for k, value in data.items()}
