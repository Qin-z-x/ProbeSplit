"""Verify ZIP-only open-circuit diagnosis against design, drilled polygons and Python."""

from __future__ import annotations

import argparse
import json
import subprocess
from collections import Counter
from itertools import combinations
from pathlib import Path

from probesplit.audit import audit
from probesplit.audit_input import align, read_export
from probesplit.board import load, read_json, require, save_json
from tools.fab_samples import BOARDS, ROOT, captures, encode, examples
from tools.fab_score import _labels, _membership
from tools.zipopen_geometry import GAP, SHIFTS, check_losses, check_model, copper, geometries
from tools.zipopen_policy import MODES, PLANS, check_tree, second_choices, summarize
from tools.zipopen_windows import check_windows

PROOF = ROOT / "evidence/zipopen.json"


def verify_reference(board, art, design, tips, entry):
    pins = entry["pins"]
    labels = _labels(board, pins)
    layers = {p["label"]: p["layer"] for p in board["pads"]}
    require(len({p["label"] for p in pins}) == len(pins), "飞针名重复")
    for i, p in enumerate(pins):
        name, layer = design[labels[i]], layers[labels[i]]
        require(p["declared_net"] == p["reference_net"] == name, "飞针网名不符")
        require((p["kind"] == "DIP") == (layer == 12) and layer in (12, p["face"]), "层面不符")
    counts = Counter(design.values())
    require(
        sorted(entry["unavailable"]) == sorted(k for k, n in counts.items() if n < 2),
        "单端网标注不符",
    )
    doc = {}
    material = geometries(art, design, tips, board)
    for t in entry["models"]:
        m = t["model"]
        key = m["net"]
        require(key not in doc and set(t["paths"]) == set(MODES), "重复网络或缺失板面")
        require([pins[i]["label"] for i in m["pins"]] == m["matrix"]["terminals"], "端点名称不符")
        names, values = check_model(m, labels, design, tips, material)
        sides = [layers[p] for p in names]
        doc[key] = {
            "pins": len(names),
            "hypotheses": len(values),
            "tracks": m["tracks"],
            "via": m["via"],
            "raw": m["raw"],
            "merged": m["merged"],
            "excluded": len(m["excluded"]),
            "shared_signatures": [
                [k for k, v in values.items() if v == sig]
                for sig, n in Counter(values.values()).items()
                if n > 1
            ],
            "access": {mode: check_tree(t, values, sides, mode) for mode in MODES},
        }
        for mode, actual in doc[key]["access"].items():
            require(
                t["studies"][mode]
                == {
                    "totals": actual["totals"],
                    "worst": actual["worst"],
                    "changes": actual["adaptive_vs_skip"],
                },
                "顺序比较表与逐题复算不一致",
            )
    require(set(doc) == {k for k, n in counts.items() if n >= 2}, "多端测试网有误")
    return {
        "nets": doc,
        "excluded_nets": entry["unavailable"],
        "windows": check_windows(art, entry),
    }


def verify_pair(base, trial, board, art, observed):
    counts = observed["counts"]
    if counts["short"]:
        require(trial == {"stop": True}, "未拦截跨网连通")
        return {"stop_shorted_pairs": counts["short"]}
    require(trial["opens"] == counts["open"], "开路端点对数量不符")
    labels = _labels(board, base["pins"])
    linked = _membership(observed["artwork"])
    shapes = copper(art)
    records = {}
    models = {m["model"]["net"]: m for m in base["models"]}
    for data in trial["tests"]:
        net = data["net"]
        require(net not in records, "副本网络重复")
        t = models[net]
        m = t["model"]
        bits = [linked[labels[i]] for i in m["pins"]]
        read = "".join("1" if a == b else "0" for a, b in combinations(bits, 2))
        mx = m["matrix"]
        matches = [k for k in mx["hypotheses"] if mx["signature"][k] == read]
        a = data["audit"]
        require(
            read == a["measured"] and matches == a["matches"] == data["remaining"],
            "副本电气签名不符",
        )
        path = [q for q in t["paths"]["both"] if q["remaining"] == matches]
        require(len(path) == 1, "副本应落在唯一的既有端点等价类")
        sides = {p["label"]: p["face"] for p in base["pins"]}
        for row, (i, value) in zip(data["rows"], path[0]["steps"], strict=True):
            require(
                row["pair"] == mx["tests"][i] and [sides[k] for k in row["pair"]] == row["faces"],
                "副本测试位置与独立路径不符",
            )
            require(
                not row["flip"]
                and int(read[i]) == value
                and row["value"] == ("closed" if value else "open"),
                "副本读数与独立几何不符",
            )
        swap = second_choices(mx, data["rows"][0]) if net == "LINK" and counts["open"] else None
        require(swap == data["swap"], "替换第二笔的路径与独立复算不符")
        records[net] = {
            **({"second_probe": swap} if swap else {}),
            "readings": [[r["pair"], r["value"]] for r in data["rows"]],
            "matches": matches,
            "signature": read,
            "copper_loss": check_losses(m, shapes, a),
        }
    require(records.keys() == models.keys(), "漏测副本网络")
    return {"open_pairs": trial["opens"], "nets": records}


