"""Rebuild the 44-coupon experiment without requiring the desktop editor."""

from __future__ import annotations

import argparse
from pathlib import Path

from probesplit.board import read_json, require, save_json
from tools.blind_cam import DATA, ROOT, archive_subset, observe
from tools.blind_crosscheck import check_designs
from tools.blind_evidence import check
from tools.blind_policy import score

EVIDENCE = ROOT / "evidence" / "blind.json"
READINGS = ROOT / "evidence" / "blind-readings.json"


def analyze(samples, readings):
    controls = check(samples, readings)
    strategies = score(controls)
    audit = check_designs(controls, strategies)
    return {
        "schema": "splitlab.blind/1",
        **controls,
        "strategies": strategies,
        "verification": audit,
    }


def replay(samples=DATA):
    observed = observe(samples)
    require(observed == read_json(READINGS), "读取光绘得到的读数与公开表不一致")
    result = analyze(samples, observed)
    require(result == read_json(EVIDENCE), "样板策略复算未重现公开结果")
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--samples", type=Path, default=DATA)
    parser.add_argument("--pack", type=Path, help="私有原生归档来源，公开样本写入全新的 --samples")
    parser.add_argument("--out", type=Path, help="写入新目录，省略时核对仓库结果")
    args = parser.parse_args()
    if args.pack:
        archive_subset(args.pack, args.samples)
    if args.out is not None:
        args.out.mkdir(parents=True, exist_ok=False)
        observed = observe(args.samples)
        save_json(args.out / READINGS.name, observed)
        result = analyze(args.samples, observed)
        save_json(args.out / EVIDENCE.name, result)
    else:
        result = replay(args.samples)
    print(result["counts"])
    print(result["verification"])


if __name__ == "__main__":
    main()
