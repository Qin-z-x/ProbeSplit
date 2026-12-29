"""Replay the eight exports and enumerate every partition of nine labelled pads.

The enumerator is a mathematical stress test. It neither assumes equal
probabilities nor asserts the partitions can all be routed on SplitLab.
"""

from __future__ import annotations

import argparse
from collections import Counter
from itertools import combinations
from pathlib import Path

from probesplit.audit import audit
from probesplit.audit_input import read_export
from probesplit.board import fingerprint, load, read_json, require, save_json
from probesplit.bridge import digest
from probesplit.partition import compare_partitions
from tools.native_cases import EX, MASTER
from tools.native_cross import SETTINGS
from tools.omission_cam import ROOT, observe, read_sample

DATA = EX / "cross"
PROOF = ROOT / "evidence/cross.json"
REFERENCE = EX / "splitlab.json"

# Controlled interventions. These expected effects are used for scoring only.
# (pairs lost, pairs gained, removed layer, added layer), 0 denotes no layer.
EFFECTS = {
    "K01": (0, 0, 0, 0),
    "K02": (3, 0, 1, 0),
    "K03": (0, 12, 0, 1),
    "K04": (3, 3, 1, 1),
    "K05": (0, 0, 1, 0),
    "K06": (0, 26, 0, 1),
    "K07": (0, 0, 0, 2),
    "K08": (5, 1, 1, 1),
}


def partitions(n):
    """Restricted growth strings. The next symbol is old or the next new ID."""

    def extend(prefix, last):
        if len(prefix) == n:
            yield prefix
        else:
            for i in range(last + 2):
                yield from extend((*prefix, i), max(last, i))

    yield from extend((0,), 0)


def _independent_pairs(reference, observed):
    lost, gained = set(), set()
    for a, b in combinations(sorted(reference), 2):
        nominal = reference[a] == reference[b]
        actual = observed[a] == observed[b]
        if nominal != actual:
            (lost if nominal else gained).add((a, b))
    return lost, gained


def enumerate_all(board):
    reference = {p["label"]: p["net"] for p in board["pads"]}
    spots = {p["label"]: (p["layer"], p["xy"]) for p in board["pads"]}
    keys = sorted(reference)
    sizes = sorted(Counter(reference.values()).values())
    require(sizes == [2, 3, 4], "设计不再是九端点三网样板")
    total = collision = matches = 0
    for part in partitions(len(keys)):
        labels = dict(zip(keys, part, strict=True))
        lost, gained = _independent_pairs(reference, labels)
        result = compare_partitions(reference, labels, spots)
        stats = result["counts"]
        require((len(lost), len(gained)) == (stats["open"], stats["short"]), "逐对统计不符")
        require((not lost and not gained) == (result["status"] == "same_partition"), "分组结论不符")
        for row in result["findings"]:
            truth = lost if row["kind"] == "open" else gained
            examples = row["witnesses"]
            require(
                len(examples) + 1 == len(row["parts"])
                and all(tuple(example) in truth for example in examples),
                "示例对不符",
            )
        total += 1
        matches += int(not lost and not gained)
        collision += int(
            stats["networks"] == stats["components"]
            and stats["design_connected"] == stats["artwork_connected"]
        )
    require((total, matches, collision) == (21147, 1, 1260), "九端点分组枚举计数不符")
    return {
        "all_partitions": total,
        "same_component_and_connected_counts": collision,
        "different_despite_equal_counts": collision - matches,
        "identical_partitions": matches,
        "independent_pair_checks": total * 36,
    }


def run():
    board = load(REFERENCE)
    master = digest(MASTER)
    origin = read_json(DATA / "origin.json")
    require(set(origin) == set(SETTINGS) == set(EFFECTS), "原生导出样板列表发生变化")
    require(master == board["source"]["project_sha256"], "原工程与参考快照不同")
    observations = {}
    for ident in SETTINGS:
        folder = DATA / ident
        art = read_export(folder, board)
        # Never give audit() the ID, intervention, DRC or expected answer.
        result = audit(board, art)
        raw = origin[ident]
        require(
            raw["preserved"] == art.checksums and raw["source_preserved"] == master,
            f"{ident} 归档成员摘要或原工程不符",
        )
        # The older all-SMD reader samples all pairs without the snapshot.
        independent = observe(read_sample(folder))
        classes = {pin: group for group, pins in result["artwork"].items() for pin in pins}
        bits = {
            a + "|" + b: int(classes[a] == classes[b]) for a, b in combinations(sorted(classes), 2)
        }
        require(len(bits) == 36 and bits == independent, f"{ident} 实际分组与逐对读数不同")
        c = result["counts"]
        changes = {r["kind"]: r["layer"] for r in result["positive_copper_changes"]}
        require(
            (c["open"], c["short"], changes.get("missing", 0), changes.get("extra", 0))
            == EFFECTS[ident],
            f"{ident} 与实验干预不符",
        )
        observations[ident] = {
            "counts": c,
            "verdict": result["verdict"],
            "findings": result["findings"],
            "changes": changes,
            "pair_sha256": fingerprint(bits),
            "ratlines": raw["observed"]["ratlines"],
            "drc_categories": [g["name"] for g in raw["observed"]["drc"]],
        }
    summary = {
        "native_exports": len(observations),
        "pair_checks": sum(item["counts"]["pairs"] for item in observations.values()),
        "by_verdict": dict(Counter(item["verdict"] for item in observations.values())),
        "abstract_enumeration": enumerate_all(board),
    }
    return {
        "schema": "probesplit.cross_check/1",
        "physical_test": False,
        "reference_sha256": fingerprint(board),
        "origin_sha256": fingerprint(origin),
        "summary": summary,
        "samples": observations,
    }


def replay():
    result = run()
    require(result == read_json(PROOF), "整板核对与保存的证据不同")
    return result


if __name__ == "__main__":
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--out", type=Path)
    args = ap.parse_args()
    report = run() if args.out else replay()
    if args.out:
        save_json(args.out, report)
    print(report["summary"])
