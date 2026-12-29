"""Repack six published members, without vendor boilerplate or precomputed answers."""

from __future__ import annotations

import hashlib
import json
from pathlib import Path

from probesplit.audit_input import VIA
from probesplit.board import read_json, require
from probesplit.cam_input import NAMES
from probesplit.web_assets import encode, pack

__all__ = [
    "BOARDS",
    "EDIT",
    "MANIFEST",
    "MEMBERS",
    "ROOT",
    "SAMPLES",
    "SOURCE",
    "captures",
    "encode",
    "examples",
    "files",
    "pack",
    "synthetic",
]
ROOT = Path(__file__).resolve().parents[1]
SOURCE = ROOT / "examples/fab"
MANIFEST = SOURCE / "origin.json"
MEMBERS = (*NAMES, "Gerber_BoardOutlineLayer.GKO", VIA)
BOARDS = {"Pulse": "pulse", "Practice": "practice"}
SAMPLES = tuple(f"K0{i}" for i in range(1, 9))
EDIT = "K03X"


def captures():
    data = read_json(MANIFEST)
    require(data["schema"] == "probesplit.fab-sources/1", "制版包样例索引格式不符")
    expect = {f"{v}-{key}" for v in ("140", "148") for key in SAMPLES} | set(BOARDS)
    require(set(data["captures"]) == expect, "制版包样例不齐")
    return data["captures"]


def files(name, source):
    folder = {
        "Pulse": "examples/cam/pulse",
        "Practice": "examples/practice-cam",
    }.get(
        name, ("examples/client148/" if name.startswith("148") else "examples/cross/") + name[-3:]
    )
    require(
        name in captures()
        and source["folder"] == folder
        and set(source["members"]) == set(MEMBERS),
        "样例索引文件不符",
    )
    result = {}
    for member in MEMBERS:
        path = ROOT / folder / member
        if not path.exists():
            path = SOURCE / name / member
        require(path.resolve() == path and path.is_file(), "找不到制版包成员")
        value = path.read_bytes()
        require(
            hashlib.sha256(value).hexdigest() == source["members"][member], "制版包成员发生变化"
        )
        result[member] = value
    return result


def synthetic(facts):
    """One teaching intervention. The plotted copper and original files are unchanged."""
    contents = facts.copy()
    key = "FlyingProbeTesting.json"
    data = json.loads(contents[key])
    net = data["pins"]["fields"].index("NET_NAME")
    count = 0
    for row in data["pins"]["rows"]:
        if row[net] == "LINK":
            row[net] = "STAR"
            count += 1
    require(count == 4 and not data["remark"], "合成题的原始飞针表有变化")
    contents[key] = (json.dumps(data, separators=(",", ":")) + "\n").encode()
    return contents


def examples(*, all_clients=False, deflate=False):
    output = {}
    for name, source in captures().items():
        if not all_clients and name.startswith("140-"):
            continue
        sample = name if all_clients else name.removeprefix("148-")
        data = files(name, source)
        output[sample] = pack(data, deflate=deflate)
        if name == "148-K03":
            output[EDIT] = pack(synthetic(data), deflate=deflate)
    return output
