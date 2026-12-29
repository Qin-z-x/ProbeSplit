"""Independent GEOS verification of same-layer gaps and virtual copper bridges.

Do not reuse the browser's feature assignments. Derive each net's material
from connected, drilled polygons and independently registered design contacts.
"""

from __future__ import annotations

import argparse
import json
import math
import subprocess
from collections import defaultdict
from itertools import combinations
from pathlib import Path

from shapely import LineString, Point, box, get_parts, union_all

from probesplit.audit import audit
from probesplit.audit_input import align, read_export
from probesplit.board import load, read_json, require, save_json
from probesplit.cam import ring_points
from probesplit.cam_input import Mark
from tools.fab_samples import BOARDS, ROOT, captures, encode, examples
from tools.fab_score import shapes

PROOF = ROOT / "evidence/gaps.json"
TOL = 0.000025  # mm, covers polygonal arc and exported coordinate rounding in these fixtures
THRESHOLDS = (200, 250, 500, 1000)
QUADS = 256


def polygon(mark, grow=0, quads=QUADS):
    # Construct buffered segments and boxes with GEOS. Arc sampling here
    # intentionally differs from the independent pixel/contour audit.
    x, y = mark.a
    w, h = mark.width, mark.height
    if mark.kind == "R":
        return box(x - w / 2 - grow, y - h / 2 - grow, x + w / 2 + grow, y + h / 2 + grow)
    if mark.kind == "O":
        sx, sy = max(0, w - h) / 2, max(0, h - w) / 2
        a, b = (x - sx, y - sy), (x + sx, y + sy)
    else:
        require(mark.kind in ("line", "C", "hole"), "不支持的几何")
        a, b = mark.a, mark.b
    geom = Point(a) if a == b else LineString([a, b])
    return geom.buffer(min(w, h) / 2 + grow, quad_segs=quads)


def layers_by_net(art, design, tips, grow=0):
    drill = union_all([polygon(h) for h in art.holes])
    parts = {}
    for face, marks in art.layers.items():
        layer = union_all([polygon(m, grow) for m in marks]).difference(drill)
        require(layer.is_valid and not layer.is_empty, "铜区为空或无效")
        parts.update({(face, i): piece for i, piece in enumerate(get_parts(layer))})

    def locate(face, xy):
        p = Point(xy)
        hits = [k for k, g in parts.items() if k[0] == face and g.contains(p)]
        require(len(hits) == 1, "不能确定几何片区")
        return hits[0]

    def attach(key, name):
        require(key not in assigned or assigned[key] == name, "同一片区归到了两个网")
        assigned[key] = name

    assigned = {}
    for name, (s, xy) in tips.items():
        attach(locate(s, xy), design[name])
    links = [tuple(locate(s, ring_points(h)[0]) for s in (1, 2)) for h in art.holes]
    for _ in range(len(links) + 1):
        count = len(assigned)
        for a, b in links:
            if a in assigned:
                attach(b, assigned[a])
            if b in assigned:
                attach(a, assigned[b])
        if len(assigned) == count:
            break
    require(assigned.keys() == parts.keys(), "有孤立铜区")
    by_net = defaultdict(list)
    for k, n in assigned.items():
        by_net[n, k[0]].append(parts[k])
    return {k: union_all(v) for k, v in by_net.items()}


def pads_by_net(art):
    # The Python mark type has no Gerber section flag. Align each pad to
    # a flying-probe record by side and position, never by browser id.
    result = defaultdict(list)
    drill = union_all([polygon(h) for h in art.holes])
    for pin in art.pins:
        for face in (1, 2) if pin.through else (pin.face,):
            marks = [
                m for m in art.layers[face] if m.kind != "line" and math.dist(pin.xy, m.a) <= 0.003
            ]
            require(len(marks) == 1, "焊盘不能独立对齐")
            result[pin.net, face].append(polygon(marks[0]).difference(drill))
    return {k: union_all(v) for k, v in result.items()}


