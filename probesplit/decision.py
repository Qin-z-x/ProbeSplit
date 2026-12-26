"""Single-edge faults, observation partitions and minimax measurement policy."""

from __future__ import annotations

from collections import Counter
from collections.abc import Iterable
from dataclasses import dataclass
from functools import cache
from itertools import combinations

from . import recheck, witness
from .board import require
from .copper import Topology

EXACT_CLASSES = 12
Pair = tuple[str, str]


def bridge_masks(n: int, edges: list[tuple[int, int]]) -> list[int]:
    """At each node, return the set of edge failures separating it from node 0.

    A bit denotes one fault (bit 0 is healthy). A DFS tree edge is a bridge iff
    its child's subtree has no edge back to the parent or an ancestor. Parent
    *edge* identity matters for parallel edges. Propagate masks in preorder.
    """
    require(n > 0, "空铜区")
    adj = [[] for _ in range(n)]
    for eid, (a, b) in enumerate(edges, 1):
        require(0 <= a < n and 0 <= b < n, "图端点越界")
        adj[a].append((b, eid))
        adj[b].append((a, eid))
    order = [0]
    tin = [-1] * n
    parent = [-1] * n
    incoming = [0] * n
    low = [0] * n
    tin[0] = 0
    stack = [(0, iter(adj[0]))]
    while stack:
        u, iterator = stack[-1]
        nxt = next(iterator, None)
        if nxt is None:
            stack.pop()
            if u:
                p = parent[u]
                low[p] = min(low[p], low[u])
            continue
        v, e = nxt
        if e == incoming[u]:
            continue
        if tin[v] != -1:
            low[u] = min(low[u], tin[v])
            continue
        parent[v], incoming[v] = u, e
        tin[v] = low[v] = len(order)
        order.append(v)
        stack.append((v, iter(adj[v])))
    require(len(order) == n, "基线已有断开或孤立铜，不能把该设计当成完整网络")
    mask = [0] * n
    for u in order[1:]:
        p = parent[u]
        mask[u] = mask[p]
        if low[u] > tin[p]:
            mask[u] |= 1 << incoming[u]
    return mask


def indices(bits: int):
    while bits:
        bit = bits & -bits
        yield bit.bit_length() - 1
        bits ^= bit


def split_groups(bits: int, columns: Iterable[int]) -> list[int]:
    """Equivalence classes of all remaining observations, as disjoint bitsets."""
    if not bits:
        return []
    groups = [bits]
    for col in columns:
        next_groups = []
        for group in groups:
            if yes := group & ~col:
                next_groups.append(yes)
            if no := group & col:
                next_groups.append(no)
        groups = next_groups
        if len(groups) == bits.bit_count():
            break
    return sorted(groups, key=lambda group: group & -group)


def choose2(n: int):
    return n * (n - 1) // 2


def separability(groups: list[int]) -> dict:
    total = choose2(sum(g.bit_count() for g in groups))
    ambiguous = sum(choose2(g.bit_count()) for g in groups)
    return {
        "classes": len(groups),
        "pairs": total,
        "distinguished": total - ambiguous,
        "ambiguous": ambiguous,
    }


@dataclass(frozen=True)
class Reading:
    pair: Pair
    value: str  # open, closed or skip
    source: str = "manual"
    inverted: bool = False  # Records simulation provenance only. Never a policy input.


@dataclass(frozen=True)
class Choice:
    pair: Pair
    closed: int
    opened: int
    policy: str
    worst: int | None


def recommend(bits: int, columns: dict[Pair, int]) -> Choice | None:
    """Exact worst depth up to EXACT_CLASSES, otherwise split classes greedily."""
    effective = {}
    for key, col in columns.items():
        left = bits & col
        if left and left != bits:
            effective.setdefault(min(left, bits ^ left), key)
    if not effective:
        return None
    groups = split_groups(bits, effective)
    if len(groups) > EXACT_CLASSES:

        def balance(mask):
            k = sum(bool(g & mask) for g in groups)
            return (abs(len(groups) - 2 * k), abs(bits.bit_count() - 2 * mask.bit_count()))

        selected = effective[min(effective, key=balance)]
        worst, policy = None, "balanced"
    else:

        @cache
        def solve(subset: int):
            best = None
            seen = set()
            for col, key in effective.items():
                one = col & subset
                other = subset ^ one
                if not one or not other or min(one, other) in seen:
                    continue
                seen.add(min(one, other))
                h1, c1, _ = solve(one)
                h2, c2, _ = solve(other)
                score = (1 + max(h1, h2), subset.bit_count() + c1 + c2)
                if best is None or score < best[:2]:
                    best = (*score, key)
            return best if best is not None else (0, 0, None)

        worst, _, selected = solve(bits)
        policy = "minimax"
    opened = bits & columns[selected]
    return Choice(selected, bits ^ opened, opened, policy, worst)


