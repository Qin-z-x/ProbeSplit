"""Cross-check IPC and browser results against CAD snapshots and independent copper grids."""

from __future__ import annotations

import argparse
import hashlib
import json
import math
import subprocess
from collections import Counter
from itertools import combinations
from pathlib import Path

from shapely import Point

from probesplit.audit_geometry import _copper, derive
from probesplit.audit_input import read_export
from probesplit.board import load, read_json, require, save_json
from probesplit.cam import registered_tips, ring_points
from probesplit.web_assets import encode
from tools.fab_samples import BOARDS, EDIT, ROOT, captures
from tools.ipc_samples import BASE, DEMO, SOURCE, VARIANTS, inputs
from tools.ipc_variants import divided, exchanged, renamed

PROOF = ROOT / "evidence/ipc.json"


def single(items):
    (only,) = items
    return only


def locate(board, xy, face):
    """Choose by physical location in the old CAD input, before inspecting net names."""
    return single(
        p for p in board["pads"] if p["layer"] in (12, face) and math.dist(p["xy"], xy) < 0.003
    )


def design(tag, board):
    """Design intent comes from the editor snapshots, never the JS reader."""
    nets = {p["label"]: p["net"] or "N/C" for p in board["pads"]}
    vias = [v["net"] for v in board["vias"]]
    if tag in VARIANTS:
        controls = {d.name: d for d in (exchanged(), renamed(), divided())}
        control = controls[tag]
        record = read_json(SOURCE / "origin.json")["projects"][tag]
        schematic = {p["ref"]: p["net"] for p in record["schematic_pins"] if p["pin"] == "1"}
        require(len(schematic) == len(nets) == len(control.pads), "对照原理图端点数不符")
        for ref, net, face, x, y in control.pads:
            q = locate(board, (x * 0.0254, y * 0.0254), face)
            require(q["ref"] == ref and schematic[ref] == net, "绘图与原理图读回不符")
            nets[q["label"]] = net
        vias = [v[1] for v in control.vias]
    return nets, vias


def geometry(job, board, sources):
    """Use Python positive-copper and drill readers, plus raster and polygon partitions.

    Flying names are used only to verify pad registration. Geometry is inferred
    without nets. For K03X the intentional change to four names is applied last.
    """
    name = job
    folder = SOURCE / (name + "-cam") if name in VARIANTS else ROOT / sources[name]["folder"]
    art = read_export(folder, board)
    flying = {}
    for pin in art.pins:
        p = locate(board, pin.xy, pin.face)
        require(p["label"] not in flying, "重复端点")
        flying[p["label"]] = pin.net
    fixed = [{**p, "net": flying[p["label"]]} for p in board["pads"]]
    tips = registered_tips(art, fixed)
    for i, via in enumerate(board["vias"]):
        hole = single(h for h in art.holes if h.a == h.b and math.dist(via["xy"], h.a) < 0.003)
        tips["via-" + str(i)] = (1, ring_points(hole)[0])
    labels = derive(art, tips, board["outline"], 20 if name == "Practice" else 10)
    return labels, flying


def verify_pairs(a, b, summary):
    edges = list(combinations(range(len(a)), 2))
    left = {(i, j) for i, j in edges if a[i] == a[j]}
    right = {(i, j) for i, j in edges if b[i] == b[j]}
    require(
        summary["pairs"] == len(edges)
        and summary["declaredClosed"] == len(left)
        and summary["actualClosed"] == len(right)
        and summary["declaredGroups"] == len(set(a))
        and summary["actualGroups"] == len(set(b)),
        "焊盘对统计不符",
    )
    for key, wrong in (("open", left - right), ("short", right - left)):
        shown = set(map(tuple, summary[key]))
        require(
            len(wrong) == summary[key + "s"]
            and len(shown) == min(48, len(wrong))
            and shown <= wrong,
            "样例对或差异数错误",
        )
    return left ^ right