def check_distance(item, a, b, regions):
    values = {
        s: regions[a, s].distance(regions[b, s])
        for s in (1, 2)
        if (a, s) in regions and (b, s) in regions
    }
    if not values:
        require(item is None, "没有同面铜区却报告了距离")
        return None
    require(item is not None and item["layer"] in values, "漏掉同面铜区")
    face = item["layer"]
    distance = min(values.values())
    x, y = item["from_mm"], item["to_mm"]
    require(
        abs(item["distance_mm"] - distance) < TOL and abs(math.dist(x, y) - distance) < TOL,
        f"距离不符 {a} / {b}，独立参考 {distance}，报告 {item['distance_mm']}",
    )
    for label, p in ((a, x), (b, y)):
        require(Point(p).distance(regions[label, face].boundary) < TOL, "最近位置未落在对应的铜边")
    require(abs(item["rounded_um"] / 1000 - distance) < 0.0005 + TOL, "间距显示舍入有误")
    return distance


def check_shapes(items, truth, results):
    require(len(items) == len(results) == len(truth), "几何用例总数不符")

    def material(m):
        return polygon(
            Mark(m["a"], m["b"], m["w"], m["h"], "line" if m["shape"] == "L" else m["shape"])
        )

    apart = 0
    for (a, b), touch, reply in zip(items, truth, results, strict=True):
        if touch:
            require(reply is None, "相交图元报告了正间距")
            continue
        require(reply is not None, "没有返回最近位置")
        first, second = material(a), material(b)
        d = first.distance(second)
        x, y = reply["p"], reply["q"]
        require(
            abs(reply["distance"] - d) < TOL
            and abs(math.dist(x, y) - d) < TOL
            and Point(x).distance(first.boundary) < TOL
            and Point(y).distance(second.boundary) < TOL,
            "最近点与独立多边形参照不符",
        )
        apart += 1
    return apart


def check_capture(name, entry, src):
    board = load(ROOT / "examples" / (BOARDS.get(name, "splitlab") + ".json"))
    art = read_export(ROOT / src["folder"], board)
    design, tips, _ = align(board, art, name == "Pulse")
    nets = sorted(set(design.values()))
    pairs = entry["doc"]["pairs"]
    require(
        [(r["from"], r["to"]) for r in pairs] == list(combinations(nets, 2)), "异网对遗漏或重复"
    )
    summary = {
        "capture": name,
        "nets": len(nets),
        "pairs": len(pairs),
        "first_five_shared": entry["shared"],
    }
    regions = layers_by_net(art, design, tips)
    seen = {}
    for kind, view in (("all", regions), ("pads", pads_by_net(art))):
        values = []
        for i, row in enumerate(pairs):
            require(row["index"] == i, "索引不符")
            distance = check_distance(row[kind], row["from"], row["to"], view)
            if distance is not None:
                values.append((distance, i))
        # Numerical values are checked above before testing counts. Use the
        # rounded bins of the actual report, treating ties explicitly.
        by_um = sorted((pairs[i][kind]["rounded_um"], i) for _, i in values)
        seen[kind] = by_um
        summary[kind] = {
            "same_face": len(values),
            "without_common_face": len(pairs) - len(values),
            "windows": [sum(d <= t for d, i in by_um) for t in THRESHOLDS],
        }
    k = min(5, len(seen["all"]), len(seen["pads"]))
    heads = [{i for d, i in seen[key][:k]} for key in ("all", "pads")]
    require(len(heads[0] & heads[1]) == entry["shared"], "前列交集不符")
    extra = None
    if name == "Pulse":
        summary["top_five"] = {
            k: [[pairs[i]["from"], pairs[i]["to"], d] for d, i in v[:5]] for k, v in seen.items()
        }
        extra = (art, design, tips, regions)
    return summary, extra


