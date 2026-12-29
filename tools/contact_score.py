"""Independently enumerate usable pair sets and electrical partitions at every threshold."""

from __future__ import annotations

import argparse
import json
import math
import subprocess
from collections import Counter
from itertools import combinations, product

from probesplit.audit_input import align, read_export
from probesplit.board import load, read_json, require, save_json
from tools.contact_geometry import verify_faces
from tools.contact_samples import examples
from tools.fab_samples import BOARDS, ROOT, captures, encode
from tools.fab_score import _labels
from tools.zipopen_geometry import check_model, geometries
from tools.zipopen_policy import MODES

PROOF = ROOT / "evidence/contact.json"
DIAMETERS = (100, 200, 400, 600)


def can(a, b, mode):
    return mode == "both" or a == b and mode in ("same", "top" if a == 1 else "bottom")


def limits(a, b):
    lower, upper = math.inf, math.inf
    if a["face"] == b["face"]:
        lower = max(0, math.floor((math.dist(a["point"], b["point"]) / 2 - 1e-9) * 1e6))

        # Maximum distance between points on the two pad bounding boxes.
        def corners(p):
            x, y = p["a"]
            return [(x + i * p["w"] / 2, y + j * p["h"] / 2) for i, j in product((-1, 1), repeat=2)]

        far = max(math.dist(i, j) for i in corners(a["pad"]) for j in corners(b["pad"]))
        upper = math.ceil((far / 2 + 1e-9) * 1e6)
    return min(a["low"], b["low"], lower), min(a["high"], b["high"], upper)


def weights(pads, mode, items):
    result = {}
    given = {k: (lo, hi, tuple(faces)) for k, lo, hi, faces in items}
    for i, (a, b) in enumerate(combinations(pads, 2)):
        poses = {
            (x["face"], y["face"]): limits(x, y)
            for x, y in product(a["faces"], b["faces"])
            if can(x["face"], y["face"], mode)
        }
        if not poses:
            continue
        lo = max(q[0] for q in poses.values())
        hi = max(q[1] for q in poses.values())
        require(
            given[i][:2] == (lo, hi) and poses[given[i][2]][0] == lo, "板面选择或接触圆余量有误"
        )
        result[i] = (lo, hi)
    require(len(given) == len(items) == len(result), "可选的端点对数量有误")
    return result


def groups(values, indices):
    classes = {}
    for k, row in values.items():
        signature = "".join(row[i] for i in indices)
        classes.setdefault(signature, []).append(k)
    count = math.comb(len(values), 2) - sum(math.comb(len(g), 2) for g in classes.values())
    return len(classes), count


def check_supplement(model, values, left, weights_by_pair, allowed, leaf, diameter, totals):
    # The best permissible *next* radius depends on the unresolved cases, not
    # on faults excluded by the original observations. Enumerate all pairs.
    informative = {
        j: lo for j, (lo, _) in weights_by_pair.items() if len({values[k][j] for k in left}) > 1
    }
    limit = (max(informative.values(), default=0) - 55000) // 500
    suggestion = leaf["extra"]
    if not leaf["steps"] or limit < 1:
        require(suggestion is None, "没有可沿用的记录或可用区分对")
        return
    expected = max((d for d in (100, 200, 300, 400, 600) if d <= limit), default=limit)
    require(suggestion and suggestion["diameter"] == expected < diameter, "补测直径不符")
    j = suggestion["index"]
    trial = 500 * expected + 55000
    require(
        j in informative
        and j not in allowed
        and informative[j] >= trial
        and model["matrix"]["tests"][j] == suggestion["pair"],
        "补测没有增加新信息",
    )
    require(all(weights_by_pair[t][0] >= trial for t in allowed), "已有测量位置不再适用")
    for outcome, bit in (("open", "0"), ("closed", "1")):
        subset = {k for k in left if values[k][j] == bit}
        require(subset and subset == set(suggestion[outcome]), "补测的通断分组有误")
        totals["supplement_outcomes"] += 1
        if len(subset) == 1:
            totals["supplement_unique_outcomes"] += 1
    totals["supplements"] += 1