def verify_review(report, delta, n):
    """Subsets in increasing size of each nine-pad example, including the tie."""
    require(all(set(report["one"]).intersection(edge) for edge in delta), "仍有未覆盖差异")
    if not delta:
        require(
            report["minimum"] == 0 and not report["always"] and not report["sometimes"],
            "零差异误报",
        )
        return
    require(n == 9, "有差异的九点对照之外出现变化")
    plans = []
    for k in range(n + 1):
        plans = [
            set(s) for s in combinations(range(n), k) if all(set(s).intersection(e) for e in delta)
        ]
        if plans:
            break
    always = set.intersection(*plans)
    require(
        report["minimum"] == len(plans[0])
        and set(report["one"]) in plans
        and set(report["always"]) == always
        and set(report["sometimes"]) == set.union(*plans) - always
        and (report["other"] is None) == (len(plans) == 1),
        "最小方案或共同端点不符",
    )
    if len(plans) > 1:
        require(
            set(report["other"]) in plans and set(report["other"]) != set(report["one"]),
            "并列方案错误",
        )


def compare(doc, board, netlist, copper_rows, ipc_bytes):
    pads = doc["pads"]
    nets, via_nets = netlist
    copper, fly = copper_rows
    keys = []
    lines = ipc_bytes.decode().splitlines()
    used = set()

    def read_row(record, expected, via):
        line = record["ipc_line"]
        row = lines[line - 1]
        require(
            line not in used
            and row[:3] in ("317", "327")
            and (row[20:32] == "VIA   -     ") == via,
            "IPC 原始行缺失或重复",
        )
        used.add(line)
        xy = [int(row[s : s + 7]) * 0.00254 for s in (42, 50)]
        require(
            row[3:20].strip() == record["ipc_net"] == expected
            and math.dist(xy, record["ipc_xy_mm"]) < 1e-9
            and math.dist(xy, record["xy_mm"]) < 0.003,
            "IPC 网名或位置与原始行、工程不符",
        )
        return row

    for record in pads:
        p = locate(board, record["xy_mm"], record["face"])
        key = p["label"]
        original = read_row(record, nets[key], False)
        require(
            fly[key] == record["flying_net"]
            and p["ref"] == original[20:26].strip()
            and p["pin"] == original[27:32].strip(),
            "端点标识或飞针标签错误",
        )
        keys.append(key)
    require(len(keys) == len(set(keys)) == len(nets), "焊盘覆盖不完整")
    de = [(nets[k], k if nets[k] == "N/C" else None) for k in keys]
    fl = [fly[k] for k in keys]
    co = [copper[k] for k in keys]
    for field, values in (("design_group", de), ("flying_group", fl), ("copper_group", co)):
        check_groups([p[field] for p in pads], values)
    diffs = doc["diffs"]
    delta = verify_pairs(de, co, diffs["designCopper"])
    verify_pairs(fl, co, diffs["flyCopper"])
    verify_pairs(de, fl, diffs["designFly"])
    verify_review(doc["review"], delta, len(keys))
    via = doc["vias"]
    placed = set()
    for mark in via:
        index = single(
            i for i, v in enumerate(board["vias"]) if math.dist(mark["xy_mm"], v["xy"]) < 0.003
        )
        require(index not in placed, "重复过孔")
        placed.add(index)
        read_row(mark, via_nets[index], True)
        de.append((via_nets[index], None))
        co.append(copper["via-" + str(index)])
    require(len(placed) == len(via_nets) and len(used) == len(pads) + len(via), "漏掉过孔或原始行")
    check_groups([p["copper_root"] for p in pads + via], co)
    changes = Counter()
    for j in range(len(pads), len(co)):
        for i in range(j):
            a = de[i] == de[j]
            b = co[i] == co[j]
            changes["pairs"] += 1
            if a != b:
                changes["opens" if a else "shorts"] += 1
    require(
        all(changes[key] == doc["viaCheck"][key] for key in ("pairs", "opens", "shorts")),
        "过孔对照不一致",
    )
    examples = doc["viaCheck"]["examples"]
    by_line = {q["ipc_line"]: i for i, q in enumerate(pads + via)}
    for item in examples:
        i, j = map(by_line.get, item["lines"])
        require(
            j >= len(pads)
            and i < j
            and item["expected"] == (de[i] == de[j])
            and item["copper"] == (co[i] == co[j])
            and item["expected"] != item["copper"],
            "过孔差异举例错误",
        )
    return {
        "pairs": diffs["designCopper"]["pairs"],
        "via_pairs": changes["pairs"],
        "opens": diffs["designCopper"]["opens"],
        "shorts": diffs["designCopper"]["shorts"],
        "via_opens": changes["opens"],
        "via_shorts": changes["shorts"],
        "minimum": doc["review"]["minimum"],
        "tied": doc["review"]["other"] is not None,
        "status": doc["status"],
    }


