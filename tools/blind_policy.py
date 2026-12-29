"""Exact decisions for small binary-reading tables. No geometric or fault model."""

from __future__ import annotations

from functools import cache
from itertools import combinations

from probesplit.board import require

MODES = ("both", "same", "top", "bottom")


def cross(pair):
    return sum(k in "CD" for k in pair) == 1


def allowed(pair, mode):
    bottom = sum(k in "CD" for k in pair)
    return {"both": True, "same": bottom != 1, "top": bottom == 0, "bottom": bottom == 2}[mode]


def partition(bits, tests):
    bins = {}
    for key, row in bits.items():
        bins.setdefault(tuple(row[p] for p in tests), []).append(key)
    return list(bins.values())


def fixed(bits, tests, groups):
    """Minimum sets of distinct tests covering each distinguishable pair 1, 2 or 3 times.

    After each added column, seen[j] holds those pairs separated at least j+1
    times. Enumerating columns by cardinality proves the minimum. Ties prefer
    fewer opposite-face measurements, fewer different pads, then label order.
    """
    comparisons = list(combinations([g[0] for g in groups], 2))
    if not comparisons:
        return [[], [], []]
    masks = {
        p: sum(1 << i for i, (a, b) in enumerate(comparisons) if bits[a][p] != bits[b][p])
        for p in tests
    }
    columns = [p for p in tests if masks[p]]
    all_pairs = (1 << len(comparisons)) - 1
    max_d = min(3, min(sum(bits[a][p] != bits[b][p] for p in columns) for a, b in comparisons))
    require(max_d >= 1, "不同组间没有区分读数")
    best = [None, None, None]
    for n in range((len(groups) - 1).bit_length(), len(columns) + 1):
        for batch in combinations(columns, n):
            one = two = three = 0
            for pair in batch:
                hit = masks[pair]
                three |= two & hit
                two |= one & hit
                one |= hit
            for i, covered in enumerate((one, two, three)):
                if covered != all_pairs or (best[i] is not None and best[i][0] < n):
                    continue
                choice = n, sum(map(cross, batch)), len(set("".join(batch))), batch
                if best[i] is None or choice < best[i]:
                    best[i] = choice
        if best[max_d - 1] is not None:
            break
    require(all(best[:max_d]), "最短固定测量枚举失败")
    return [list(row[-1]) if row is not None else None for row in best]


def decision(bits, tests):
    """Minimize maximum depth, then total depth, then total two-face reads.

    Give each physical condition one vote even if several belong to one
    indivisible group. Keep a depth budget in the DP: a subtree below a shallow
    branch may trade slack for a lower total. A strict split precludes repeats.
    """

    @cache
    def cuts(keys):
        return tuple(
            (p, tuple(k for k in keys if not bits[k][p]), tuple(k for k in keys if bits[k][p]))
            for p in tests
            if len({bits[k][p] for k in keys}) == 2
        )

    @cache
    def height(keys):
        return min(
            (1 + max(height(a), height(b)) for _, a, b in cuts(keys)),
            default=0,
        )

    @cache
    def optimize(keys, budget):
        if not cuts(keys):
            return 0, 0, ""
        choices = []
        for pair, left, right in cuts(keys):
            if max(height(left), height(right)) >= budget:
                continue
            n0, x0, _ = optimize(left, budget - 1)
            n1, x1, _ = optimize(right, budget - 1)
            choices.append((len(keys) + n0 + n1, len(keys) * int(cross(pair)) + x0 + x1, pair))
        return min(choices)

    def build(keys, budget):
        total, opposite, pair = optimize(keys, budget)
        node = {"left": list(keys), "worst": height(keys), "sum": total, "across": opposite}
        if pair:
            node["pair"] = pair
            for b in (0, 1):
                selected = tuple(k for k in keys if bits[k][pair] == b)
                node[str(b)] = build(selected, budget - 1)
            node["worst"] = 1 + max(node["0"]["worst"], node["1"]["worst"])
        return node

    all_keys = tuple(bits)
    return build(all_keys, height(all_keys))


def compare(bits, mode):
    tests = sorted(p for p in next(iter(bits.values())) if allowed(p, mode))
    groups = partition(bits, tests)
    regular, detect, correct = fixed(bits, tests, groups)
    tree = decision(bits, tests)
    return {
        "groups": groups,
        "available": len(tests),
        "fixed": regular,
        "detect_one": detect,
        "correct_one": correct,
        "tree": tree,
    }


def score(controls):
    """Join only the observed LINK bits, never the trial's intended signatures."""
    result = {}
    for layout, items in controls["layouts"].items():
        all_bits = {key: item["read"] for key, item in items.items()}
        main = {key: bits for key, bits in all_bits.items() if key != "S"}
        if "S" in all_bits:
            stuck = {p: int("G" not in p and b) for p, b in main["OK"].items()}
            require(stuck == all_bits["S"], "支线开路与持续接触失败反例不成立")
        projections = {"common": {mode: compare(main, mode) for mode in MODES}}
        if "S" in all_bits:
            projections["spur"] = {mode: compare(all_bits, mode) for mode in MODES}
        result[layout] = projections
    return result
