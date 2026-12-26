"""Certify the predicted terminal partition independently of the fault list.

Once a strict diagnosis reaches one observable class, a shortest *confirming*
extension is a forest of measured connections within each predicted block.
At least one measured disconnection between blocks is also necessary. The
single-edge-failure model has at most two blocks. This does not prove that
there is just one physical fault. See plan/witness.md for the argument.
"""

from __future__ import annotations

from .board import require


def plan(labels, predictions, history, available):
    """Return a minimum-size confirmation path if every new reading agrees.

    predictions maps each pair to whether it is predicted closed. Earlier
    measurements remain evidence even if access to a pad is later disabled.
    """
    parent = {p: p for p in labels}

    def root(a):
        while parent[a] != a:
            parent[a] = parent[parent[a]]
            a = parent[a]
        return a

    def join(a, b):
        a, b = root(a), root(b)
        if a == b:
            return False
        parent[b] = a
        return True

    direct = set()
    opens = set()
    for row in history:
        p, value = row["pair"], row["value"]
        if value == "skip":
            continue
        require(predictions[p] == (value == "closed"), "与确切读数不符的分组不允许核对")
        direct.add(p)
        if value == "closed":
            join(*p)
        else:
            opens.add(p)
    negatives = {frozenset((root(a), root(b))) for a, b in opens}
    known = sum(
        root(a) == root(b) or frozenset((root(a), root(b))) in negatives for a, b in predictions
    )
    blocks = 1 + int(not all(predictions.values())) if labels else 0
    need_open = blocks == 2 and not opens
    needed = len({root(p) for p in labels}) - blocks + int(need_open)
    checks = []
    for pair, connected in predictions.items():
        if pair not in available:
            continue
        if connected and join(*pair):
            checks.append({"pair": pair, "value": "closed"})
        elif not connected and need_open:
            checks.append({"pair": pair, "value": "open"})
            need_open = False
    require(0 <= len(checks) <= needed, "终端分组与单开路模型不符")
    return {
        "total": len(predictions),
        "direct": len(direct),
        "known": known,
        "needed": needed,
        "unavailable": needed - len(checks),
        "checks": checks,
    }
