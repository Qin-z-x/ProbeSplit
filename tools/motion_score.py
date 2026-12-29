"""Verify every strategy on every published model and access restriction."""

from __future__ import annotations

import argparse
import json
import subprocess
from pathlib import Path

from probesplit.board import fingerprint, read_json, require, save_json
from probesplit.motion import ACCESS, STRATEGIES, Access, Problem
from probesplit.motion_run import walk
from tools.demo import ROOT, build
from tools.motion_reference import check_costs

PROOF = ROOT / "evidence/motion.json"
PAGE = ROOT / "docs/move.html"


def profile_for(case, mode):
    """An adaptive tree, plus an honest fixed-tip comparison.

    Fix the first contact of the first permitted pose in saved terminal
    order. This choice is made before any candidate costs are examined.
    """
    matrix, contacts = case["matrix"], case["contacts"]
    problem = Problem(matrix, contacts, Access(mode))
    free = problem.plan()
    fixed = None
    if problem.actions:
        start = next(iter(problem.actions.values()))[0][0]
        fixed = Problem(matrix, contacts, Access(mode, hold=start)).plan()
    return free, fixed


def verify_one(case, profile):
    m = case["matrix"]
    require(profile["exact"], "样板意外触及搜索上限")
    classes = {truth: group for group in profile["groups"] for truth in group}
    states = check_costs(m, case["contacts"], profile)
    for strategy in STRATEGIES:
        plan = profile["plans"][strategy]
        for name in m["hypotheses"]:
            trial = walk(m, plan["tree"], truth=name)
            require(
                trial["remaining"] == classes[name] and trial["next"] is None,
                "工位路径未落入正确分组",
            )
            require(
                plan["costs"][name] == [len(trial["steps"]), trial["landings"], trial["mixed"]],
                "工位路径成本不同",
            )
    return states


def delta(p):
    old = p["plans"]["original"]["costs"]
    new = p["plans"]["landings"]["costs"]
    return {
        "fewer_landings": sum(new[t][1] < old[t][1] for t in old),
        "same_landings": sum(new[t][1] == old[t][1] for t in old),
        "more_landings": sum(new[t][1] > old[t][1] for t in old),
        "more_readings": sum(new[t][0] > old[t][0] for t in old),
    }


def summary(cases):
    result = {}
    for mode in ACCESS:
        group = [c["profiles"][mode] for c in cases]
        trials = [delta(p) for p in group]
        result[mode] = {
            "models": len(group),
            "paths_per_strategy": sum(len(c["matrix"]["hypotheses"]) for c in cases),
            "models_losing_distinctions": sum(p["lost"] > 0 for p in group),
            "models_without_split": sum(p["after"]["classes"] <= 1 for p in group),
            "totals": {
                k: {
                    key: sum(p["plans"][k]["totals"][key] for p in group)
                    for key in ("readings", "landings", "mixed")
                }
                for k in STRATEGIES
            },
            "landings_vs_original": {key: sum(row[key] for row in trials) for key in trials[0]},
        }
    return result


def evaluate(source_cases):
    rows = []
    cases = []
    states = paths = fixed_count = locked_paths = 0
    for case in source_cases:
        profiles = {}
        details = {}
        for mode in ACCESS:
            free, fixed = profile_for(case, mode)
            states += verify_one(case, free)
            n = len(case["matrix"]["hypotheses"])
            paths += len(STRATEGIES) * n
            info = {
                "after": free["after"]["classes"],
                "lost": free["lost"],
                "available": free["available_poses"],
                "scores": {
                    k: [p["worst"], *(p["totals"][j] for j in ("readings", "landings", "mixed"))]
                    for k, p in free["plans"].items()
                },
                "comparison": delta(free),
                "profile_sha256": fingerprint(free),
            }
            if fixed:
                fixed_count += 1
                states += verify_one(case, fixed)
                locked_paths += len(STRATEGIES) * n
                info["fixed"] = {
                    "hold": fixed["hold"],
                    "classes": fixed["after"]["classes"],
                    "profile_sha256": fingerprint(fixed),
                }
            details[mode] = info
            profiles[mode] = {**free, "fixed": fixed}
        item = {
            k: case[k]
            for k in (
                "board",
                "net",
                "model",
                "title",
                "matrix",
                "contacts",
                "sites",
                "truth",
                "tips_checked",
            )
        }
        item["profiles"] = profiles
        cases.append(item)
        rows.append(
            {
                "title": item["title"],
                "model": item["model"],
                "hypotheses": len(item["matrix"]["hypotheses"]),
                "before": profiles["both"]["before"]["classes"],
                "access": details,
            }
        )
    stats = {
        "models": len(cases),
        "access_profiles": len(cases) * len(ACCESS),
        "fixed_profiles": fixed_count,
        "guided_paths": paths,
        "fixed_paths": locked_paths,
        "dense_cost_states": states,
        "by_mode": summary(cases),
    }
    result = {
        "schema": "probesplit.motion_check/1",
        "physical_test": False,
        "score_order": ["worst_readings", "total_readings", "total_landings", "total_mixed"],
        "summary": stats,
        "models": rows,
    }
    return result, cases


def replay(bundle):
    score, cases = evaluate(bundle.cases)
    require(score == read_json(PROOF), "工位测量策略与已存证据不同")
    return score, cases


def verify(bundle, with_node):
    from probesplit.motion_page import render

    report, cases = replay(bundle)
    stats = report["summary"]
    expected = render(bundle.boards, cases, stats)
    require(expected == PAGE.read_text("utf8"), "工位页与原始工程重建结果不同")
    if not with_node:
        return stats, None
    run = subprocess.run(
        ["node", "tools/check_motion.cjs", "--page"],
        cwd=ROOT,
        timeout=120,
        capture_output=True,
        check=False,
    )
    require(
        run.returncode == 0,
        "工位网页路径核对失败。可运行 node tools/check_motion.cjs --page 查看明细",
    )
    web = json.loads(run.stdout)
    require(
        web["profiles"] == stats["access_profiles"] + stats["fixed_profiles"]
        and web["guided"]
        == stats["guided_paths"] + stats["fixed_paths"]
        == len(STRATEGIES) * web["custom"],
        "工位页路径数不符",
    )
    return stats, web


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out", type=Path, help="write a fresh proof instead of comparing it")
    parser.add_argument("--html", type=Path, help="write a new public example page")
    args = parser.parse_args()
    original = build()
    if args.out:
        proof, items = evaluate(original.cases)
        save_json(args.out, proof)
    else:
        proof, items = replay(original)
    if args.html:
        from probesplit.motion_page import render

        with args.html.open("x", encoding="utf8", newline="\n") as out:
            out.write(render(original.boards, items, proof["summary"]))
    print(proof["summary"])
