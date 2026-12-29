"""Independent cost oracle for saved examples.

Unlike the live solver, build a dense matrix for every ordered pair of
physical probe placements, including the empty starting placement.  Solve
over partitions of the *distinct observed rows*, with integer weights for
the actual multiplicities.  No imports from the production optimizer.
"""

from __future__ import annotations

from collections import Counter
from functools import cache
from itertools import combinations, product

import numpy as np


def check_costs(matrix, contacts, result):
    labels = matrix["terminals"]
    held = tuple(result["hold"]) if result["hold"] else None
    surfaces = {"both": {1, 2}, "same": {1, 2}, "top": {1}, "bottom": {2}}[result["mode"]]
    usable = {
        label: tuple(
            int(side)
            for side, tip in contacts[label].items()
            if int(side) in surfaces
            and label not in result["blocked"]
            and tip["radius"] * 2 >= result["min_diameter"]
        )
        for label in labels
    }
    placements, cols = [], []
    for ix, (a, b) in enumerate(combinations(labels, 2)):
        assert tuple(matrix["tests"][ix]) == (a, b)
        for x, y in product(usable[a], usable[b]):
            key = frozenset(((a, x), (b, y)))
            if held and held not in key or (result["mode"] == "same" and x != y):
                continue
            placements.append(key)
            cols.append(ix)
    assert (
        len(placements) == result["available_poses"] and len(set(cols)) == result["available_pairs"]
    )
    indices = sorted(set(cols))
    responses = {k: tuple(row[i] for i in indices) for k, row in matrix["signature"].items()}
    weights = Counter(responses.values())
    assert len(weights) == result["after"]["classes"]
    assert {frozenset(g) for g in result["groups"]} == {
        frozenset(k for k in responses if responses[k] == row) for row in weights
    }
    assert result["exact"] and len(placements) <= 400 and len(weights) <= 32
    n, q = len(weights), len(placements)
    patterns = tuple(weights)
    # One index for each physically distinct measurement, even when its
    # electrical signature is shared with other placements.
    moves = np.array(
        [[len(new - prev) for prev in [*placements, frozenset()]] for new in placements],
        dtype=np.int64,
    )
    faces = np.array([int(len({f for _, f in item}) == 2) for item in placements], dtype=np.int64)
    closed = {}
    for j, index in enumerate(indices):
        yes = sum(1 << k for k, r in enumerate(patterns) if r[j] == "1")
        closed.setdefault(yes, []).extend(i for i, column in enumerate(cols) if column == index)
    rows = [(yes, np.array(js, dtype=int)) for yes, js in closed.items()]
    # Encode lexicographic costs. Each digit is at most two new contacts
    # per level for every possible truth, and depth cannot exceed n-1.
    base = 2 * len(responses) * n + 1
    assert base**3 < 2**62
    step = np.array([base * base, base], dtype=np.int64)
    landing = step[::-1]
    terminal = np.zeros((q + 1, 2), dtype=np.int64)

    @cache
    def cost(live, depth):
        count = live.bit_count()
        if count < 2:
            return terminal
        if count > 2**depth:
            return None
        count_all = sum(weight for k, weight in enumerate(weights.values()) if live & (1 << k))
        valid, partial = [], []
        for col, choices in rows:
            a, b = live & col, live & ~col
            if not a or not b or max(a.bit_count(), b.bit_count()) > 2 ** (depth - 1):
                continue
            x = cost(a, depth - 1)
            if x is None:
                continue
            y = cost(b, depth - 1)
            if y is None:
                continue
            valid.append(choices)
            partial.append(x[choices] + y[choices])
        if not valid:
            return None
        candidates = np.concatenate(valid)
        child = np.concatenate(partial) + count_all * (faces[candidates, None] + step)
        # Rows index candidate placements, columns index previous placements.
        # The terminal array and this minimum never store a selected tree.
        total = np.empty((q + 1, 2), dtype=np.int64)
        transitions = moves[candidates] * count_all
        for policy in range(2):
            total[:, policy] = (child[:, policy, None] + transitions * landing[policy]).min(axis=0)
        return total

    try:
        full = (1 << n) - 1
        for horizon in range(n):
            numerical = cost(full, horizon)
            if numerical is not None:
                break
        else:
            raise AssertionError("a finite set of distinct rows must have a differentiating tree")
        for i, name in enumerate(("readings", "landings")):
            plan = result["plans"][name]
            other = "landings" if i == 0 else "readings"
            x, y, z = (plan["totals"][k] for k in (name, other, "mixed"))
            assert plan["worst"] == horizon
            assert int(numerical[-1, i]) == (x * base + y) * base + z, (name, result["mode"])
        return cost.cache_info().currsize
    finally:
        cost.cache_clear()
