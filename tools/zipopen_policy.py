"""Recompute legal pad pairs, cost and terminal classes independent of the Web UI."""

from __future__ import annotations

from itertools import combinations

from probesplit.board import require
from probesplit.decision import recommend

MODES = ("both", "same", "top", "bottom")
PLANS = ("ordered", "skip_constant", "adaptive")


def allowed(layers, mode):
    """Build mask by PCB pad layer. Through-hole component pins may use either side."""
    require(mode in MODES, "未知板面限制")
    sides = [{1, 2} if s == 12 else {s} for s in layers]
    return [
        i
        for i, (p, q) in enumerate(combinations(sides, 2))
        if mode == "both" or (p & q and (mode == "same" or (1 if mode == "top" else 2) in p & q))
    ]


def baseline_cost(values, candidates, tests, target, group):
    """Stop each method as soon as its observations imply the reachable class."""
    ordered = active = 0
    remaining = list(candidates)
    for i in tests:
        if remaining == group:
            break
        ordered += 1
        reading = values[target][i]
        keep = [k for k in remaining if values[k][i] == reading]
        active += int(keep != remaining)
        remaining = keep
    require(remaining == group, "固序未到达相同的判别粒度")
    return ordered, active


def check_tree(data, signatures, layers, mode):
    """Compare every branch against the original Python measurement policy."""
    tests = list(map(tuple, data["model"]["matrix"]["tests"]))
    enabled = allowed(layers, mode)
    keys = list(signatures)
    columns = {
        tests[i]: sum(1 << j for j, k in enumerate(keys) if signatures[k][i] == "0")
        for i in enabled
    }
    partition = {}
    for k in keys:
        token = "".join(signatures[k][i] for i in enabled)
        partition.setdefault(token, []).append(k)
    leaves = data["paths"][mode]
    costs = {}
    decisions = {}
    require(len(partition) == len(leaves), "可辨组数和决策树叶数不符")
    for leaf in leaves:
        steps, final = leaf["steps"], leaf["remaining"]
        require(final in partition.values(), "停止位置无法由可用端点确定")
        left = keys
        for i, bit in steps:
            mask = sum(1 << j for j, k in enumerate(keys) if k in left)
            if mask not in decisions:
                choice = recommend(mask, columns)
                require(choice is not None, "多做了没有判别力的读数")
                decisions[mask] = tests.index(choice.pair)
            require(i == decisions[mask] and bit in (0, 1), "推荐与 Python 算法不符")
            branch = [k for k in left if signatures[k][i] == str(bit)]
            require(0 < len(branch) < len(left), "读数分支没有缩小范围")
            left = branch
        require(final == left, "读数和保留位置不一致")
        terminal = (
            "unique"
            if len(final) == 1
            else "indistinguishable"
            if len({signatures[k] for k in final}) == 1
            else "blocked"
        )
        require(terminal == leaf["status"], "停止原因有误")
        for k in final:
            require(k not in costs, "某个假设重复计入")
            costs[k] = (*baseline_cost(signatures, keys, enabled, k, final), len(steps))
    require(set(costs) == set(keys) and len(decisions) + 1 == len(leaves), "决策树没有覆盖全表")
    return {
        "pairs": len(enabled),
        "classes": len(partition),
        "totals": [sum(v) for v in zip(*costs.values(), strict=True)],
        "worst": [max(v) for v in zip(*costs.values(), strict=True)],
        "adaptive_vs_skip": [
            sum((a > b) - (a < b) == delta for _, b, a in costs.values()) for delta in (-1, 0, 1)
        ],
        "higher_cost": {k: list(costs[k]) for k in keys if costs[k][2] > costs[k][1]},
    }


def summarize(items):
    require(bool(items), "没有有效的模型")
    return {
        "nets": len(items),
        "hypotheses": sum(t["hypotheses"] for t in items),
        "tracks": sum(t["tracks"] for t in items),
        "vias": sum(t["via"] for t in items),
        "excluded_strokes": sum(t["excluded"] for t in items),
        "by_mode": {mode: aggregate([t["access"][mode] for t in items]) for mode in MODES},
    }


def second_choices(mx, first_reading):
    """Force one alternative on the first branch. Resume adaptive selection thereafter."""
    keys = mx["hypotheses"]
    sig = mx["signature"]
    tests = list(map(tuple, mx["tests"]))
    first = tests.index(tuple(first_reading["pair"]))
    bit = "1" if first_reading["value"] == "closed" else "0"
    remaining = [k for k in keys if sig[k][first] == bit]
    masks = {
        p: sum(1 << j for j, k in enumerate(keys) if sig[k][i] == "0") for i, p in enumerate(tests)
    }
    live = sum(1 << j for j, k in enumerate(keys) if k in remaining)
    normal = recommend(live, masks)
    require(normal is not None, "不需要第二笔")
    options = []
    for j, test in enumerate(tests):
        if j == first:
            continue
        rows = []
        for key in remaining:
            step = 2
            closed = sig[key][j] == "1"
            subset = live & (~masks[test] if closed else masks[test])
            while choice := recommend(subset, masks):
                subset = (
                    choice.closed if sig[key][tests.index(choice.pair)] == "1" else choice.opened
                )
                step += 1
            require(subset & 1 << keys.index(key), "改选后排除了真值")
            rows.append({"key": key, "steps": step, "second": "closed" if closed else "open"})
        options.append(
            {
                "index": j,
                "rows": rows,
                "total": sum(t["steps"] for t in rows),
                "worst": max(t["steps"] for t in rows),
            }
        )
    return {"first": first, "recommended": tests.index(normal.pair), "options": options}


def aggregate(items):
    return {
        "pairs": sum(r["pairs"] for r in items),
        "classes": sum(r["classes"] for r in items),
        "totals": [sum(r["totals"][i] for r in items) for i in range(len(PLANS))],
        "worst": [max(r["worst"][i] for r in items) for i in range(len(PLANS))],
        "adaptive_vs_skip": [sum(r["adaptive_vs_skip"][i] for r in items) for i in range(3)],
    }
