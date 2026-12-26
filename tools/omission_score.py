"""Run from manufacturing readings, then unseal the independent edit manifest.

No EDA installation is needed to replay archived samples. The physical board
was not fabricated. A removed design primitive models grossly missing metal,
not the width or resistance of a real defect.
"""

from __future__ import annotations

import argparse
import json
import tempfile
from collections import Counter
from itertools import combinations
from pathlib import Path

from shapely import LineString

from probesplit.board import load, read_json, require, save_json
from probesplit.bridge import digest
from probesplit.cam import registered_tips
from probesplit.copper import Copper
from probesplit.session import study_for
from tools.make_coupon import code
from tools.native_cases import EX, MASTER, omit_set
from tools.native_sweep import SAMPLES
from tools.omission_cam import DATA, DRILL, IDS, ROOT, read_sample, record
from tools.recheck_partitions import drive

NETS = ("STAR", "LINK", "LOOP")


def solve(bits, models):
    """Use only requested readings to diagnose every net, even unchanged ones."""
    labels = sorted(p for s in models.values() for p in s.labels)
    require(
        set(bits) == {"|".join(pair) for pair in combinations(labels, 2)}
        and all(type(v) is int and v in (0, 1) for v in bits.values()),
        "需要全部焊盘对的二值读数",
    )

    def read(pair):
        return "closed" if bits["|".join(sorted(pair))] else "open"

    return {net: drive(s, read) for net, s in models.items()}


def describe_changes(board, models):
    """Assign a removed primitive to a model site using geometric overlap."""
    entries = {}
    for trace in board["traces"]:
        segment = LineString([trace["a"], trace["b"]])
        matches = [
            s.key
            for s in models[trace["net"]].topo.sites
            if s.layer == trace["layer"]
            and s.kind == "trace"
            and segment.intersection(LineString(s.path).buffer(0.0001)).length > 0.01
        ]
        require(len(matches) == 1, "图元与代表截面对应关系不唯一")
        entries[trace["id"]] = (trace["net"], matches[0])
    for via in board["vias"]:
        matches = [
            s.key
            for s in models[via["net"]].topo.sites
            if s.kind == "via" and list(s.xy) == via["xy"]
        ]
        require(len(matches) == 1, "过孔位置不符")
        entries[via["id"]] = (via["net"], matches[0])
    return entries


def validate_metal(art, board, removed):
    registered_tips(art, board["pads"])

    def stroke(face, a, b, width):
        # JLCEDA's 4:5 millimetre plot has five decimal places.
        return (face, *sorted(tuple(round(v, 5) for v in xy) for xy in (a, b)), width)

    expected = Counter(
        stroke(t["layer"], t["a"], t["b"], t["width"])
        for t in board["traces"]
        if t["id"] not in removed
    )
    plotted = Counter(
        stroke(face, m.a, m.b, m.width)
        for face, marks in art.layers.items()
        for m in marks
        if m.kind == "line"
    )
    require(expected == plotted, "光绘的走线、层或宽度与缺铜清单不符")
    (via,) = board["vias"]
    require(len(art.holes) == int(via["id"] not in removed), "钻孔数量与缺铜清单不符")
    if art.holes:
        hole = art.holes[0]
        require(list(hole.a) == via["xy"] and hole.width == via["drill"], "样板钻孔位置或大小不符")
        for marks in art.layers.values():
            require(
                any(m.kind == "C" and m.a == hole.a and m.width == via["diameter"] for m in marks),
                "过孔环不符",
            )


def validate_origin(folder, ident, source, board):
    art = read_sample(folder / ident)
    removed = tuple(map(code, SAMPLES[ident]))
    require(
        source["sample"] == ident
        and source["omitted"] == list(removed)
        and art.checksums == source["preserved"]
        and source["source_preserved"] == board["source"]["project_sha256"],
        "缺铜设置或文件摘要不符",
    )
    with tempfile.TemporaryDirectory() as temp:
        rebuilt = omit_set(MASTER, Path(temp) / "SplitLab", removed)
        require(digest(rebuilt) == source["input_sha256"], "按清单重新生成的原生工程与归档不一致")
    validate_metal(art, board, removed)
    actual = source["observed"]
    require(
        actual["lines"] == sum(m.kind == "line" for group in art.layers.values() for m in group)
        and len(art.holes) == actual["vias"] == int(DRILL in source["members"]),
        "图元计数与制造包不符",
    )
    require(
        set(source["format"]) == {"epcb2", "esch2", "ecfg"}
        and all(item["error"] == item["warning"] == 0 for item in source["format"].values()),
        "样板格式校验异常",
    )
    return removed