class Study:
    def __init__(self, topo: Topology, order: Iterable[str] | None = None):
        self.topo = topo
        self.masks = bridge_masks(topo.count, topo.edges)
        self.keys = ["OK", *(s.key for s in topo.sites)]
        self.all = (1 << len(self.keys)) - 1
        labels = [p for p in topo.terminals if p not in topo.blocked]
        self.labels = sorted(labels) if order is None else list(order)
        require(sorted(self.labels) == sorted(labels), "测点顺序必须恰好包含全部可测点")
        self.columns = {
            pair: self.mask(pair[0]) ^ self.mask(pair[1]) for pair in combinations(self.labels, 2)
        }
        self.groups = split_groups(self.all, self.columns.values())

    def mask(self, label: str) -> int:
        return self.masks[self.topo.terminals[label]]

    def names(self, bits: int) -> list[str]:
        return [self.keys[i] for i in indices(bits)]

    def normalize(self, pair: Pair) -> Pair:
        require(len(pair) == 2 and all(isinstance(p, str) for p in pair), "测量对格式错误")
        if pair in self.columns:
            return pair
        require(pair[::-1] in self.columns, f"需要同网的两个不同可测焊盘 {pair}")
        return pair[::-1]

    def simulate(self, fault: str, pair: Pair) -> str:
        require(fault in self.keys, f"未知故障 {fault}")
        col = self.columns[self.normalize(pair)]
        return "open" if (1 << self.keys.index(fault)) & col else "closed"

    def analyze(
        self,
        readings: Iterable[Reading] = (),
        blocked: Iterable[str] = (),
        *,
        allow_one_error: bool = False,
    ) -> dict:
        disabled = set(blocked)
        require(disabled <= set(self.labels), "禁测列表中有未知焊盘")
        rows = list(readings)
        constraints = []
        skipped = set()
        clean, spent = self.all, 0
        bits = self.all
        uses = Counter()
        history = []
        for i, row in enumerate(rows, 1):
            pair = self.normalize(row.pair)
            require(row.value in ("open", "closed", "skip"), "通断值必须为 open、closed 或 skip")
            if row.value == "skip":
                skipped.add(pair)
            else:
                col = self.columns[pair]
                allowed = col if row.value == "open" else self.all ^ col
                constraints.append((i, allowed))
                uses[pair] += 1
                clean, spent = recheck.advance(clean, spent, allowed)
                bits = clean | spent if allow_one_error else clean
            history.append({"pair": pair, "value": row.value, "remaining": bits.bit_count()})
        options = {
            p: col
            for p, col in self.columns.items()
            if not disabled.intersection(p) and p not in skipped
        }
        groups = split_groups(bits, self.columns.values())
        reachable = split_groups(bits, options.values())
        if allow_one_error:
            plan = recheck.choose(reachable, clean, options, uses)
            choice = None
            if plan:
                pair, worst = plan
                col = options[pair]
                choice = Choice(
                    pair,
                    clean | (spent & ~col),
                    clean | (spent & col),
                    "recheck-minimax" if worst is not None else "recheck-balanced",
                    worst,
                )
        else:
            choice = recommend(bits, options)
        conflict = []
        suggestion = None
        if not bits:
            state = "conflict"
            conflict = recheck.conflict_rows(self.all, constraints, allow_one_error)
        elif choice:
            state = "continue"
            suggestion = {
                "pair": choice.pair,
                "closed": self.names(choice.closed),
                "open": self.names(choice.opened),
                "policy": choice.policy,
                "worst": choice.worst,
            }
        elif bits.bit_count() == 1:
            state = "unique"
        elif len(groups) == 1:
            state = "indistinguishable"
        else:
            state = "blocked"
        confirmation = None
        if not allow_one_error and state in ("unique", "indistinguishable"):
            confirmation = witness.plan(
                self.labels,
                {p: not (col & bits) for p, col in self.columns.items()},
                history,
                options,
            )
        return {
            "state": state,
            "witness": confirmation,
            "recheck": allow_one_error,
            "additional": spent.bit_count(),
            "exact": self.names(clean),
            "exceptions": [
                {"row": i, "hypotheses": self.names(spent & ~matches)}
                for i, matches in constraints
                if allow_one_error and spent & ~matches
            ],
            "history": history,
            "remaining": self.names(bits),
            "conflict": conflict,
            "groups": [self.names(g) for g in groups],
            "reachable": [self.names(g) for g in reachable],
            "next": suggestion,
        }

    def summary(self) -> dict:
        return {
            "net": self.topo.net,
            "terminals": self.labels,
            "blocked": self.topo.blocked,
            "hypotheses": self.keys,
            "tests": list(self.columns),
            "signature": {
                key: "".join("0" if col & (1 << n) else "1" for col in self.columns.values())
                for n, key in enumerate(self.keys)
            },
            "equivalence": [self.names(g) for g in self.groups],
            "hidden": [k for k in self.names(self.groups[0]) if k != "OK"],
            "metrics": separability(self.groups),
            "notes": self.topo.notes,
        }
