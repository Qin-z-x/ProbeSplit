"""Minimum fixed tables to compare a stable terminal partition to a design.

Every test asks whether exactly two terminals share a component. An alternative
may split and merge any number of nets. It need not be in an injected fault list.
Each physical pad uses one fixed face and point throughout the table.
"""

from __future__ import annotations

import math
from collections import Counter
from itertools import combinations, pairwise, product

from .board import code, fingerprint, point, require, validate
from .copper import contact_map
from .motion import Access
from .partition import groups, pairs

MAX_POINTS = 128
MAX_VIAS = 2500
DEFAULT_ACCESS = Access()
Edge = tuple[int, int]


def _edge(i: int, j: int) -> Edge:
    return (i, j) if i < j else (j, i)


def _component(seed: int, edges: list[Edge]) -> list[int]:
    seen = {seed}
    todo = [seed]
    neighbors: dict[int, list[int]] = {}
    for i, j in edges:
        neighbors.setdefault(i, []).append(j)
        neighbors.setdefault(j, []).append(i)
    while todo:
        for nxt in neighbors.get(todo.pop(), ()):
            if nxt not in seen:
                todo.append(nxt)
                seen.add(nxt)
    return sorted(seen)


def _names(board: dict, isolate_unnamed: bool) -> tuple[dict[str, int], list[str]]:
    pads = board["pads"]
    require(type(isolate_unnamed) is bool, "独立未命名端点选项无效")
    require(all(p["kind"] != 2 for p in pads), "出现基准标记，不能作为普通电气端点")
    buckets = {}
    titles = {}
    for pad in pads:
        name = pad["label"]
        net = pad["net"]
        if net:
            buckets[name] = ("net", net)
            titles[name] = net
        else:
            require(
                isolate_unnamed and net == "" and pad["ref"] and pad["kind"] == 0,
                f"{name} 未命名，确认应各自隔离后才可使用 --isolate-unnamed",
            )
            buckets[name] = ("isolated", name)
            titles[name] = "独立点 " + name
    nets = groups(buckets)
    return (
        {key: i for i, net in enumerate(nets) for key in net},
        [titles[net[0]] for net in nets],
    )


def _choose_spots(labels: list[str], contacts: dict, access: Access):
    """Select a single physical face per terminal, including plated pads.

    Same-face tests can establish a whole-board partition only if all pads can
    share a face. In particular we do not silently treat an unmeasured barrel
    as a known connection between two contacts.
    """
    require(set(labels) == set(contacts), "存在没有可确认落针区的端点，不能缩小清单继续")
    by_pair = access.poses(labels, contacts)
    allowed = {"both": (1, 2), "same": (1, 2), "top": (1,), "bottom": (2,)}[access.mode]
    choices = []
    for name in labels:
        usable = []
        for face in allowed:
            area = contacts[name].get(str(face))
            if area is None:
                continue
            require(point(area.get("xy")), f"{name} 的落针坐标无效")
            if name in access.blocked or 2 * area["radius"] < access.min_diameter:
                continue
            if access.hold and access.hold[0] == name and access.hold[1] != face:
                continue
            usable.append(face)
        choices.append(usable)
    # Prefer a shared face when possible. The face of a fixed probe wins.
    prefer = (
        access.hold[1]
        if access.hold
        else max((1, 2), key=lambda f: sum(f in opts for opts in choices))
    )
    faces = [prefer if prefer in opts else opts[0] if opts else None for opts in choices]
    ids = {name: i for i, name in enumerate(labels)}
    legal = set()
    for (a, b), options in by_pair.items():
        i, j = ids[a], ids[b]
        if ((a, faces[i]), (b, faces[j])) in options:
            legal.add((i, j))
    spots = []
    for name, face in zip(labels, faces, strict=True):
        loc = {} if face is None else contacts[name][str(face)]
        spots.append(
            {"label": name, "face": face, "xy": loc.get("xy"), "radius": loc.get("radius")}
        )
    return spots, legal


def inside_bound(size: int, errors: int, held: bool = False) -> int:
    """Connectivity for exact reads; minimum degree three with one bad bit."""
    if size < 2:
        return 0
    if held:
        return (1 + 2 * errors) * (size - 1)
    return size - 1 if not errors else (3 * size + 1) // 2


def _path(net, rank):
    # A deterministic tie-breaker, not a minimum travel or landing claim.
    order = [net[0]]
    pending = set(net[1:])
    while pending:
        nxt = min(pending, key=lambda j: rank(_edge(order[-1], j)))
        order.append(nxt)
        pending.remove(nxt)
    return order


def _inside(net: list[int], errors: int, held: int | None, rank) -> list[Edge]:
    n = len(net)
    if n < 2:
        return []
    if held is not None:
        return [_edge(held, i) for i in net if i != held] * (2 * errors + 1)
    order = _path(net, rank)
    chain = [_edge(i, j) for i, j in pairwise(order)]
    if not errors:
        return chain
    if n == 2:
        return chain * 3
    # A cycle has two edges across every proper interval. A chord at every
    # vertex crosses the boundary of the smaller interval. Noninterval cuts
    # already cross the cycle at least four times. Odd n needs one extra end.
    chain.append(_edge(order[0], order[-1]))
    step = n // 2
    chain.extend(_edge(order[i], order[i + step]) for i in range(n - step))
    return chain