def check_native(bits, models, actual):
    # Count mutually unreachable sets of pads per net, separately from the
    # diagnosis model. These coupons have no free-standing copper fragments.
    missing = []
    within = set()
    for net, s in models.items():
        links = {p: {p} for p in s.labels}
        for a, b in s.columns:
            pair = "|".join(sorted((a, b)))
            within.add(pair)
            if bits[pair]:
                links[a].add(b)
                links[b].add(a)
        require(all(links[p] == links[q] for p in links for q in links[p]), "通断不传递")
        parts = len({frozenset(block) for block in links.values()})
        missing.extend([net] * (parts - 1))
    require(
        len(within) == sum(len(s.columns) for s in models.values())
        and not any(bits[p] for p in set(bits) - within),
        "制造读数出现意外跨网连通",
    )
    require(
        actual["ratlines"] == len(missing) and set(actual["nets"]) == set(missing),
        "EDA 飞线与光绘分组数不符",
    )
    require(
        all(g["name"] == "Connection Error" for g in actual["drc"])
        and {n for g in actual["drc"] for n in g["nets"]} == set(missing),
        "EDA DRC 与光绘断开网络不符",
    )


def score(folder, measurements):
    board = load(EX / "splitlab.json")
    models = {name: study_for(Copper(board, name)) for name in NETS}
    require(set(measurements["bits"]) == set(IDS), "测量编号不完整")
    output = {i: solve(measurements["bits"][i], models) for i in IDS}

    # All decisions are frozen. Only now load the source log and match the
    # missing primitives to the corresponding site by geometric overlap.
    truth = read_json(folder / "origin.json")
    require(set(truth) == set(IDS) == set(SAMPLES), "原生实验清单不完整")
    entries = describe_changes(board, models)
    stats = Counter()
    reports = {}
    for ident, runs in output.items():
        bits = measurements["bits"][ident]
        missing = validate_origin(folder, ident, truth[ident], board)
        actual = truth[ident]["observed"]
        check_native(bits, models, actual)
        sites = [entries[k] for k in missing]
        stats["boards"] += 1
        stats["networks"] += len(runs)
        stats["within_net"] += 10
        stats["between_net"] += 26
        stats["ratlines"] += actual["ratlines"]
        stats["flawed_boards_without_ratlines"] += int(bool(missing) and actual["ratlines"] == 0)
        for name, s in models.items():
            omitted = [k for n, k in sites if n == name]
            outcome = runs[name]
            full = "".join(str(bits["|".join(sorted(p))]) for p in s.columns)
            expected = [k for k, sig in s.summary()["signature"].items() if full == sig]
            require(outcome["candidates"] == expected, "核对结果与全部测量对不符")
            outcome["vector"] = full
            outcome["omitted_sites"] = omitted
            if len(omitted) < 2:
                key = omitted[0] if omitted else "OK"
                require(
                    key in expected and expected == outcome["before"]["candidates"],
                    "单处或完好样板丢失真值",
                )
                if omitted:
                    stats["single"] += 1
                    stats["single_" + ("hidden" if "OK" in expected else outcome["state"])] += 1
                else:
                    stats["intact_nets"] += 1
            else:
                stats["double"] += 1
                stats["double_" + ("same_table" if expected else "conflict")] += 1
            stats["strict_steps"] += outcome["before"]["steps"]
            stats["confirm_steps"] += outcome["extra"]
        reports[ident] = {"ratlines": actual["ratlines"], "nets": runs}
    require(digest(MASTER) == board["source"]["project_sha256"], "原工程摘要变化")
    return {
        "schema": "splitlab.assessment/1",
        "physical_test": False,
        "readings": "as-exported manufacturing layers, no injected cuts",
        "summary": dict(stats),
        "boards": reports,
    }


def replay():
    actual = record(DATA)
    require(actual == read_json(ROOT / "evidence/omission-readings.json"), "制造读数与归档不符")
    assessment = score(DATA, actual)
    require(assessment == read_json(ROOT / "evidence/omissions.json"), "缺铜核对结果与归档不符")
    return assessment


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--samples", type=Path, default=DATA)
    parser.add_argument("--out", type=Path)
    args = parser.parse_args()
    result = score(args.samples, record(args.samples))
    if args.out:
        save_json(args.out, result)
    print(json.dumps(result["summary"], indent=2))


if __name__ == "__main__":
    main()
