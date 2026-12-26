"""Truth-seeded trials. The measurement policy never sees the simulated truth."""

from __future__ import annotations

from itertools import combinations
from statistics import mean

from .board import require
from .decision import Reading, Study, recommend, split_groups
from .reference import by_copper, by_deletion


def best_fixed(study: Study):
    """Exhaustive minimum non-adaptive subset (small number of unique columns)."""
    cols = {}
    for pair, m in study.columns.items():
        if m:
            cols.setdefault(m, pair)
    if len(cols) > 15:
        return None
    for n in range(len(cols) + 1):
        for subset in combinations(cols, n):
            if len(split_groups(study.all, subset)) == len(study.groups):
                return [cols[m] for m in subset]
    raise AssertionError("The full column set should suffice")


def assess(study: Study, board: dict | None = None):
    independent = by_deletion(study.topo, study.labels)
    signature = study.summary()["signature"]
    require(independent == signature, "删边重算与求解器不一致")
    if board is not None:
        physical = by_copper(board, study.topo.net, study.labels, study.topo.sites)
        require(physical == signature, "逐个缩线或过孔解耦后的铜几何与求解器不一致")
    results = []
    observed = 0
    retained = 0
    false_unique = 0
    policies = ("fixed", "fixed_effective", "adaptive")
    # Every policy stops as soon as only one observable class remains.
    fixed = sorted(study.columns)
    index = {p: i for i, p in enumerate(study.columns)}
    cache = {}
    for truth, values in independent.items():
        target = {k for k, v in independent.items() if values == v}
        trial = {"fault": truth, "class": sorted(target)}
        for policy in policies:
            steps = []
            bits = study.all
            seq = iter(fixed)
            while set(study.names(bits)) != target:
                if policy == "adaptive":
                    if bits not in cache:
                        cache[bits] = recommend(bits, study.columns)
                    choice = cache[bits]
                    require(choice is not None, "动态策略过早终止")
                    pair = choice.pair
                else:
                    pair = next(seq)
                    if policy == "fixed_effective" and (bits & study.columns[pair]) in (0, bits):
                        continue
                closed = values[index[pair]] == "1"
                col = study.columns[pair]
                bits &= ~col if closed else col
                steps.append(Reading(pair, "closed" if closed else "open"))
                observed += 1
                retained += int(truth in study.names(bits))
                false_unique += int(bits.bit_count() == 1 and truth not in study.names(bits))
                require(truth in study.names(bits), "真实故障被排除")
                require(len(steps) <= len(fixed), "策略没有收敛")
            final = study.analyze(steps)
            require(set(final["remaining"]) == target, "回放与真值不相符")
            trial[policy] = len(steps)
            if policy == "adaptive":
                trial["measurements"] = final["history"]
        results.append(trial)
    return {
        "net": study.topo.net,
        "method": "simulation",
        "deletion_match": True,
        "copper_match": True if board is not None else None,
        "metrics": study.summary()["metrics"],
        "trials": len(results),
        "observations": observed,
        "truth_retained": retained,
        "false_unique": false_unique,
        "minimum_fixed_subset": best_fixed(study),
        "steps": {
            k: {"mean": round(mean(r[k] for r in results), 4), "worst": max(r[k] for r in results)}
            for k in policies
        },
        "runs": results,
    }
