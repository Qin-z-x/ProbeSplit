"""Check a before/after experiment on the same two candidate gap locations."""

from __future__ import annotations

import argparse
import json
import tempfile
from copy import deepcopy
from pathlib import Path

from probesplit.board import load, read_json, require, save_json
from probesplit.bridge import digest
from probesplit.copper import Copper
from probesplit.session import study_for
from tools.make_coupon import code
from tools.native_cases import EX, MASTER
from tools.native_pairs import GAPS, SETTINGS, prepare_pair
from tools.omission_cam import DRILL, ROOT, pack, read_sample, record
from tools.omission_score import NETS, check_native, solve, validate_metal

DATA = EX / "pairs"


def variants():
    original = read_json(ROOT / "evidence/splitlab-verified.json")["fixed_sites"]
    require(
        original["sites"][2]["key"] == "T03" and original["sites"][2]["xy"] == [43.7769, 16.51],
        "样板主干截面改变",
    )
    # Deliberately add a downstream opening to the *same* seven-state
    # comparison on both revisions. It must not be silently merged with V01.
    original["sites"].append({"key": "T06", "kind": "trace", "layer": 1, "xy": [51.308, 16.51]})
    boards = {False: load(EX / "splitlab.json"), True: load(EX / "splitlab-ps1.json")}
    models = {
        after: {n: study_for(Copper(board, n), original if n == "LINK" else None) for n in NETS}
        for after, board in boards.items()
    }
    return boards, models


def verify_gap(art, board, fault):
    # Independently account for the actual two round-ended strokes on each
    # side of the gap in the plots, using mm from the nominal board.
    b = deepcopy(board)
    if fault in GAPS:
        center = {"T03": 43.7769, "T06": 51.308}[fault]
        (line,) = [
            t
            for t in b["traces"]
            if t["net"] == "LINK"
            and t["layer"] == 1
            and t["a"][0] < center < t["b"][0]
            and t["a"][1] == t["b"][1] == 16.51
        ]
        radius = (line["width"] + 0.508) / 2
        b["traces"].remove(line)
        b["traces"].extend(
            [{**line, "b": [center - radius, 16.51]}, {**line, "a": [center + radius, 16.51]}]
        )
    validate_metal(art, b, [code("cross")] if fault == "V01" else [])


def score(folder, measurements):
    boards, models = variants()
    readings = measurements["bits"]
    require(set(readings) == set(SETTINGS), "改版实验编号不完整")
    # Determine the board revision from the presence of the extra contact.
    trials = {key: solve(v, models[any("@PS1" in p for p in v)]) for key, v in readings.items()}
    truth = read_json(folder / "origin.json")
    require(set(trials) == set(truth), "缺少改版实验归档")
    observed = {}

    for ident, trial in trials.items():
        after, fault = SETTINGS[ident]
        item = truth[ident]
        actual = item["observed"]
        art = read_sample(folder / ident)
        bits = readings[ident]
        with tempfile.TemporaryDirectory() as scratch:
            manifest, settings, lines, vias = prepare_pair(ident, Path(scratch) / "SplitLab")
            require(
                digest(manifest) == item["input_sha256"]
                and all(item[k] == v for k, v in settings.items()),
                "按配方重建的改版工程不符",
            )
        require(
            item["sample"] == ident
            and item["preserved"] == art.checksums
            and item["source_preserved"] == boards[False]["source"]["project_sha256"]
            and (actual["lines"], actual["vias"]) == (lines, vias)
            and (DRILL in item["members"]) == bool(vias)
            and set(item["format"]) == {"epcb2", "esch2", "ecfg"}
            and all(s["error"] == s["warning"] == 0 for s in item["format"].values()),
            "改版样板校验失败",
        )
        verify_gap(art, boards[after], fault)
        check_native(bits, models[after], actual)
        for name, study in models[after].items():
            full = "".join(str(bits["|".join(sorted(p))]) for p in study.columns)
            expected = [k for k, sig in study.summary()["signature"].items() if full == sig]
            require(
                (fault if name == "LINK" else "OK") in expected
                and trial[name]["candidates"] == expected == trial[name]["before"]["candidates"],
                "改版前后清单与核对结果不符",
            )
            trial[name]["vector"] = full
        observed[ident] = {
            "revised": after,
            "condition": fault,
            "ratlines": actual["ratlines"],
            "link": trial["LINK"],
        }
    pairs = {}
    for i in range(1, 5):
        first, second = f"P{i:02d}", f"P{i + 4:02d}"
        old, new = readings[first], readings[second]
        require(
            len(old) == 36 and len(new) == 45 and all(new[p] == v for p, v in old.items()),
            "改版改变了原有焊盘对的读数",
        )
        pairs[SETTINGS[first][1]] = {
            "before": first,
            "after": second,
            "old_vector": observed[first]["link"]["vector"],
            "A2.1_to_PS1": new["@PS1|A2.1"],
            "new_vector": observed[second]["link"]["vector"],
        }
    require(
        len({pairs[k]["old_vector"] for k in ("T03", "V01", "T06")}) == 1
        and pairs["T03"]["new_vector"] != pairs["V01"]["new_vector"] == pairs["T06"]["new_vector"],
        "测点应区分上游主干与过孔，同时保留下游反例",
    )
    require(digest(MASTER) == boards[False]["source"]["project_sha256"], "样板摘要变化")
    return {
        "schema": "splitlab.pairs/1",
        "physical_test": False,
        "summary": {
            "boards": len(trials),
            "pairs": len(pairs),
            "measured_bits": sum(len(v) for v in readings.values()),
            "preserved_bits": 4 * 36,
        },
        "paired": pairs,
        "boards": observed,
    }


def replay():
    actual = record(DATA, SETTINGS)
    require(actual == read_json(ROOT / "evidence/pair-readings.json"), "改版缺铜读数与归档不符")
    result = score(DATA, actual)
    require(result == read_json(ROOT / "evidence/pairs.json"), "改版缺铜核对结果与归档不符")
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--pack", type=Path, help="原始成对导出目录，需同时指定 --samples 新目录")
    parser.add_argument("--samples", type=Path, default=DATA)
    parser.add_argument("--readings", type=Path)
    parser.add_argument("--out", type=Path)
    args = parser.parse_args()
    if args.pack:
        pack(args.pack, args.samples, SETTINGS)
    obs = record(args.samples, SETTINGS)
    if args.readings:
        save_json(args.readings, obs)
    result = score(args.samples, obs)
    if args.out:
        save_json(args.out, result)
    print(json.dumps(result["paired"], ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