def check_bridges(doc, tests, extra):
    # A new straight stroke is added to a copy in memory. A contact with
    # a third net must not be credited as a simple two-net short.
    art, design, tips, nominal = extra
    layers = {grow: layers_by_net(art, design, tips, grow) for grow in (-0.005, 0.005)}
    layers[0] = nominal
    counts = defaultdict(int)
    for name in design.values():
        counts[name] += 1
    rows = doc["pairs"]
    expected = [i for d, i in sorted((r["all"]["rounded_um"], r["index"]) for r in rows)]
    require([x["id"] for x in tests] == expected, "注入没有覆盖完整的 105 个候选")
    log = []
    signatures = {"all": [], "pads": []}
    paired = {"both": 0, "all_only": 0, "pads_only": 0, "neither": 0}
    require(
        all(
            sum(p[k]["rounded_um"] <= t for p in rows) == 8
            for k, t in (("all", 200), ("pads", 500))
        ),
        "等量对照必须各有八对",
    )
    for i, result in enumerate(tests):
        row = rows[result["id"]]
        hit = row["all"]
        face = hit["layer"]
        line = LineString([hit["from_mm"], hit["to_mm"]])
        connected = {}
        for grow, regions in layers.items():
            added = line.buffer(0.030 + grow, quad_segs=QUADS)
            connected[grow] = sorted(
                name
                for (name, s), shape in regions.items()
                if s == face and added.intersects(shape)
            )
        a, b = row["from"], row["to"]
        record = {"rank": i + 1, "pair": [a, b], "layer": face, "um": hit["rounded_um"]}
        require({a, b} <= set(connected[0]), "新增铜未接上目标两网")
        varying = connected[-0.005] != connected[0.005]
        require(bool(result.get("uncertain")) == varying, "边界不确定的处理冲突")
        if varying:
            record.update(
                {"status": "uncertain", "inner": connected[-0.005], "outer": connected[0.005]}
            )
        else:
            names = connected[0]
            require(names == result["nets"], "触及网络清单不符")
            changed = [r for r in rows if r["from"] in names and r["to"] in names]
            without = sum(counts[r["from"]] * counts[r["to"]] for r in changed)
            require(result["different"] == without, "改变的端点对数不符")
            record.update(
                {
                    "status": "two" if len(names) == 2 else "additional",
                    "additional_nets": [s for s in names if s not in (a, b)],
                    "changed_pairs": without,
                }
            )
            for t in (200, 250):
                triggered = [r["index"] for r in changed if r["all"]["rounded_um"] <= t]
                require(sorted(result[f"at{t}"]) == triggered, "窗口内的通断变化不符")
                record[f"triggered_at_{t}"] = len(triggered)
            minimum = [min(p[k]["rounded_um"] for p in changed) for k in ("all", "pads")]
            require(result["minimum"] == minimum, "最小可见范围不符")
            record["minimum_um"] = {"all": minimum[0], "pads": minimum[1]}
            for k, t, source in (("all", 200, "at200"), ("pads", 500, "atPads500")):
                sig = tuple(p["index"] for p in changed if p[k]["rounded_um"] <= t)
                require(sorted(result[source]) == list(sig), "八对通断记录不符")
                signatures[k].append(sig)
            record["triggered_pads_500"] = len(signatures["pads"][-1])
            left, right = bool(signatures["all"][-1]), bool(signatures["pads"][-1])
            label = (
                ("both" if right else "all_only") if left else ("pads_only" if right else "neither")
            )
            paired[label] += 1
        log.append(record)
    summary = {k: sum(r["status"] == k for r in log) for k in ("two", "additional", "uncertain")}
    require(summary == {"two": 33, "additional": 69, "uncertain": 3}, "注入结果变化")
    comparison = {
        "post_hoc": True,
        "candidates_each": 8,
        "stable": len(signatures["all"]),
        "selection_limit_um": {"all": 200, "pads": 500},
        "pairing": paired,
        "with_visible_change": {
            key: sum(bool(row) for row in sig) for key, sig in signatures.items()
        },
        "distinct_nonzero_patterns": {key: len(set(sig) - {()}) for key, sig in signatures.items()},
    }
    return summary, log, comparison


