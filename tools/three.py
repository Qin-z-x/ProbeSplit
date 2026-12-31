"""Rebuild the three short workbench examples from saved PCB geometry."""

from __future__ import annotations

import argparse
import json
from copy import deepcopy
from pathlib import Path

from probesplit.board import load, read_json, require
from probesplit.copper import Copper
from probesplit.decision import Reading
from probesplit.eco import verify_revision
from probesplit.planner import Rules
from probesplit.session import study_for

ROOT = Path(__file__).resolve().parents[1]
EX = ROOT / "examples"
NAMES = ("star", "bat", "loop")
AB = ("A1.1", "B1.1")
AC = ("A1.1", "C1.1")
BAT = (("C2.1", "J2.1"), ("U1.3", "JP1.1"))
NEW = ("C2.1", "@PS1")
LOOP = ("A3.1", "B3.1")


def evaluate(study, readings, state, remaining, *, conflict=()):
    result = study.analyze([Reading(pair, value) for pair, value in readings])
    actual = {key: result[key] for key in ("state", "remaining", "conflict")}
    expected = {"state": state, "remaining": list(remaining), "conflict": list(conflict)}
    require(actual == expected, f"{readings} 预期 {expected}，实际 {actual}")
    return dict(
        readings=[{"pair": list(pair), "value": value} for pair, value in readings],
        **actual,
    )


def star():
    study = study_for(Copper(load(EX / "splitlab.json"), "STAR"), None)
    first = [(AB, "open")]
    return [
        evaluate(study, first, "continue", ["T01", "T03"]),
        evaluate(study, first + [(AC, "closed")], "unique", ["T03"]),
        evaluate(study, first + [(AC, "open")], "unique", ["T01"]),
    ]


def bat():
    old, revised = (load(EX / name) for name in ("pulse.json", "pulse-ps1.json"))
    spec = read_json(EX / "bat.sites.json")
    before = study_for(Copper(old, "BAT"), spec)
    # Transfer the original fault sites, never re-sample easier faults after the ECO.
    proof = verify_revision(old, revised, "BAT", spec, Rules(budget=1))
    after = study_for(Copper(revised, "BAT"), proof["fixed_sites"])
    signatures = before.summary()["signature"]
    require(signatures["T"] == signatures["V"] == "100001", "原板六对读数不符")
    require(proof["new_terminals"] == ["@PS1"], "新增测试点不符")
    readings = [(pair, "open") for pair in BAT]
    # Same five endpoints. Add a competing cut, not a second simultaneous fault.
    wide = deepcopy(proof["fixed_sites"])
    wide["sites"].append({"key": "T2", "kind": "trace", "layer": 1, "xy": [11.402009, 19.8]})
    extra = study_for(Copper(revised, "BAT"), wide)
    sig = extra.summary()["signature"]
    require(sig["T2"] == sig["V"] == "1001001100", "扩大候选后须对照十对读数")
    evaluate(extra, readings + [(NEW, "closed")], "indistinguishable", ["V", "T2"])
    return [
        evaluate(before, readings, "indistinguishable", ["T", "V"]),
        evaluate(after, readings, "continue", ["T", "V"]),
        evaluate(after, readings + [(NEW, "open")], "unique", ["T"]),
        evaluate(after, readings + [(NEW, "closed")], "unique", ["V"]),
    ]


def loop():
    study = study_for(Copper(load(EX / "splitlab.json"), "LOOP"), None)
    return [
        evaluate(study, [(LOOP, "closed")], "indistinguishable", ["OK", "T01", "T02"]),
        evaluate(study, [(LOOP, "open")], "conflict", [], conflict=[1]),
    ]


def run(name="all"):
    tasks = {"star": star, "bat": bat, "loop": loop}
    if name != "all":
        return {name: tasks[name]()}
    return {key: task() for key, task in tasks.items()}


def main():
    cmd = argparse.ArgumentParser(description=__doc__)
    cmd.add_argument("case", choices=("all", *NAMES), nargs="?", default="all")
    cmd.add_argument("--json", action="store_true")
    args = cmd.parse_args()
    checked = run(args.case)
    if args.json:
        print(json.dumps(checked, ensure_ascii=True, indent=2))
        return
    for name, results in checked.items():
        print(f"PASS  {name.upper()}")
        for result in results:
            readings = "  ".join(
                "-".join(row["pair"]) + "=" + row["value"] for row in result["readings"]
            )
            terminals = "/".join(result["remaining"]) or f"check #{result['conflict'][0]}"
            print(f"  {readings}  -> {result['state']} {terminals}")
    print(f"{len(checked)}/{len(checked)} passed | saved PCB data + simulated readings")


if __name__ == "__main__":
    main()
