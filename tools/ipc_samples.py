"""Assemble native inputs only. Never put pre-scored comparisons in the page."""

from __future__ import annotations

import argparse
import hashlib
from pathlib import Path

from probesplit.board import read_json, require
from probesplit.bridge import digest
from probesplit.web_assets import encode, pack
from tools.fab_samples import MEMBERS, ROOT, examples

SOURCE = ROOT / "examples/ipc"
BASE = ("SplitLab", "Pulse", "Practice")
VARIANTS = ("SplitLabSwap", "SplitLabNames", "SplitLabFork")
# A pair is an IPC design followed by the separately chosen CAM archive.
DEMO = {
    "swap": ("SplitLab", "SplitLabSwap"),
    "same": ("SplitLabSwap", "SplitLabSwap"),
    "names": ("SplitLab", "SplitLabNames"),
    "fork": ("SplitLab", "SplitLabFork"),
    "copper": ("SplitLab", "148-K04"),
    "loop": ("SplitLab", "148-K05"),
    "table": ("SplitLab", "K03X"),
    "pulse": ("Pulse", "Pulse"),
    "practice": ("Practice", "Practice"),
    "original": ("SplitLab", "148-K01"),
}


def source_file(path, expected):
    require(path.is_file() and path.resolve() == path, "IPC 样例路径异常")
    data = path.read_bytes()
    require(hashlib.sha256(data).hexdigest() == expected, "IPC 样例字节与来源记录不同")
    return data


def inputs(*, deflate=False):
    manifest = read_json(SOURCE / "origin.json")
    projects = manifest["projects"]
    require(
        manifest["schema"] == "probesplit.ipc-exports/1" and set(projects) == set(BASE + VARIANTS),
        "IPC 来源不完整",
    )
    ipc = {}
    zips = examples(all_clients=True, deflate=deflate)
    for tag in BASE + VARIANTS:
        item = projects[tag]
        require(
            item["client"] == "4.1.148.7025a4ca" and item["unconnected"] == 0,
            "IPC 生成版本或飞线记录不符",
        )
        ipc[tag] = source_file(SOURCE / (tag + ".356a"), item["ipc_sha256"])
        if tag in BASE:
            board = read_json(ROOT / "examples" / (tag.lower() + ".json"))
            expected = board["source"]["project_sha256"]
        else:
            expected = digest(SOURCE / tag / (tag + ".eprj3"))
            require(
                item["drc"] == item["schDrc"] == 0
                and set(item["members"]) == set(MEMBERS)
                and set(item["format"]) == {"epcb2", "esch2", "ecfg"}
                and all(
                    d["error"] == d["warning"] == 0
                    and d["info"] == 1
                    and d["byCode"] == {"REF_UNVERIFIABLE": 1}
                    for d in item["format"].values()
                ),
                "原生工程检查记录异常",
            )
            files = {
                k: source_file(SOURCE / (tag + "-cam") / k, item["members"][k]) for k in MEMBERS
            }
            zips[tag] = pack(files, deflate=deflate)
        require(expected == item["project_sha256"], "IPC 与原始工程摘要不符")
    return ipc, zips


def payload(*, full=False, deflate=False):
    ipc, zips = inputs(deflate=deflate)
    if not full:
        zips = {k: zips[k] for k in sorted({item[1] for item in DEMO.values()})}
    return {"ipc": encode(ipc), "zips": encode(zips), "examples": DEMO}


def write_samples(directory: Path):
    ipc, zips = inputs()
    directory.mkdir(parents=True, exist_ok=False)
    for files, suffix in [(ipc, ".356a"), (zips, ".zip")]:
        for name, data in files.items():
            with (directory / (name + suffix)).open("xb") as f:
                f.write(data)
    return {"ipc": len(ipc), "zips": len(zips)}


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("new_folder", type=Path)
    print(write_samples(parser.parse_args().new_folder))