def check_mode(model, pads, values, mode, info, totals):
    weights_by_pair = weights(pads, mode, info["weights"])
    base, pair_count = groups(values, weights_by_pair)
    breaks = {}
    for i, column in enumerate(("curve", "possible")):
        threshold = {key: weight[i] for key, weight in weights_by_pair.items()}
        curve = []
        previous = 1
        for r in sorted(set(threshold.values()), reverse=True):
            feasible = [j for j, v in threshold.items() if v >= r]
            c, sep = groups(values, feasible)
            if c != previous:
                curve.append({"radius": r, "count": c, "separated": sep})
                previous = c
        require(curve == info[column], "半径变化时的可辨组及假设对不符")
        # Each initially distinguishable hypothesis pair has its own best
        # observation. The worst of these radii limits the whole partition.
        ranked = {}
        for a, b in combinations(values, 2):
            limit = max(
                (v for j, v in threshold.items() if values[a][j] != values[b][j]), default=None
            )
            if limit is not None:
                ranked[a, b] = limit
        require(len(ranked) == pair_count, "可区分的故障对数量不符")
        if ranked:
            breaks[column] = min(ranked.values())
            require(breaks[column] == curve[-1]["radius"], "独立枚举的最弱故障对临界半径不符")
        totals["ranked_pairs"] += len(ranked)
        totals["thresholds"] += len(set(threshold.values()))
    critical = info["critical"]
    witness = None
    if breaks:
        k, j = critical["open"], critical["closed"]
        possible = [i for i in weights_by_pair if values[k][i] != values[j][i]]
        n = critical["index"]
        require(
            values[k][n] == "0"
            and values[j][n] == "1"
            and len(possible) == critical["alternatives"],
            "关键反例有误",
        )
        require(
            critical["low"]
            == breaks["curve"]
            == weights_by_pair[n][0]
            == max(weights_by_pair[z][0] for z in possible)
            and critical["high"] == breaks["possible"],
            "临界余量复算不符",
        )
        witness = {**critical, "pair": model["matrix"]["tests"][n]}
        totals["witnesses"] += 1
    else:
        require(critical is None and base == 1, "没有可分假设时不能推荐临界点")
    presets = []
    for d, route in zip(DIAMETERS, info["routes"], strict=True):
        r = 500 * d + 55000
        allowed = [k for k, p in weights_by_pair.items() if p[0] >= r]
        upper = [k for k, p in weights_by_pair.items() if p[1] >= r]
        count, distinguished = groups(values, allowed)
        require(
            d == route["diameter"]
            and r == route["required"]
            and allowed == route["allowed"]
            and count == route["count"]
            and groups(values, upper)[0] == route["upper"]
            and distinguished == route["separated"],
            "演示参数的可辨性不符",
        )
        require(count == len(route["leaves"]), "路径没有覆盖所有可辨类别")
        covered = set()
        for leaf in route["leaves"]:
            left = set(values)
            for j, v in leaf["steps"]:
                require(j in allowed and v in (0, 1), "使用了不可测端点")
                left = {k for k in left if values[k][j] == str(v)}
            require(
                left and not covered.intersection(left) and left == set(leaf["remaining"]),
                "路径重叠或读数未对应",
            )
            require(groups({k: values[k] for k in left}, allowed)[0] == 1, "仍可继续区分")
            check_supplement(model, values, left, weights_by_pair, allowed, leaf, d, totals)
            totals["readings"] += len(leaf["steps"])
            totals["leaves"] += 1
            covered.update(left)
        require(covered == set(values), "漏掉某种假设")
        totals["trees"] += 1
        presets.append([len(allowed), count, distinguished])
    return {"groups": base, "pairs": pair_count, "critical_nm": witness, "presets": presets}


def examine(key, source, data, ref, totals):
    board = load(ROOT / "examples" / (BOARDS.get(key, "splitlab") + ".json"))
    art = read_export(ROOT / source["folder"], board)
    labels = _labels(board, data["pins"])
    rows = verify_faces(key, art, board, labels, data)
    totals["faces"] += len(rows)
    doc = {"faces": rows}
    if "stop" in ref:
        require(data.get("stop") and "models" not in data, "不应从有问题的输入推荐落点")
        totals["rejected"] += 1
        return {**doc, "stop": ref["stop"]}
    design, tips, _ = align(board, art, key == "Pulse")
    materials = geometries(art, design, tips, board)
    nets = {}
    for item in data["models"]:
        model = item["model"]
        _, values = check_model(model, labels, design, tips, materials)
        pads = [data["contacts"][i] for i in model["pins"]]
        require(model["matrix"]["terminals"] == [p["name"] for p in pads], "测点顺序有误")
        require(len(values) == ref["nets"][model["net"]]["hypotheses"], "不能删去不可测的故障")
        require(model["net"] not in nets, "重复网络")
        results = {
            mode: check_mode(model, pads, values, mode, item["modes"][mode], totals)
            for mode in MODES
        }
        nets[model["net"]] = {"hypotheses": len(values), "modes": results}
        totals["nets"] += 1
        totals["hypotheses"] += len(values)
    require(set(nets) == set(ref["nets"]), "未保留全部可测网络")
    return {**doc, "nets": nets}


def compare(records):
    ref = read_json(ROOT / "evidence/zipopen.json")["cases"]
    totals = Counter()
    require(set(records) == set(captures()), "缺少样本")
    results = {
        k: examine(k, v, records[k], ref[k.replace("140-", "148-")], totals)
        for k, v in captures().items()
    }
    for k, report in results.items():
        if k.startswith("140-"):
            require(report == results[k.replace("140-", "148-")], "客户端版本间结果不同")
    keep = {k: v for k, v in results.items() if not k.startswith("140-")}
    summary = dict(totals)
    summary["exports"] = len(records)
    summary["unique_nets"] = sum(len(d.get("nets", {})) for d in keep.values())
    summary["unique_hypotheses"] = sum(
        n["hypotheses"] for d in keep.values() for n in d.get("nets", {}).values()
    )
    return {
        "schema": "probesplit.contact/1",
        "scope": "nominal pad and mask clearance, no physical board measurements",
        "faces_columns": ["terminal", "board_side", "xy_mm", "low_nm", "high_nm"],
        "presets_columns": ["usable_tests", "observable_classes", "distinguished_hypothesis_pairs"],
        "diameter_um": list(DIAMETERS),
        "offset_um": 50,
        "reserve_um": 5,
        "summary": summary,
        "one_version_per_case": keep,
    }


def compute():
    reply = subprocess.run(
        ["node", "tools/check_contact.cjs"],
        input=json.dumps(encode(examples(all_clients=True))).encode(),
        stdout=subprocess.PIPE,
        check=True,
        cwd=ROOT,
        timeout=90,
    )
    return compare(json.loads(reply.stdout))


def replay():
    data = compute()
    require(data == read_json(PROOF), "接触余量与归档证据不符")
    return data


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--write", action="store_true")
    args = parser.parse_args()
    doc = compute() if args.write else replay()
    if args.write:
        save_json(PROOF, doc)
    print(json.dumps(doc["summary"]))


if __name__ == "__main__":
    main()
