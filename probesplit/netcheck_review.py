"""Read back a fixed table. Preserve observations and explain inconsistent cycles."""

from __future__ import annotations

from .board import require
from .netcheck import alternative

VALUES = ("open", "closed")
STATES = {
    "blocked": "不能覆盖全部端点",
    "partial": "尚未完成，不能判为相同",
    "match": "在本次假设下，端点分组与设计相同",
    "different": "在本次假设下，端点分组与设计不同",
    "inconsistent": "记录与稳定分组假设不相容，请复测",
}


def _path(start, end, forest):
    work = [(start, [])]
    seen = {start}
    while work:
        i, route = work.pop()
        if i == end:
            return route
        for j, row in forest[i]:
            if j not in seen:
                seen.add(j)
                work.append((j, [*route, row]))
    raise AssertionError("Two vertices in a union must have a path")


def _fit(count: int, tests: list, readings: list[bool], invert: int = 0):
    """Find one possible partition, or a closed path crossed by an open reading."""
    parent = list(range(count))
    forest: list[list[tuple[int, int]]] = [[] for _ in parent]

    def root(i):
        while i != parent[i]:
            parent[i] = parent[parent[i]]
            i = parent[i]
        return i

    open_rows = []
    for row, value in enumerate(readings, 1):
        i, j = tests[row - 1]
        is_closed = not value if row == invert else value
        if not is_closed:
            open_rows.append((i, j, row))
            continue
        u, v = root(i), root(j)
        if u != v:
            parent[max(u, v)] = min(u, v)
            forest[i].append((j, row))
            forest[j].append((i, row))
    for i, j, row in open_rows:
        if root(i) == root(j):
            return None, [*_path(i, j, forest), row]
    return [root(i) for i in range(count)], []


def reconcile(count: int, tests: list, readings: list[bool], errors: int) -> dict:
    """With one possible bad reading, any repair must hit the first conflict.

    Trying the at most N rows in this cycle is sufficient. A successful example
    neither identifies the offending row uniquely nor changes a user's record.
    """
    witness, conflict = _fit(count, tests, readings)
    flipped = None
    if conflict and errors:
        for row in sorted(conflict):
            witness, _ = _fit(count, tests, readings, row)
            if witness is not None:
                flipped = row
                break
    return {"example": witness, "example_flip": flipped, "cycle": conflict}


def review(table: dict, readings) -> dict:
    """Only call with the regenerated table. A log may supply answers, never the plan."""
    require(isinstance(readings, (tuple, list)), "读数必须为列表")
    tests = table["tests"]
    require(len(readings) <= len(tests), "读数数量超过本次测量表")
    require(all(x in VALUES for x in readings), "每笔只接受 open 或 closed")
    if table["blocked"]:
        return {"status": "blocked", "complete": False, "counterexample": alternative(table)}
    actual = [v == "closed" for v in readings]
    different = [i for i, v in enumerate(actual, 1) if v != table["expected"][i - 1]]
    full = len(actual) == len(tests)
    count = len(table["points"])
    errors = table["errors"]
    result = {
        "complete": full,
        "read": len(actual),
        "total": len(tests),
        "disagreements": different,
        "next": None if full else len(actual) + 1,
    }
    if len(different) <= errors:
        result["status"] = "match" if full else "partial"
        return result
    reason = reconcile(count, tests, actual, errors)
    result["status"] = "inconsistent" if reason["example"] is None else "different"
    result["explanation"] = reason
    return result


def from_artwork(table: dict, audit: dict) -> list[str]:
    require(audit["board_sha256"] == table["board_sha256"], "制造复算与测量表的基准设计不同")
    require(audit["isolated_by_request"] == table["isolated"], "独立端点声明不一致")
    labels = {p["label"] for p in table["points"]}
    found = {p: name for name, block in audit["artwork"].items() for p in block}
    require(
        set(found) == labels and sum(map(len, audit["artwork"].values())) == len(labels),
        "制造复算的端点与设计不一致",
    )
    blocks = [found[p["label"]] for p in table["points"]]
    return [VALUES[blocks[i] == blocks[j]] for i, j in table["tests"]]


def manual_log(table: dict, readings: list) -> dict:
    return {
        "schema": "probesplit.readings/1",
        "source": "manual",
        "table": table["id"],
        "readings": readings,
    }


def read_manual(table: dict, data: dict) -> list:
    require(
        isinstance(data, dict)
        and set(data) == {"schema", "source", "table", "readings"}
        and data["schema"] == "probesplit.readings/1"
        and data["table"] == table["id"]
        and data["source"] == "manual"
        and isinstance(data["readings"], list),
        "需要同一板、同一张表的手动逐笔记录",
    )
    review(table, data["readings"])
    return data["readings"]
