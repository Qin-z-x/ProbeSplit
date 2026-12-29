"""Check the independent browser geometry against the Python design audit, offline."""

from __future__ import annotations

import argparse
import json
import math
import random
import subprocess
from itertools import combinations, product
from pathlib import Path

from shapely.geometry import Point

from probesplit.audit import audit
from probesplit.audit_geometry import _copper, _polygon
from probesplit.audit_input import read_export
from probesplit.board import load, read_json, require, save_json
from probesplit.cam_input import Mark
from tools.fab_samples import BOARDS, EDIT, ROOT, captures, encode, examples

PROOF = ROOT / "evidence/fab.json"


def shapes():
    """All ordered shape combinations, clear of polygon approximation error."""
    rng = random.Random(43215)

    def coord():
        return (rng.getrandbits(15) - 16384) / 8192

    def mark(kind):
        a = (coord(), coord())
        b = (coord(), coord()) if kind == "L" else a
        w = 0.03 + abs(coord())
        h = 0.03 + abs(coord()) if kind in ("R", "O") else w
        js = {"a": a, "b": b, "w": w, "h": h, "shape": kind}
        py = Mark(a, b, w, h, "line" if kind == "L" else kind)
        return js, py

    pairs, answer = [], []
    for x, y in product("CROL", repeat=2):
        count = 0
        while count < 144:
            a, first = mark(x)
            b, second = mark(y)
            low = _polygon(first, -0.001).intersects(_polygon(second, -0.001))
            high = _polygon(first, 0.001).intersects(_polygon(second, 0.001))
            if low != high:
                continue
            pairs.append([a, b])
            answer.append(low)
            count += 1
    return pairs, answer


def run_js(samples, geometry):
    payload = json.dumps({"samples": encode(samples), "geometry": geometry})
    check = subprocess.run(
        ["node", "tools/check_fab.cjs"],
        cwd=ROOT,
        input=payload,
        stdout=subprocess.PIPE,
        encoding="utf8",
        timeout=90,
        check=True,
    )
    return json.loads(check.stdout)


def _membership(partition):
    return {label: group for group, labels in partition.items() for label in labels}


def _labels(board, pins):
    """Never trust the engine's pin index to identify a design point."""
    labels = []
    for pin in pins:
        point = (pin["x_mm"], pin["y_mm"])
        hits = [
            pad["label"]
            for pad in board["pads"]
            if pad["layer"] in (pin["face"], 12) and math.dist(pad["xy"], point) < 0.003
        ]
        require(len(hits) == 1, "飞针与设计端点不能唯一对齐")
        labels.append(hits[0])
    require(len(labels) == len(set(labels)) == len(board["pads"]), "设计端点集合与网页端不同")
    return labels


def _pairs(board, observed, doc):
    pins, report = doc["pins"], doc["report"]
    labels = _labels(board, pins)
    expected = _membership(observed["design"])
    actual = _membership(observed["artwork"])
    edges = list(combinations(range(len(pins)), 2))
    contrary = {"open": set(), "short": set()}
    for i, j in edges:
        a, b = labels[i], labels[j]
        old = expected[a] == expected[b]
        now = actual[a] == actual[b]
        require(
            (pins[i]["reference_net"] == pins[j]["reference_net"]) == old, "参考分组和原始设计不符"
        )
        require(
            (pins[i]["declared_net"] == pins[j]["declared_net"]) == old,
            "导出飞针分组与原始设计不符",
        )
        require((pins[i]["group"] == pins[j]["group"]) == now, "网页端与独立制造图核对结果不一致")
        if old != now:
            contrary["open" if old else "short"].add((i, j))
    require(len(edges) == report["pairs"] and doc["local"] == report, "对照次数或同包核对结果不符")
    for kind, pairs in contrary.items():
        require(len(pairs) == report[kind + "s"] == observed["counts"][kind], "差异数不符")
        require(
            len(report[kind]) == min(len(pairs), 48) and set(map(tuple, report[kind])) <= pairs,
            "报告举例不符",
        )
    return len(edges)