def _schedule(sets: list[list[int]], legal: set[Edge], spots, errors, held):
    def rank(edge):
        i, j = edge
        a, b = spots[i], spots[j]
        return a["face"] != b["face"], round(math.dist(a["xy"], b["xy"]), 6), i, j

    within: list[Edge] = []
    crossing: list[list[Edge]] = []
    for net in sets:
        choices = [edge for edge in combinations(net, 2) if edge in legal]
        component = _component(net[0], choices)
        if component != net:
            return [], {"kind": "split", "members": component}
        # With these fixed-face settings the usable group is a clique or
        # the star of the held probe. Refuse any future unsupported shape.
        if len(net) > 1:
            count = len(net) - 1 if held is not None else pairs(len(net))
            require(len(choices) == count, "暂不支持这种受限连接图")
        within.extend(_inside(net, errors, held, rank))
    for a, b in combinations(sets, 2):
        candidates = [_edge(i, j) for i, j in product(a, b) if _edge(i, j) in legal]
        if not candidates:
            return [], {"kind": "merge", "nets": [spots[a[0]]["group"], spots[b[0]]["group"]]}
        crossing.append(sorted(candidates, key=rank))
    # Prefer distinct pairs. Defer repeated contacts to a later pass.
    count = 1 + 2 * errors
    stages: list[list[Edge]] = [[] for _ in range(count)]
    uses = Counter()
    for edge in within:
        stages[uses[edge]].append(edge)
        uses[edge] += 1
    for stage, batch in enumerate(stages):
        batch.extend(opts[stage % len(opts)] for opts in crossing)
    return [edge for batch in stages for edge in batch], None


def make_table(
    board: dict, *, errors: int = 0, access: Access = DEFAULT_ACCESS, isolate_unnamed: bool = False
) -> dict:
    validate(board)
    require(code(errors, 0, 1), "只支持准确读数或至多一笔读反")
    require(2 <= len(board["pads"]) <= MAX_POINTS, f"整板核对支持 2–{MAX_POINTS} 个焊盘")
    require(len(board["vias"]) <= MAX_VIAS, "过孔数超过整板核对上限")
    reference, names = _names(board, isolate_unnamed)
    labels = sorted(reference)
    contacts = contact_map(board["pads"], board["vias"])
    spots, legal = _choose_spots(labels, contacts, access)
    chosen = [(p["face"], *p["xy"]) for p in spots if p["face"] is not None]
    require(len(chosen) == len(set(chosen)), "不同端点不能共用一个落点")
    sets: list[list[int]] = [[] for _ in names]
    for i, tip in enumerate(spots):
        group = reference[tip["label"]]
        tip["group"] = group
        sets[group].append(i)
    held = labels.index(access.hold[0]) if access.hold is not None else None
    tests, blocked = _schedule(sets, legal, spots, errors, held)
    expected = [spots[i]["group"] == spots[j]["group"] for i, j in tests]
    n, g = len(spots), len(sets)
    continuity = sum(inside_bound(len(net), errors, held is not None) for net in sets)
    separation = (1 + 2 * errors) * pairs(g)
    if not blocked:
        require(
            sum(expected) == continuity
            and len(tests) == continuity + separation
            and all(edge in legal for edge in tests),
            "测量表未达到预定覆盖，请停止判定",
        )
    table = {
        "schema": "probesplit.table/1",
        "board_sha256": fingerprint(board),
        "name": board["name"],
        "errors": errors,
        "access": {
            "mode": access.mode,
            "min_diameter": float(access.min_diameter) if access.min_diameter else 0,
            "hold": list(access.hold) if access.hold else None,
            "blocked": sorted(set(access.blocked)),
        },
        "isolated": sorted(p["label"] for p in board["pads"] if not p["net"]),
        "names": names,
        "sets": sets,
        "points": spots,
        "tests": [[i, j] for i, j in tests],
        "expected": expected,
        "blocked": blocked,
        "bound": None
        if blocked
        else {
            "within": continuity,
            "between": separation,
            "total": continuity + separation,
            "repeat_baseline": (n - g + pairs(g)) * (2 * errors + 1),
        },
        "all_pairs": pairs(n),
    }
    table["id"] = fingerprint(table)
    return table


def alternative(table: dict, omit: int | None = None) -> dict:
    """Exhibit a distinct partition that becomes ambiguous after omitting one row.

    Row numbers in the external interface start at one. For impossible access
    settings give the indistinguishable split or merge without any omissions.
    """
    blocked = table["blocked"]
    points = table["points"]
    groups_by_point = [p["group"] for p in points]
    edges = table["tests"]
    if blocked:
        require(omit is None, "不可覆盖时没有可删的测量行")
        change = blocked
    else:
        require(type(omit) is int and 1 <= omit <= len(edges), "删去的行号超出范围")
        a, b = edges[omit - 1]
        g, h = groups_by_point[a], groups_by_point[b]
        if g != h:
            change = {"kind": "merge", "nets": [g, h]}
        else:
            inside = [(i, j) for i, j in edges if groups_by_point[i] == groups_by_point[j] == g]
            if table["errors"]:
                degree = Counter(i for edge in inside for i in edge)
                members = [min((a, b), key=lambda v: (degree[v], v))]
            else:
                inside.remove((a, b))
                members = _component(a, inside)
            change = {"kind": "split", "members": members}
    other = list(groups_by_point)
    if change["kind"] == "split":
        for i in change["members"]:
            other[i] = len(table["sets"])
    else:
        left, right = change["nets"]
        other = [left if v == right else v for v in other]
    different = [
        t for t, (i, j) in enumerate(edges, 1) if (other[i] == other[j]) != table["expected"][t - 1]
    ]
    if not blocked:
        require(omit in different and len(different) == 2 * table["errors"] + 1, "不能构造删行反例")
    remaining = [i for i in different if i != omit]
    return {
        "omitted": omit,
        "change": change,
        "other": other,
        "different": different,
        "flip_design": remaining[:1],
        "flip_other": remaining[1:],
    }
