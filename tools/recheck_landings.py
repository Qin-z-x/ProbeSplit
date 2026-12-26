"""Rebuild nominal contact disks and check them against six raw CAM files."""

from __future__ import annotations

import argparse
from pathlib import Path

from probesplit.board import fingerprint, load, read_json, require, save_json
from probesplit.cam_input import read_artwork
from probesplit.copper import Copper
from probesplit.landings import check_landings
from tools.demo import EX, ROOT


def run():
    result = {}
    pads = faces = skipped = 0
    for name, src in read_json(ROOT / "evidence/cam-members.json").items():
        board = load(EX / (name + ".json"))
        art = read_artwork(EX / "cam" / name, masks=True)
        require(art.checksums == {**src["members"], **src["openings"]}, "制造文件成员摘要不符")
        positions = {}
        for net in sorted({t["net"] for t in board["traces"]}):
            positions.update(Copper(board, net).contacts)
        ignored = sorted(p["label"] for p in board["pads"] if p["label"] not in positions)
        checks = check_landings(art, board, positions)
        pads += len(positions)
        faces += len(checks)
        skipped += len(ignored)
        result[name] = {
            "board": fingerprint(board),
            "excluded": ignored,
            "checked_pads": len(positions),
            "checked_faces": len(checks),
            "checks": checks,
        }
    return {
        "schema": "probesplit.landings/1",
        "physical_test": False,
        "units": "mm",
        "coordinates": "top view, X right, Y up",
        "summary": {"versions": len(result), "pads": pads, "faces": faces, "excluded": skipped},
        "boards": result,
    }


def attach(bundle, proof):
    """Only label a published case checked if every displayed disk is present."""
    by_board = {b["board"]: b for b in proof["boards"].values()}
    for case in bundle.cases:
        entry = by_board[case["board"]]
        rows = {(r["label"], str(r["layer"])): r for r in entry["checks"]}
        require(set(case["contacts"]) == set(case["matrix"]["terminals"]), "测点与落针指引不对应")
        for label, faces in case["contacts"].items():
            for side, position in faces.items():
                r = rows[label, side]
                require(
                    position == {"xy": r["xy"], "radius": r["radius"]}, "落针指引与独立复算不符"
                )
        case["tips_checked"] = True


if __name__ == "__main__":
    cmd = argparse.ArgumentParser(description=__doc__)
    cmd.add_argument("--out", type=Path, help="另存逐面复算结果，默认与仓库证据做比较")
    args = cmd.parse_args()
    data = run()
    if args.out:
        save_json(args.out, data)
    else:
        require(read_json(ROOT / "evidence/landings.json") == data, "落针复算记录不符")
    print(data["summary"])