def _points(doc, observed, reference, now):
    """Proof at each displayed point after subtracting the complete drills."""
    pins = (doc["changes"] or {}).get("examples", [])
    required = {(m["kind"], m["layer"]) for m in observed["positive_copper_changes"]}
    require({(m["kind"], m["face"]) for m in pins} == required, "网页铜区变化的层或增减方向不符")
    for sample in pins:
        face = sample["face"]
        left, right = (reference[face], now[face])
        if sample["kind"] == "extra":
            left, right = right, left
        region = Point(sample["xy"]).buffer(0.002)
        require(left.covers(region) and right.disjoint(region), "差异坐标未落在对应净铜区内")
    return pins


def _capture(name, src, row, metal):
    board = load(ROOT / "examples" / f"{BOARDS.get(name, 'splitlab')}.json")
    art = read_export(ROOT / src["folder"], board)
    observed = audit(
        board, art, fine_um=20 if name == "Practice" else 10, isolate_unnamed=name == "Pulse"
    )
    doc = row["doc"]
    report = doc["report"]
    require(
        doc["physical_test"] is False and doc["target"]["drills"] == observed["plated_holes"],
        "孔数或记录类型错误",
    )
    require(report["actualClosed"] == row["stats"]["connected"], "已导通对数与回溯不符")
    n = _pairs(board, observed, doc)
    points = _points(doc, observed, metal, _copper(art, board["outline"]))
    return {
        "capture": name,
        "pins": len(doc["pins"]),
        "pairs": n,
        "open": report["opens"],
        "short": report["shorts"],
        "flags": doc["flags"],
        "points": points,
        "unstable_edges": doc["target"]["uncertain_overlaps"],
        "traces": row["stats"],
    }


def compute():
    geometry, truth = shapes()
    raw = run_js(examples(all_clients=True, deflate=True), geometry)
    require(raw["overlaps"] == truth, "解析相交与独立多边形相交不符")
    data = captures()
    basis = load(ROOT / "examples/splitlab.json")
    metal = _copper(read_export(ROOT / data["148-K01"]["folder"], basis), basis["outline"])
    rows = [_capture(name, src, raw["results"][name], metal) for name, src in sorted(data.items())]
    synthetic = raw["results"][EDIT]["doc"]
    expect = raw["results"]["148-K03"]["doc"]
    require(
        synthetic["changes"] == expect["changes"] and synthetic["report"] == expect["report"],
        "合成改网名不应改变铜区结果",
    )
    summary = {
        "captures": len(rows),
        "pairs": sum(r["pairs"] for r in rows),
        "trace_connected": sum(r["traces"]["connected"] for r in rows),
        "trace_uses_drill": sum(r["traces"]["crossings"] for r in rows),
        "coordinates": sum(len(r["points"]) for r in rows),
        "geometry_checks": len(truth),
        "geometry_overlaps": sum(truth),
        "negative_checks": raw["refused"],
        "synthetic": {
            "name": EDIT,
            "renamed": synthetic["renamed"],
            "self_short": synthetic["local"]["shorts"],
            "separate_short": synthetic["report"]["shorts"],
        },
    }
    require(summary["captures"] == 18 and summary["pairs"] == 5196, "保存的样例核对总数变化")
    return {
        "schema": "probesplit.fab-evidence/1",
        "physical_test": False,
        "inputs": "six members per capture, compressed again. Counts include repeated versions. Synthetic excluded.",
        "summary": summary,
        "captures": rows,
    }


def replay():
    result = compute()
    require(result == read_json(PROOF), "制版包核对与保存的独立结果不符")
    return result


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument(
        "--out", type=Path, help="write to a new path instead of checking the saved result"
    )
    args = p.parse_args()
    if args.out:
        report = compute()
        save_json(args.out, report)
    else:
        report = replay()
    print(json.dumps(report["summary"], ensure_ascii=False))


if __name__ == "__main__":
    main()
