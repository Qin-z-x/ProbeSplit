"""Rebuild the public eight-check problem. No answer key is delivered to the app.

A separate Python computation uses the drilled design polygons and an exact
search over the original 105 columns, without deleting dominated columns.
"""

from __future__ import annotations

import argparse
import json
import math
import subprocess
from collections import Counter
from itertools import combinations
from pathlib import Path

from shapely import LineString

from probesplit.board import read_json, require, save_json
from tools.fab_samples import ROOT, captures, examples
from tools.gap_score import QUADS, check_capture, layers_by_net

PROOF = ROOT / "evidence/eight.json"
LIMIT = 8
# Fixed before the three perturbations, see plan/eight.md.
FIXED = ("GND/RAMP", "BAT/VCC", "BAT/GND", "GND/VCC", "BUF/VCC", "GND/VBUS", "CLK/VCC", "RED/VBUS")
RUNS = {
    "base": ("all", 0.060),
    "thin": ("all", 0.040),
    "wide": ("all", 0.120),
    "pads": ("pads", 0.060),
    "ideal": (None, None),
}


def exact_bound(masks: list[int], budget: int, incumbent: list[int]):
    """Check a supplied feasible result. Check every suffix using additive upper bounds.

    A branch assigns the next index, leaving only strictly larger positions.
    Each future test adds at most its current marginal gain. Adding the largest
    remaining gains is safe even if their covered events overlap. No deletion
    of subset columns and no adaptive reordering, unlike the browser solver.
    """
    require(0 <= budget <= LIMIT and len(incumbent) <= budget, "预算或见证数量不符")
    require(
        all(type(i) is int and 0 <= i < len(masks) for i in incumbent)
        and len(set(incumbent)) == len(incumbent),
        "非法见证",
    )
    require(all(type(v) is int and v >= 0 for v in masks), "覆盖位无效")
    cover = 0
    for i in incumbent:
        cover |= masks[i]
    score = cover.bit_count()
    ordered = sorted(masks, key=int.bit_count, reverse=True)
    nodes = 0

    def visit(start, slots, seen):
        nonlocal nodes
        nodes += 1
        need = score + 1 - seen.bit_count()
        require(need > 0, "找到了能超过所称上限的组合")
        if slots == 0:
            return
        gain = [(v & ~seen).bit_count() for v in ordered[start:]]
        for j, extra in enumerate(gain):
            if sum(sorted(gain[j:], reverse=True)[:slots]) < need:
                break
            if extra:
                visit(start + j + 1, slots - 1, seen | ordered[start + j])

    visit(0, budget, 0)
    return score, nodes


def coverage(dataset, n):
    masks = [0] * n
    for i, changed in enumerate(dataset):
        for j in changed or ():
            require(0 <= j < n, "网对索引错误")
            masks[j] |= 1 << i
    return masks


def greedy_order(masks, count):
    pool = set(range(len(masks)))
    seen, selected = 0, []
    for _ in range(count):
        winner = max(pool, key=lambda j: ((masks[j] & ~seen).bit_count(), masks[j].bit_count(), -j))
        if not masks[winner] & ~seen:
            break
        seen |= masks[winner]
        selected.append(winner)
        pool.remove(winner)
    return selected


def score(data, chosen):
    require(len(chosen) == len(set(chosen)) <= LIMIT, "选择重复")
    readings = [
        None if r is None else sum(2**i for i, pair in enumerate(chosen) if pair in r) for r in data
    ]
    patterns = Counter(v for v in readings if v)
    return {
        "stable": len(readings) - readings.count(None),
        "detected": sum(patterns.values()),
        "patterns": len(patterns),
        "unique": sum(v == 1 for v in patterns.values()),
        "simple": sum(
            len(r) == 1 and bool(sig)
            for r, sig in zip(data, readings, strict=True)
            if r is not None
        ),
        "signature": readings,
    }


def _names(hit, areas, width):
    line = LineString([hit["from_mm"], hit["to_mm"]])
    face = hit["layer"]
    perturbations = []
    for offset in (-0.005, 0, 0.005):
        material = line.buffer(width / 2 + offset, quad_segs=QUADS)
        touching = {
            net
            for (net, side), shape in areas[offset].items()
            if side == face and shape.intersects(material)
        }
        perturbations.append(touching)
    inner, nominal, outer = perturbations
    require(inner <= nominal <= outer, "注入边界不单调")
    return nominal if inner == outer else None


def _trial(item, row, hit, labels, nets, counts, areas, width):
    pair = labels[row["index"]]
    connected = _names(hit, areas, width) if width else set(pair)
    if connected is None:
        require(
            item == {"id": row["index"], "rank": item["rank"], "uncertain": True},
            "未排除边界不稳定题",
        )
        return None
    require(set(pair) <= connected and not item.get("uncertain"), "未连通目标两网或误拒绝")
    require(
        {nets[j] for j in item["touched"]} == connected and len(connected) == len(item["touched"]),
        "额外网络判断错误",
    )
    changed = {i for i, (a, b) in enumerate(labels) if a in connected and b in connected}
    require(sorted(changed) == item["affected"], "变化网对不符")
    expected = sum(counts[labels[i][0]] * counts[labels[i][1]] for i in changed)
    require(item["different"] == expected and item.get("width") == width, "变化端点或线宽不符")
    return changed


