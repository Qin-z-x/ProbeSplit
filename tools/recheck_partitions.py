"""Challenge the strict solver with all pairs of missing *model edges*.

This simulation doesn't attempt to localize two breaks. It checks whether the
observed terminal partition can rule out the entire single-open model.
"""

from __future__ import annotations

import argparse
import json
from collections import Counter, defaultdict
from itertools import combinations
from pathlib import Path

from probesplit.board import require, save_json
from probesplit.decision import Reading
from probesplit.reference import reachable
from tools.demo import build
from tools.misreads import cases


def drive(study, read):
    """A black-box fixture supplies one binary reading per requested pair."""
    rows = []
    seen = set()

    def measure(pair):
        require(pair not in seen, "核对不应重复测量")
        seen.add(pair)
        value = read(pair)
        require(value in ("closed", "open"), "测量应仅返回通或断")
        rows.append(Reading(pair, value, "simulation"))
        return study.analyze(rows)

    result = study.analyze()
    while result["next"]:
        result = measure(result["next"]["pair"])
    require(result["witness"] is not None, "无禁测的二值读数在分类前意外停止")
    first = {
        "state": result["state"],
        "candidates": result["remaining"],
        "steps": len(rows),
        "known": result["witness"]["known"],
        "needed": result["witness"]["needed"],
    }
    while proof := result["witness"]:
        if not proof["checks"]:
            require(proof["known"] == proof["total"] and not proof["needed"], "核对未收敛")
            break
        result = measure(proof["checks"][0]["pair"])
    extra = len(rows) - first["steps"]
    require(
        (result["state"] == "conflict" and 0 < extra <= first["needed"])
        or (result["state"] == first["state"] and extra == first["needed"]),
        "核对长度与预告不符",
    )
    return {
        "before": first,
        "extra": extra,
        "state": result["state"],
        "candidates": result["remaining"],
        "conflict": result["conflict"],
        "path": [[*r.pair, r.value] for r in rows],
    }


def remove_two(study, omitted):
    topo = study.topo
    adj = defaultdict(list)
    for k, (a, b) in enumerate(topo.edges):
        if k not in omitted:
            adj[a].append(b)
            adj[b].append(a)
    ends = topo.terminals
    paths = {p: reachable(adj, ends[p]) for p in study.labels}
    return "".join("1" if ends[b] in paths[a] else "0" for a, b in study.columns)


def assess(study):
    predictions = study.summary()["signature"]
    results = {}

    def run_one(vector):
        if vector not in results:
            values = dict(zip(study.columns, vector, strict=True))
            result = drive(study, lambda p: "closed" if values[p] == "1" else "open")
            compatible = [k for k, s in predictions.items() if s == vector]
            require(
                result["candidates"] == compatible
                and (result["state"] == "conflict") == (not compatible),
                "端点核对与完整通断表对照不一致",
            )
            results[vector] = result
        return results[vector]

    totals = Counter()
    aliases = []
    for key, s in predictions.items():
        r = run_one(s)
        require(key in r["candidates"], "正常路径核对丢失候选")
        totals["nominal"] += 1
        totals["classify"] += r["before"]["steps"]
        totals["confirm"] += r["extra"]
        totals["all_pairs"] += len(s)
    for omitted in combinations(range(len(study.topo.edges)), 2):
        vector = remove_two(study, omitted)
        r = run_one(vector)
        totals["double"] += 1
        totals["extra_on_double"] += r["extra"]
        if r["state"] == "conflict":
            totals["incompatible"] += 1
            totals["exposed_from_" + r["before"]["state"]] += 1
        else:
            totals["indistinguishable_from_model"] += 1
            totals["matches_one_entry"] += int(r["state"] == "unique")
            aliases.append(
                {
                    "breaks": [study.topo.sites[i].key for i in omitted],
                    "same_table_as": r["candidates"],
                    "vector": vector,
                }
            )
    totals["distinct_tables"] = len(results)
    return totals, aliases


def run(bundle):
    total = Counter()
    models = []
    for case, study in cases(bundle):
        stats, aliases = assess(study)
        total.update(stats)
        models.append({"case": case["title"], "model": case["model"], **stats, "aliases": aliases})
    return {
        "schema": "probesplit.partitions/1",
        "physical_test": False,
        "double_fault_model": "two deleted graph edges",
        "summary": dict(total),
        "models": models,
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out", type=Path)
    args = parser.parse_args()
    report = run(build())
    if args.out:
        save_json(args.out, report)
    print(json.dumps(report["summary"], ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
