"""Add both mask layers from the very same exports used by the copper tests."""

from __future__ import annotations

from hashlib import sha256

from probesplit.board import read_json, require
from probesplit.cam_input import MASK_NAMES
from tools.fab_samples import BOARDS, ROOT, captures, files, pack

FOLDER = ROOT / "examples/contact"
MANIFEST = FOLDER / "masks.json"


def sources():
    data = read_json(MANIFEST)
    require(data["schema"] == "probesplit.mask-sources/1", "阻焊文件索引格式不符")
    refs = captures()
    require(set(data["captures"]) == set(refs), "阻焊样板缺失")
    for key, entry in data["captures"].items():
        require(entry["zip_sha256"] == refs[key]["capture_sha256"], "阻焊与制版包来源不同")
    return data["captures"]


def contents(key):
    extra = sources()[key]["members"]
    parent = ROOT / captures()[key]["folder"] if key in BOARDS else FOLDER / key
    require(set(extra) == set(MASK_NAMES), "阻焊层面不齐")
    data = files(key, captures()[key])
    for name in MASK_NAMES:
        path = parent / name
        require(path.resolve() == path and path.is_file(), "缺少阻焊层")
        payload = path.read_bytes()
        require(sha256(payload).hexdigest() == extra[name], "阻焊层文件摘要不一致")
        data[name] = payload
    return data


PUBLIC = {"Pulse": "Pulse", "K01": "148-K01", "Practice": "Practice"}


def narrow():
    """Illustrative 0.300 mm opening on A2 only. No other member changes."""
    data = contents("148-K01")
    text = data[MASK_NAMES[0]]
    flash = b"G01X3378200Y2667000D03*"
    newline = b"\r\n" if b"\r\n" in text else b"\n"
    require(
        text.count(flash) == text.count(b"G75*") == 1
        and b"D12" not in text
        and b"ADD12" not in text,
        "合成开窗的基准已变",
    )
    text = text.replace(b"G75*", b"%ADD12C,0.300*%" + newline + b"G75*")
    data[MASK_NAMES[0]] = text.replace(flash, newline.join((b"G54D12*", flash, b"G54D10*")))
    return data


def examples(*, all_clients=False):
    names = {key: key for key in sources()} if all_clients else PUBLIC
    out = {name: pack(contents(key), deflate=all_clients) for name, key in names.items()}
    if not all_clients:
        out["K01M"] = pack(narrow())
    return out
