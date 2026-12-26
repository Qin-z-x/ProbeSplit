"""Reproduce independent Gerber/Excellon/probe-table checks at two resolutions."""

from __future__ import annotations

import argparse
from pathlib import Path

from probesplit.board import fingerprint, load, read_json, require, save_json
from probesplit.cam import compare_cam
from probesplit.cam_input import read_artwork
from probesplit.copper import Copper
from probesplit.session import study_for
from tools.demo import EX, ROOT, build


def run(bundle, verbose=False):
    mapping = {}
    members = read_json(ROOT / "evidence" / "cam-members.json")
    for file, entry in members.items():
        board = load(EX / (file + ".json"))
        art = read_artwork(EX / "cam" / file)
        require(entry["members"] == art.checksums, "制造文件成员摘要不符")
        if file.endswith(("-ps1", "-ground")):
            proof = read_json(ROOT / "evidence" / (file.removesuffix("-ps1") + "-verified.json"))
            require(entry["archive_sha256"] == proof["gerber_sha256"], "改版制造包摘要不符")
        mapping[fingerprint(board)] = (file, art)
    observed = []
    for model in bundle.cases:
        net = model["net"]
        board = bundle.boards[model["board"]]
        name, art = mapping[model["board"]]
        spec = {
            "schema": "probesplit.sites/1",
            "net": net,
            "order": model["matrix"]["terminals"],
            "sites": model["sites"],
        }
        study = study_for(Copper(board, net), spec)
        row = {
            "model": model["model"],
            "name": name,
            "net": net,
            "positions": len(study.topo.sites),
            "terminals": study.labels,
            "pitches_um": [],
        }
        for pitch in (20, 10):
            if verbose:
                print(f"{name} / {net} / {pitch} um", end=" ... ", flush=True)
            test = compare_cam(art, board, study, pitch)
            require(test["signature"] == model["matrix"]["signature"], "光绘读数与诊断台不一致")
            row["pitches_um"].append(pitch)
            row["bits_per_pitch"] = test["checked_bits"]
            row["signature"] = test["signature"]
            if verbose:
                print(test["checked_bits"], "bits OK", flush=True)
        observed.append(row)
    return {
        "schema": "probesplit.cam-check/1",
        "physical_test": False,
        "cases": observed,
        "total_bits": sum(r["bits_per_pitch"] * len(r["pitches_um"]) for r in observed),
    }


if __name__ == "__main__":
    cmd = argparse.ArgumentParser(description=__doc__)
    cmd.add_argument("--out", type=Path, help="保存结果，默认与已发布的逐位证据对照")
    args = cmd.parse_args()
    result = run(build(attach_cam=False), True)
    if args.out:
        save_json(args.out, result)
    else:
        require(
            read_json(ROOT / "evidence" / "cam-check.json") == result, "与已发布的复算证据不一致"
        )
    print(
        len(result["cases"]),
        "models /",
        result["total_bits"],
        "matching bits including both lattice spacings",
    )