def _check_run(raw, name, geo, nets, labels, sizes, pairs, seq, presets):
    kind, width = RUNS[name]
    records = raw["records"]
    require(len(records) == len(seq), "题目数不对")
    dataset = []
    for j, i in enumerate(seq):
        row, item = pairs[i], records[j]
        require(i == row["index"] == item["id"] and item["rank"] == j + 1, "编号或网对不符")
        hit = row[kind] if kind else None
        dataset.append(_trial(item, row, hit, labels, nets, sizes, geo, width))
    unstable = [i + 1 for i, t in enumerate(dataset) if t is None]
    require(unstable == raw["uncertain"], "边界分歧列表不符")
    scores = {}
    for label, chosen in presets.items():
        value = score(dataset, chosen)
        require(value == raw["scores"][label], "发现、区分或逐题签名不符")
        scores[label] = value
    return {
        "nearest": kind,
        "line_mm": width,
        "uncertain_ranks": unstable,
        "stable": len(dataset) - len(unstable),
        "only_two": sum(bool(r) and len(r) == 1 for r in dataset),
        "scores": scores,
        "changed_indices": [sorted(r) if r is not None else None for r in dataset],
    }, dataset


def compare(value):
    source = captures()["Pulse"]
    doc = value["doc"]
    require(doc["net_count"] == 15 and doc["physical_test"] is False, "样板不符")
    pairs = doc["pairs"]
    _, aux = check_capture("Pulse", {"doc": doc, "shared": 0}, source)
    art, design, tips, nominal = aux
    nets = sorted(set(design.values()))
    labels = list(combinations(nets, 2))
    n = len(labels)
    sizes = Counter(design.values())
    layers = {0: nominal}
    for delta in (-0.005, 0.005):
        layers[delta] = layers_by_net(art, design, tips, delta)

    def rank(kind):
        result = []
        for row in pairs:
            hit = row[kind]
            rounded = math.floor(1000 * hit["distance_mm"] + 0.5 + 1e-8)
            require(rounded == hit["rounded_um"], "微米舍入不符")
            result.append((rounded, row["index"]))
        return [i for _, i in sorted(result)]

    seq = rank("all")
    require(value["sequence"] == seq, "题号未按铜边顺序")
    presets = {
        "all": seq[:8],
        "pads": rank("pads")[:8],
        "fixed": [labels.index(tuple(p.split("/"))) for p in FIXED],
    }
    require(value["preset"] == presets, "八对清单发生变化")
    results = {}
    require(set(value["tables"]) == set(RUNS), "变体不完整")
    for name in RUNS:
        record, data = _check_run(
            value["tables"][name], name, layers, nets, labels, sizes, pairs, seq, presets
        )
        results[name] = record
        if name == "base":
            original = data
    masks = coverage(original, n)
    fixed = greedy_order(masks, LIMIT)
    require(fixed == presets["fixed"], "固定清单和贪心次序不一致")
    curve = []
    for k, row in enumerate(value["curve"]):
        chosen = row["chosen"]
        require(k == row["budget"] and chosen == fixed[:k], "本样板最优路径或预算改变")
        best, nodes = exact_bound(masks, k, chosen)
        require(best == row["maximum"], "两种搜索的最大值不同")
        curve.append(
            {"checks": k, "maximum": best, "python_nodes": nodes, "js_nodes": row["visited"]}
        )
    require(len(curve) == 9, "预算列表不全")
    before = results["base"]["scores"]["all"]["signature"]
    first = [seq[8], *seq[1:8]]
    require(first == value["first"], "引导换对错误")
    demo = score(original, first)
    after = demo["signature"]
    gained = [i + 1 for i in range(n) if after[i] and not before[i]]
    lost = [i + 1 for i in range(n) if before[i] and not after[i]]
    return {
        "schema": "probesplit.isolation-budget/1",
        "physical_test": False,
        "training": "base",
        "method": "single added stroke on separate copies of Pulse, or isolated two-net merge",
        "net_pairs": [list(p) for p in labels],
        "event_pair_indices": seq,
        "preset_indices": presets,
        "curve": curve,
        "first_exchange": {"indices": first, "gained": gained, "lost": lost, "score": demo},
        "runs": results,
        "summary": {
            "combinations": math.comb(n, LIMIT),
            "checks": LIMIT,
            "maximum": curve[-1]["maximum"],
            "stable": [v["stable"] for v in results.values()],
            "fixed": [v["scores"]["fixed"]["detected"] for v in results.values()],
            "base_patterns": results["base"]["scores"]["fixed"]["patterns"],
            "controls": value["controls"],
        },
    }


def compute():
    raw = examples(deflate=True)["Pulse"]
    result = subprocess.run(
        ["node", "tools/check_eight.cjs"],
        cwd=ROOT,
        input=raw,
        stdout=subprocess.PIPE,
        timeout=90,
        check=True,
    )
    return compare(json.loads(result.stdout))


def replay():
    data = compute()
    require(data == read_json(PROOF), "八对试验和保留证据不一致")
    return data


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out", type=Path, help="输出到全新路径，默认核对")
    args = parser.parse_args()
    if args.out:
        data = compute()
        save_json(args.out, data)
    else:
        data = replay()
    print(json.dumps(data["summary"], ensure_ascii=False))


if __name__ == "__main__":
    main()
