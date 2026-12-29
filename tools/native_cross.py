"""Export eight controlled variants of the authored SplitLab project.

Only the temporary copy is edited. Preserve the original pad list and net
assignments even when deliberately joining copper from different nets.
Coordinates are in mil. Never send these error cases for fabrication.
"""

from __future__ import annotations

from probesplit.board import require
from tools.make_coupon import code, pack
from tools.native_cases import MASTER, omit_set
from tools.native_sweep import LINES, run_native

# (tag, CAD label, layer, first point, last point). A round 12 mil stroke
# terminates 6 mil past the endpoint, so the 32 mil break leaves 20 mil air.
BREAK = (
    ("upper", "LINK", 1, (1330, 1050), (1330, 866)),
    ("lower", "LINK", 1, (1330, 834), (1330, 650)),
)
JOIN = ("join", "STAR", 1, (940, 900), (1330, 1050))
DOWN = ("down", "STAR", 1, (940, 900), (940, 380))
# A bottom-layer spur crosses STAR in projection without a plated connection.
UNDER = (
    ("under-x", "LINK", 2, (2130, 1050), (560, 1050)),
    ("under-y", "LINK", 2, (560, 1050), (560, 790)),
)
CUT = "line-2-0"
SETTINGS = {
    "K01": ((), ()),
    "K02": ((CUT,), BREAK),
    "K03": ((), (JOIN,)),
    "K04": ((CUT,), (*BREAK, JOIN)),
    "K05": (("line-6-1",), ()),
    "K06": ((), (JOIN, DOWN)),
    "K07": ((), UNDER),
    "K08": ((CUT, "line-0-1"), (*BREAK, JOIN)),
}


def prepare_cross(ident, target):
    removed, added = SETTINGS[ident]
    board = omit_set(MASTER, target, tuple(map(code, removed)))
    pcb = board.parent / "pcb" / "PCB1.epcb2"
    require(pcb.read_bytes().endswith(b"|\n"), "样板缺少行尾")
    with pcb.open("ab") as f:
        for ticket, (tag, net, face, a, b) in enumerate(added, 92):
            head = {"type": "LINE", "ticket": ticket, "id": code("audit-" + tag)}
            row = {
                "groupId": 0,
                "netName": net,
                "layerId": face,
                "width": 12,
                "startX": a[0],
                "startY": a[1],
                "endX": b[0],
                "endY": b[1],
                "locked": False,
                "zIndex": -1,
            }
            f.write((pack(head) + "||" + pack(row) + "|\n").encode("utf-8"))
    settings = {"removed": list(removed), "added": [item[0] for item in added]}
    return board, settings, len(LINES) + len(added) - len(removed), 1


if __name__ == "__main__":
    run_native(SETTINGS, prepare_cross, __doc__)
