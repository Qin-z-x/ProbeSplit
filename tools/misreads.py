"""Flip each adaptive reading once. All inputs are software simulations."""

from __future__ import annotations

import argparse
import json
from collections import Counter
from pathlib import Path

from probesplit.board import require, save_json
from probesplit.copper import Copper
from probesplit.decision import Reading
from probesplit.session import study_for
from tools.demo import build


def cases(bundle):
    for case in bundle.cases:
        spec = {
            "schema": "probesplit.sites/1",
            "net": case["net"],
            "sites": case["sites"],
            "order": case["matrix"]["terminals"],
        }
        study = study_for(Copper(bundle.boards[case["board"]], case["net"]), spec)
        require(study.summary()["signature"] == case["matrix"]["signature"], "样板指纹不匹配")
        yield case, study


def answer(matrix, key, pair):
    # The reference sees the prescribed input table, never the policy's prediction.
    col = matrix["tests"].index(pair)
    return "closed" if matrix["signature"][key][col] == "1" else "open"


def follow(study, matrix, key, flip=None):
    rows = []
    result = study.analyze()
    while result["next"]:
        pair = result["next"]["pair"]
        value = answer(matrix, key, pair)
        if len(rows) == flip:
            value = "closed" if value == "open" else "open"
        rows.append(Reading(pair, value, "simulation"))
        require(len(rows) <= len(study.keys), "普通推荐未收敛")
        result = study.analyze(rows)
    return result, rows


def run(bundle):
    total = Counter()
    models = []
    for case, study in cases(bundle):
        matrix = case["matrix"]
        counts = Counter()
        for key in study.keys:
            clean, path = follow(study, matrix, key)
            require(key in clean["remaining"], "未注错的基线已排除真值")
            counts["faults_including_OK"] += 1
            counts["zero_step"] += int(not path)
            # After the flip, recompute the next action every time. Do not use
            # the original clean path as a script for later actions.
            for flip in range(len(path)):
                status, rows = follow(study, matrix, key, flip)
                require(len(rows) > flip and rows[flip].value != path[flip].value, "注错未执行")
                require(key not in status["remaining"], "注错分支应排除严格模式下的真值")
                counts["injections"] += 1
                counts["strict_" + status["state"]] += 1
        total.update(counts)
        models.append({"name": case["title"], "model": case["model"], **counts})
    return {
        "schema": "probesplit.misreads/1",
        "physical_test": False,
        "models": models,
        "total": dict(total),
    }


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--out", type=Path)
    args = p.parse_args()
    summary = run(build())
    if args.out:
        save_json(args.out, summary)
    print(json.dumps(summary["total"], indent=2))


if __name__ == "__main__":
    main()