def compare(data):
    sources = captures()
    raw = data["captures"]
    require(set(raw) == set(sources), "缺失制版包")
    require(
        set(data["pairTrials"])
        == {k for k in sources if k not in BOARDS and not k.endswith("K01")},
        "副本数量不符",
    )
    results, trials = {}, {}
    for key, src in sources.items():
        b = load(ROOT / "examples" / (BOARDS.get(key, "splitlab") + ".json"))
        art = read_export(ROOT / src["folder"], b)
        observed = audit(
            b, art, fine_um=20 if key == "Practice" else 10, isolate_unnamed=key == "Pulse"
        )
        cnt = observed["counts"]
        if cnt["open"] or cnt["short"]:
            require(raw[key] == {"stop": True}, "存在故障的原版不应直接建立模型")
            results[key] = {"stop": {"open": cnt["open"], "short": cnt["short"]}}
        else:
            design, tips, _ = align(b, art, key == "Pulse")
            results[key] = verify_reference(b, art, design, tips, raw[key])
        if key in data["pairTrials"]:
            trials[key] = verify_pair(
                raw[key[:4] + "K01"], data["pairTrials"][key], b, art, observed
            )
    for reports in (results, trials):
        for k in reports:
            if k.startswith("140-"):
                require(reports[k] == reports[k.replace("140-", "148-")], "两版输出复算不同")
    unique = {k: v for k, v in results.items() if not k.startswith("140-")}

    def nets(entries):
        return [m for v in entries for m in v.get("nets", {}).values()]

    total = summarize(nets(results.values()))
    group = summarize(nets(unique.values()))
    return {
        "schema": "probesplit.zip-open-study/1",
        "scope": "file geometries, not measurements",
        "gap_mm": GAP,
        "copper_shifts_mm": list(SHIFTS),
        "columns": list(PLANS),
        "adaptive_vs_skip": ["fewer", "equal", "more"],
        "all_versions": total,
        "one_version_per_case": group,
        "cases": unique,
        "paired": {k: v for k, v in trials.items() if not k.startswith("140-")},
        "summary": {
            "captures": len(raw),
            "accepted": sum("nets" in v for v in results.values()),
            "models": total["nets"],
            "hypotheses": total["hypotheses"],
            "polygon_partitions": len(SHIFTS) * total["hypotheses"],
            "policy_trees": len(MODES) * total["nets"],
            "merged_checked": sum(
                v["windows"]["merged"] for v in results.values() if "windows" in v
            ),
            "windows_checked": total["tracks"],
            "excluded_checked": total["excluded_strokes"],
            "comparison_trials": len(trials),
            "comparison_rejected": sum("stop_shorted_pairs" in v for v in trials.values()),
            "comparison_nets": len(nets(trials.values())),
            "both_sides_no_version_duplicates": group["by_mode"]["both"],
            "controls": data["controls"],
        },
    }


def compute():
    response = subprocess.run(
        ["node", "tools/check_zipopen.cjs"],
        input=json.dumps(encode(examples(all_clients=True, deflate=True))).encode(),
        cwd=ROOT,
        stdout=subprocess.PIPE,
        timeout=90,
        check=True,
    )
    return compare(json.loads(response.stdout))


def replay():
    data = compute()
    require(data == read_json(PROOF), "制版包开路诊断与证据不一致")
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