def check_groups(ids, values):
    require(
        len(ids) == len(values)
        and all(
            (ids[i] == ids[j]) == (values[i] == values[j])
            for i, j in combinations(range(len(ids)), 2)
        ),
        "独立计算的分组不同",
    )


def check_spots(job, board, sources, baseline, marks):
    """An example is on copper in one file and clear of it in the other."""
    name = "148-K03" if job == EDIT else job
    folder = SOURCE / (name + "-cam") if name in VARIANTS else ROOT / sources[name]["folder"]
    current = _copper(read_export(folder, board), board["outline"])
    for p in marks:
        sample = Point(p["xy"]).buffer(0.002)
        layer = p["face"]
        yes, no = baseline[layer], current[layer]
        if p["kind"] == "extra":
            yes, no = no, yes
        require(yes.covers(sample) and no.disjoint(sample), "铜区差异坐标没有独立几何证据")
    return len(marks)


def compute():
    ipc, zips = inputs(deflate=True)
    payload = {"ipc": encode(ipc), "zips": encode(zips), "examples": DEMO}
    run = subprocess.run(
        ["node", "tools/check_ipc.cjs"],
        cwd=ROOT,
        input=json.dumps(payload),
        text=True,
        encoding="utf8",
        stdout=subprocess.PIPE,
        check=True,
        timeout=120,
    )
    output = json.loads(run.stdout)
    boards = {name: load(ROOT / "examples" / (name.lower() + ".json")) for name in BASE}
    designs = {n: design(n, boards.get(n, boards["SplitLab"])) for n in ipc}
    sources = captures()
    job_maps = {
        k: geometry(k, boards[k] if k in BOARDS else boards["SplitLab"], sources)
        for k in zips
        if k != EDIT
    }
    labels, fly = job_maps["148-K03"]
    require(list(fly.values()).count("LINK") == 4, "人工对照的原件分组不符")
    job_maps[EDIT] = (labels, {k: "STAR" if v == "LINK" else v for k, v in fly.items()})
    sample = boards["SplitLab"]
    baseline = _copper(read_export(ROOT / sources["148-K01"]["folder"], sample), sample["outline"])
    rows = []
    used = set()
    for row in output["rows"]:
        i, z, doc = row["i"], row["z"], row["doc"]
        require((i, z) not in used and ((i == z) if i in BOARDS else z not in BOARDS), "配对错误")
        used.add((i, z))
        for key, data in [("ipc", ipc[i]), ("zip", zips[z])]:
            require(doc["source_sha256"][key] == hashlib.sha256(data).hexdigest(), "输入摘要错误")
        stats = compare(doc, boards.get(i, boards["SplitLab"]), designs[i], job_maps[z], ipc[i])
        if i == "SplitLab" and z != "148-K01":
            require(
                doc["source_sha256"]["reference"] == hashlib.sha256(zips["148-K01"]).hexdigest(),
                "存档 ZIP 摘要不符",
            )
            stats["spots"] = check_spots(z, sample, sources, baseline, doc["artwork"]["examples"])
        else:
            require(doc["artwork"] is None, "没有另选存档时报告了几何差异")
        rows.append({"design": i, "job": z, **stats})
    require(len(rows) == 82 and output["result"]["refused"] >= 80, "IPC 配对或边界检查数量变化")

    def totals(items):
        return {
            "comparisons": len(items),
            "pad_pairs": sum(r["pairs"] for r in items),
            "via_pairs": sum(r["via_pairs"] for r in items),
            "ties": sum(r["tied"] for r in items),
            "artwork_spots": sum(r.get("spots", 0) for r in items),
        }

    return {
        "schema": "probesplit.ipc-proof/1",
        "physical_test": False,
        "notes": "Repeated combinations. Tables and IPC are not independent witnesses of physical continuity.",
        "summary": {
            "native": totals([r for r in rows if r["job"] != EDIT]),
            "synthetic_flying_table": totals([r for r in rows if r["job"] == EDIT]),
            "review": output["review"],
            "rejections": output["result"]["refused"],
        },
        "runs": sorted(rows, key=lambda r: (r["design"], r["job"])),
    }


def replay():
    value = compute()
    require(value == read_json(PROOF), "独立端点及过孔核对结果变化")
    return value


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out", type=Path)
    args = parser.parse_args()
    if args.out:
        result = compute()
        save_json(args.out, result)
    else:
        result = replay()
    print(json.dumps(result["summary"], ensure_ascii=False))
