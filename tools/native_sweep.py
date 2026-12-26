"""Capture a reference, every single omission, and four double omissions.

Requires the native JLCEDA Pro CLI. The test article is the author's SplitLab,
never a user project. All input edits stay in fresh disposable copies. Export
observations and raw manufacturing files before invoking any diagnosis.
"""

from __future__ import annotations

import argparse
import hashlib
import io
import tempfile
import zipfile
from pathlib import Path

from probesplit.board import load, require, save_json
from probesplit.bridge import Bridge, digest
from probesplit.gerber import export_files
from tools.make_coupon import TRACKS, code
from tools.native_cases import CHECK, EX, MASTER, omit_set, verify_format

LINES = tuple(f"line-{i}-{j}" for i, (_, _, pts) in enumerate(TRACKS) for j in range(len(pts) - 1))
SAMPLES = {
    "M01": (),
    **{f"M{i:02d}": (entry,) for i, entry in enumerate((*LINES, "cross"), 2)},
    "M17": ("line-0-0", "line-0-1"),
    "M18": ("line-2-0", "line-4-1"),
    "M19": ("line-5-1", "line-6-1"),
    "M20": ("line-3-0", "cross"),
}


def prepare_omission(ident, target):
    items = SAMPLES[ident]
    missing = tuple(map(code, items))
    board = omit_set(MASTER, target, missing)
    return (
        board,
        {"omitted": list(missing)},
        len(LINES) - sum(s in LINES for s in items),
        int("cross" not in items),
    )


def capture(bridge, ident, out, scratch, prepare=prepare_omission):
    expected = load(EX / "splitlab.json")["source"]["project_sha256"]
    require(digest(MASTER) == expected, "样板摘要不符")
    require(len(ident) == 3 and ident.isalnum(), "样本编号无效")
    packet = out / (ident + ".zip")
    log = out / (ident + ".json")
    require(not packet.exists() and not log.exists(), f"{ident} 已存在，拒绝覆盖")
    with tempfile.TemporaryDirectory(dir=scratch, prefix=ident + "-") as tmp:
        board, settings, lines, vias = prepare(ident, Path(tmp) / "SplitLab")
        state = digest(board)
        fmt = verify_format(bridge, board)
        with bridge.session(board) as sid:
            actual = bridge.invoke(sid, CHECK)
            archive = export_files(bridge, sid)
    require(digest(MASTER) == expected, "实验过程中原工程发生变化")
    require(
        actual["lines"] == lines and actual["vias"] == vias,
        "临时板的图元数不符",
    )
    with zipfile.ZipFile(io.BytesIO(archive)) as z:
        require(
            sum(e.file_size for e in z.infolist()) < 16 * 1024 * 1024 and z.testzip() is None,
            "样板制造包校验失败",
        )
        require(
            all(
                z.namelist().count(n) == 1
                for n in (
                    "Gerber_TopLayer.GTL",
                    "Gerber_BottomLayer.GBL",
                    "FlyingProbeTesting.json",
                )
            ),
            "制造输出缺少必要图层",
        )
        members = sorted(z.namelist())
    result = {
        "sample": ident,
        **settings,
        "observed": actual,
        "format": fmt,
        "source_preserved": expected,
        "input_sha256": state,
        "archive_sha256": hashlib.sha256(archive).hexdigest(),
        "members": members,
    }
    with packet.open("xb") as f:
        f.write(archive)
    save_json(log, result)
    return result


def run_native(samples, prepare, description):
    cmd = argparse.ArgumentParser(description=description)
    cmd.add_argument("--cli")
    cmd.add_argument("--out", type=Path, required=True, help="仅向新建文件写入，不覆盖同名试验")
    cmd.add_argument("--scratch", type=Path, help="独立副本暂存目录，建议较短的本地路径")
    cmd.add_argument("--only", nargs="+", choices=list(samples))
    args = cmd.parse_args()
    for folder in (args.out, args.scratch):
        if folder:
            require(
                not folder.resolve().is_relative_to(MASTER.parent.resolve()), "输出不能在原工程内"
            )
            folder.mkdir(parents=True, exist_ok=True)
    bridge = Bridge(args.cli)
    for ident in args.only or samples:
        print("Capturing", ident, flush=True)
        row = capture(bridge, ident, args.out, args.scratch, prepare)
        print(ident, row["observed"], row["archive_sha256"][:12], flush=True)


if __name__ == "__main__":
    run_native(SAMPLES, prepare_omission, __doc__)