def check_original(records, sources):
    baseline = load(ROOT / "examples/splitlab.json")
    witness = read_export(ROOT / sources["148-K03"]["folder"], baseline)
    test = audit(baseline, witness)
    require(test["counts"]["short"] == 12, "原生 K03 的短接数量有变化")
    merged = [set(v) for v in test["artwork"].values()]
    sides = test["design"]
    require(len(records) == 3, "K01 异网对数量有误")
    for row in records:
        a, b = row["nets"]
        require(
            row["short"] == any(set(sides[a] + sides[b]) <= group for group in merged),
            "实际搭线与复核不符",
        )
    return records


def compute():
    items, truth = shapes()
    payload = json.dumps(
        {"shapes": items, "samples": encode(examples(all_clients=True, deflate=True))}
    )
    process = subprocess.run(
        ["node", "tools/check_gap.cjs"],
        cwd=ROOT,
        input=payload,
        encoding="utf8",
        stdout=subprocess.PIPE,
        check=True,
        timeout=90,
    )
    js = json.loads(process.stdout)
    checked = check_shapes(items, truth, js["geometry"])
    files = captures()
    expect = {f"{n}-K0{k}" for n in ("140", "148") for k in (1, 5, 7)} | set(BOARDS)
    require(
        set(js["examples"]) == expect and set(js["refused"]) == set(files) - expect,
        "有效或拒绝的目录不符",
    )
    runs, extra = [], None
    for name, entry in sorted(js["examples"].items()):
        data, aux = check_capture(name, entry, files[name])
        runs.append(data)
        if aux:
            extra = aux
    stress, cases, comparison = check_bridges(js["examples"]["Pulse"]["doc"], js["bridges"], extra)
    summary = {
        "files": len(runs),
        "refused": len(js["refused"]),
        "network_pairs": sum(r["pairs"] for r in runs),
        "all_separations": sum(r["all"]["same_face"] for r in runs),
        "pad_separations": sum(r["pads"]["same_face"] for r in runs),
        "geometry": {
            "disjoint": checked,
            "intersecting": len(items) - checked,
            "controls": js["controls"],
        },
        "pulse_injections": stress,
    }
    return {
        "schema": "probesplit.same-layer/1",
        "physical_test": False,
        "summary": summary,
        "thresholds_um": list(THRESHOLDS),
        "polygon_tolerance_mm": TOL,
        "compared": runs,
        "skipped": sorted(js["refused"]),
        "original_K03_in_K01_order": check_original(js["cross"], files),
        "synthetic_width_mm": 0.060,
        "equal_budget": comparison,
        "synthetic_pulse": cases,
    }


def replay():
    report = compute()
    require(report == read_json(PROOF), "邻近铜区复算记录发生变化")
    return report


def verify():
    report = replay()
    run = subprocess.run(
        ["node", "tools/check_gap.cjs", "--page"],
        cwd=ROOT,
        stdout=subprocess.PIPE,
        encoding="utf8",
        check=True,
        timeout=90,
    )
    samples = json.loads(run.stdout)
    require(
        samples
        == {
            "eligible": 5,
            "refused": 5,
            "injections": 105,
            "firstFiveShared": 0,
            "syntheticExcluded": "K03X",
        },
        "内置间距样例或搭桥结果变化",
    )
    return {"embedded": samples, "python_comparison": report["summary"]}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out", type=Path, help="保存到新文件，缺省复核")
    args = parser.parse_args()
    if args.out:
        data = compute()
        save_json(args.out, data)
    else:
        data = replay()
    print(json.dumps(data["summary"], ensure_ascii=False))


if __name__ == "__main__":
    main()
