"""Independently verify small-set optimality, every path and every one-bit fault."""

from __future__ import annotations

from collections import Counter
from functools import cache
from itertools import combinations, product

from probesplit.board import require


def permitted(all_pairs, mode):
    masks = {"both": {0, 1, 2}, "same": {0, 2}, "top": {0}, "bottom": {2}}
    return tuple(sorted(p for p in all_pairs if len(set(p) & {"C", "D"}) in masks[mode]))


def opposite(p):
    return bool(set("ABEFG").intersection(p) and set("CD").intersection(p))


def independent_cover(rows, pairs, groups, counts):
    """Instead of covering pairs with columns, mask entire measured words."""
    words = {k: sum(row[p] << i for i, p in enumerate(pairs)) for k, row in rows.items()}
    by_word = [[k for k in words if words[k] == value] for value in dict.fromkeys(words.values())]
    require(groups == by_word, "等价类未按所有可用的焊盘对取得")
    if len(groups) == 1:
        return [[], [], []]
    deltas = {a ^ b for a, b in combinations(set(words.values()), 2)}
    limit = min(3, min(d.bit_count() for d in deltas))
    want = 1
    answer = [None] * 3
    for n in range(1, len(pairs) + 1):
        options = []
        for ix in combinations(range(len(pairs)), n):
            counts["fixed_subsets"] += 1
            m = sum(1 << i for i in ix)
            if all((m & d).bit_count() >= want for d in deltas):
                chosen = tuple(pairs[i] for i in ix)
                options.append((sum(map(opposite, chosen)), len(set("".join(chosen))), chosen))
        if options:
            answer[want - 1] = list(min(options)[-1])
            # Deleting any single selected column lowers distance by at most one,
            # so the next strict distance needs at least n+1 different tests.
            want += 1
            if want > limit:
                break
    return answer


def plans(rows, pairs):
    """All attainable (height, sum of lengths, sum of opposite-face reads) triples."""

    @cache
    def costs(keys):
        scores = set()
        for pair in pairs:
            left = tuple(k for k in keys if rows[k][pair] == 0)
            right = tuple(k for k in keys if rows[k][pair] == 1)
            if not left or not right:
                continue
            for (h1, n1, c1), (h2, n2, c2) in product(costs(left), costs(right)):
                scores.add(
                    (
                        1 + max(h1, h2),
                        n1 + n2 + len(keys),
                        c1 + c2 + len(keys) * int(opposite(pair)),
                    )
                )
        return scores or {(0, 0, 0)}

    return min(costs(tuple(rows)))


def replay(rows, pairs, groups, tree, counts):
    lengths = []
    crossings = 0
    for key, truth in rows.items():
        state = list(rows)
        group = next(block for block in groups if key in block)
        used = set()
        node = tree
        while "pair" in node:
            pair = node["pair"]
            require(
                pair in pairs
                and pair not in used
                and node["left"] == state
                and {rows[k][pair] for k in state} == {0, 1},
                "建议含不可达、重复或无区分度的焊盘对",
            )
            used.add(pair)
            crossings += int(opposite(pair))
            state = [k for k in state if rows[k][pair] == truth[pair]]
            node = node[str(truth[pair])]
        require(group == state == node["left"], "自适应读数没有保留正确的整组")
        lengths.append(len(used))
        counts["tree_paths"] += 1
        counts["guided_reads"] += len(used)
    cost = max(lengths), sum(lengths), crossings
    require(
        (tree["worst"], tree["sum"], tree["across"]) == cost == plans(rows, pairs),
        "自适应策略没有达到可行树中的最优代价",
    )


def flip_each(rows, groups, chosen, correct, counts):
    if not chosen:
        return
    codes = {key: sum(raw[p] << i for i, p in enumerate(chosen)) for key, raw in rows.items()}
    for block in groups:
        for key in block:
            for ix in range(len(chosen)):
                seen = codes[key] ^ (1 << ix)
                if correct:
                    require(
                        [k for k, v in codes.items() if (seen ^ v).bit_count() <= 1] == block,
                        "纠错测量未恢复完整的原组",
                    )
                    counts["corrected_flips"] += 1
                else:
                    require(seen not in codes.values(), "一次记反未被检出")
                    counts["detected_flips"] += 1


def check_designs(controls, strategies):
    counts = Counter()
    for layout, table in controls["layouts"].items():
        blocks = strategies[layout]
        require(
            set(blocks) == ({"common", "spur"} if "G" in layout else {"common"}),
            "支线故障分母有误",
        )
        for block, scopes in blocks.items():
            require(set(scopes) == {"both", "same", "top", "bottom"}, "可接触面条件不全")
            rows = {k: r["read"] for k, r in table.items() if block == "spur" or k != "S"}
            require(len(rows) == 5 + (block == "spur"), "状态数不符")
            for mode, solution in scopes.items():
                counts["tables"] += 1
                pairs = permitted(rows["OK"], mode)
                groups = solution["groups"]
                expected = independent_cover(rows, pairs, groups, counts)
                require(
                    len(pairs) == solution["available"]
                    and [solution[k] for k in ("fixed", "detect_one", "correct_one")] == expected,
                    "固定测量未达到独立枚举结果",
                )
                replay(rows, pairs, groups, solution["tree"], counts)
                flip_each(rows, groups, expected[1], False, counts)
                flip_each(rows, groups, expected[2], True, counts)
            require(
                len(scopes["both"]["groups"]) == 2 + len(layout) + (block == "spur")
                and scopes["same"]["groups"] == scopes["top"]["groups"]
                and scopes["bottom"]["groups"] == [list(rows)],
                "全量或受限面的分组与预期不符",
            )
        if "G" in layout:
            counts["stuck_examples"] += 1
            for pair, bit in table["S"]["read"].items():
                require(bit == int("G" not in pair), "持续接触丢失的回放与断支线不符")
                counts["stuck_comparisons"] += 1
    return dict(counts)
