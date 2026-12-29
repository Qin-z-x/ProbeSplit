"""Contact-aware adaptive probing. The two tips are interchangeable.

A state is a set of surviving hypotheses and a remaining reading budget.
An informative next measurement cannot reuse *both* tips, as that would
repeat a known observation. For each child, it is therefore sufficient to
cache its best first action overall and its best one retaining each tip.
This avoids a table over all pairs of consecutive actions. All costs are
integer sums across the original hypotheses, including unresolvable ones.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from functools import cache
from itertools import combinations, product

from .board import code, number, require, text
from .decision import Pair, indices, recommend, separability, split_groups

Tip = tuple[str, int]
Pose = tuple[Tip, Tip]
Score = tuple[int, int, int]
Choice = tuple[Score, Pose]
ACCESS = ("both", "same", "top", "bottom")
STRATEGIES = ("original", "readings", "landings")
MAX_LABELS = 32
MAX_CLASSES = 32
MAX_DEPTH = 10
MAX_STATES = 90000
MAX_TRANSITIONS = 6000000


@dataclass(frozen=True)
class Access:
    """'same' allows turning over between readings, never mixed-side pairs."""

    mode: str = "both"
    hold: Tip | None = None
    min_diameter: float = 0
    blocked: tuple[str, ...] = ()

    def poses(self, labels: list[str], contacts: dict) -> dict[Pair, tuple[Pose, ...]]:
        require(self.mode in ACCESS, "接触方式必须为 both / same / top / bottom")
        require(number(self.min_diameter) and self.min_diameter >= 0, "最小接触直径须为非负数")
        require(
            isinstance(self.blocked, (tuple, list)) and all(p in labels for p in self.blocked),
            "禁测端点不在当前可测点中",
        )
        require(isinstance(contacts, dict), "需要落针区表")
        allowed = {"both": (1, 2), "same": (1, 2), "top": (1,), "bottom": (2,)}[self.mode]
        ends: dict[str, list[Tip]] = {}
        for label in labels:
            regions = contacts.get(label)
            require(isinstance(regions, dict) and regions, f"{label} 缺少落针区")
            ends[label] = []
            require(set(regions) <= {"1", "2"}, "落针面无效")
            for layer, region in sorted(regions.items()):
                require(layer in ("1", "2") and isinstance(region, dict), "落针面无效")
                r = region.get("radius")
                require(number(r) and r > 0, "建议落针半径无效")
                if (
                    int(layer) in allowed
                    and label not in self.blocked
                    and 2 * r >= self.min_diameter
                ):
                    ends[label].append((label, int(layer)))
        if self.hold is not None:
            require(
                isinstance(self.hold, tuple) and len(self.hold) == 2 and text(self.hold[0]),
                "固定表笔需要端点和板面",
            )
            label, face = self.hold
            require(
                code(face, 1, 2) and self.hold in ends.get(label, ()),
                "固定表笔所在的端点或板面不可用",
            )
        actions = {}
        for pair in combinations(labels, 2):
            a, b = pair
            choices = tuple(
                (u, v)
                for u, v in product(ends[a], ends[b])
                if (self.mode != "same" or u[1] == v[1]) and (not self.hold or self.hold in (u, v))
            )
            if choices:
                actions[pair] = choices
        return actions


@dataclass
class _Frontier:
    """Cost assuming two fresh tips, or just one when a contact stays down."""

    best: Choice | None = None
    kept: dict[Tip, Choice] = field(default_factory=dict)

    def consider(self, action: Pose, score: Score, n: int, optimize_reads: bool) -> None:
        cost = (score, action)
        if self.best is None or cost < self.best:
            self.best = cost
        a, b, c = score
        discount = (a, b - n, c) if optimize_reads else (a - n, b, c)
        for tip in action:
            if tip not in self.kept or (discount, action) < self.kept[tip]:
                self.kept[tip] = (discount, action)

    def after(self, previous: Pose | None) -> Choice:
        assert self.best is not None
        if not previous:
            return self.best
        return min(
            self.best, self.kept.get(previous[0], self.best), self.kept.get(previous[1], self.best)
        )


class _Limit(Exception):
    """Exceeded the deterministic resource bound. Do not claim exactness."""


class Problem:
    def __init__(self, matrix: dict, contacts: dict, access: Access = Access()):
        require(
            isinstance(matrix, dict)
            and all(
                isinstance(matrix.get(k), (list, tuple))
                for k in ("hypotheses", "tests", "terminals")
            )
            and isinstance(matrix.get("signature"), dict),
            "需要完整的通断矩阵",
        )
        self.labels = matrix["terminals"]
        self.names = matrix["hypotheses"]
        self.signatures = matrix["signature"]
        require(
            2 <= len(self.labels) <= MAX_LABELS
            and all(text(x) for x in self.labels)
            and len(set(self.labels)) == len(self.labels),
            f"工位规划仅支持 2–{MAX_LABELS} 个不同可测点",
        )
        require(
            1 <= len(self.names) <= 513
            and all(text(x) for x in self.names)
            and len(set(self.names)) == len(self.names),
            "假设列表无效",
        )
        all_pairs = list(combinations(self.labels, 2))
        require(
            all(isinstance(p, (tuple, list)) for p in matrix["tests"])
            and list(map(tuple, matrix["tests"])) == all_pairs,
            "探针组合与端点顺序不一致",
        )
        require(
            set(self.signatures) == set(self.names)
            and all(
                isinstance(s, str) and len(s) == len(all_pairs) and set(s) <= {"0", "1"}
                for s in self.signatures.values()
            ),
            "通断表不完整",
        )
        self.all = (1 << len(self.names)) - 1
        self.tests = {pair: i for i, pair in enumerate(all_pairs)}
        self.actions = access.poses(self.labels, contacts)
        all_columns = {
            pair: sum(
                1 << k for k, name in enumerate(self.names) if self.signatures[name][i] == "0"
            )
            for pair, i in self.tests.items()
        }
        self.columns = {p: all_columns[p] for p in self.actions}
        self.original = split_groups(self.all, all_columns.values())
        self.groups = split_groups(self.all, self.columns.values())
        self.representatives = sum(g & -g for g in self.groups)
        self.access = access
        self.states = self.transitions = 0

    def members(self, bits):
        return [self.names[i] for i in indices(bits)]

    def envelopes(self, bits, branches, kinds):
        """Compose optimal child solutions, with a single discount per truth."""
        out = {kind: _Frontier() for kind in kinds}
        count = bits.bit_count()
        for pair, opened, closed in branches:
            for pose in self.actions[pair]:
                mixed = int(pose[0][1] != pose[1][1]) * count
                for kind, best in out.items():
                    x, y, z = (
                        (count, count * 2, mixed)
                        if kind == "readings"
                        else (count * 2, count, mixed)
                    )
                    for child in (opened, closed):
                        if child:
                            a, b, c = child[kind].after(pose)[0]
                            x += a
                            y += b
                            z += c
                    best.consider(pose, (x, y, z), count, kind == "readings")
        return out

    def _solve(self, original):
        """Build the old pair tree or optimize the whole tree within a cap."""
        priorities = ("original",) if original else ("readings", "landings")

        @cache
        def visit(bits: int, left: int):
            n = (bits & self.representatives).bit_count()
            if n <= 1:
                return {}
            if not original and n > 1 << left:
                return None
            if original:
                pick = recommend(bits, self.columns)
                assert pick is not None
                return self.envelopes(
                    bits, [(pick.pair, visit(pick.opened, 0), visit(pick.closed, 0))], priorities
                )
            self.states += 1
            self.transitions += len(self.columns)
            if self.states > MAX_STATES or self.transitions > MAX_TRANSITIONS:
                raise _Limit

            def candidates():
                for pair, col in self.columns.items():
                    yes = bits & col
                    no = bits ^ yes
                    if not yes or not no:
                        continue
                    branch = (yes & self.representatives).bit_count()
                    if max(branch, n - branch) > 1 << (left - 1):
                        continue
                    opened = visit(yes, left - 1)
                    if opened is None:
                        continue
                    closed = visit(no, left - 1)
                    if closed is not None:
                        yield pair, opened, closed

            options = self.envelopes(bits, candidates(), priorities)
            return options if options["landings"].best is not None else None

        def emit(bits, left, kind, prev):
            options = visit(bits, left)
            assert options is not None
            if not options:
                return {"remaining": self.members(bits)}
            _, pose = options[kind].after(prev)
            (a, i), (b, j) = pose
            opened = self.columns[a, b] & bits
            depth = 0 if original else left - 1
            return {
                "test": self.tests[a, b],
                "faces": [i, j],
                "open": emit(opened, depth, kind, pose),
                "closed": emit(bits ^ opened, depth, kind, pose),
            }

        try:
            minimum = (len(self.groups) - 1).bit_length()
            for budget in [0] if original else range(minimum, MAX_DEPTH + 1):
                root = visit(self.all, budget)
                if root is None:
                    continue
                plans = {}
                for kind in priorities:
                    tree = emit(self.all, budget, kind, None)
                    costs = self.replay(tree)
                    totals = {
                        k: sum(row[i] for row in costs.values())
                        for i, k in enumerate(("readings", "landings", "mixed"))
                    }
                    worst = max(r[0] for r in costs.values())
                    if root:
                        r, l, m = totals.values()
                        score = (r, l, m) if kind == "readings" else (l, r, m)
                        require(
                            root[kind].after(None)[0] == score, "工位树的累计代价与逐项回放不同"
                        )
                    require(original or budget == worst, "最坏读数与求解深度不一致")
                    plans[kind] = {"tree": tree, "costs": costs, "totals": totals, "worst": worst}
                return plans
            raise _Limit
        finally:
            visit.cache_clear()

    def replay(self, tree: dict):
        """Follow every recorded truth. Count landings without using the DP."""
        terminal = {name: self.members(g) for g in self.groups for name in self.members(g)}
        pairs = list(self.tests)
        costs = {}
        for name in self.names:
            node = tree
            readings = landings = mixed = 0
            last = set()
            while "test" in node:
                idx = node["test"]
                require(type(idx) is int and 0 <= idx < len(pairs), "工位树含未知测试")
                pair = pairs[idx]
                require(
                    isinstance(node.get("faces"), list)
                    and len(node["faces"]) == 2
                    and all(code(i, 1, 2) for i in node["faces"]),
                    "工位树含无效板面",
                )
                pose = tuple(zip(pair, node["faces"], strict=True))
                require(pose in self.actions.get(pair, ()), "工位树使用了不可触达的端点")
                readings += 1
                require(readings < len(self.groups), "工位树未收敛")
                landings += len(set(pose) - last)
                mixed += int(pose[0][1] != pose[1][1])
                last = set(pose)
                node = node["closed" if self.signatures[name][idx] == "1" else "open"]
            require(node["remaining"] == terminal[name], "工位树遗漏了同组假设")
            costs[name] = [readings, landings, mixed]
        return costs

    def plan(self):
        require(
            len(self.groups) <= MAX_CLASSES,
            f"工位对照最多支持 {MAX_CLASSES} 个可辨类别，请使用常规诊断台",
        )
        self.states = self.transitions = 0
        plans = self._solve(True)
        exact = True
        try:
            plans.update(self._solve(False))
        except _Limit:
            exact = False
        before = separability(self.original)
        after = separability(self.groups)
        return {
            "mode": self.access.mode,
            "hold": list(self.access.hold) if self.access.hold else None,
            "min_diameter": self.access.min_diameter,
            "blocked": sorted(set(self.access.blocked)),
            "available_pairs": len(self.actions),
            "available_poses": sum(map(len, self.actions.values())),
            "before": before,
            "after": after,
            "lost": before["distinguished"] - after["distinguished"],
            "groups": [self.members(g) for g in self.groups],
            "exact": exact,
            "states": self.states,
            "transitions": self.transitions,
            "plans": plans,
        }
