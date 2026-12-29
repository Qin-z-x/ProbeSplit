"""Generate the predeclared eight layouts × five controls plus four spur faults.

Each capture opens a fresh copy of our own SplitLab fixture in JLCEDA Pro.
No edits to the source or other open boards. All dimensions here are mil.
"""

from __future__ import annotations

from itertools import pairwise

from probesplit.board import require
from tools.make_coupon import code, pack
from tools.native_cases import MASTER, omit_set
from tools.native_pairs import HALF, TRUNK, fracture, routes
from tools.native_sweep import run_native

LAYOUTS = ("", "E", "F", "G", "EF", "EG", "FG", "EFG")
FIXED = ("OK", "L", "M", "R", "V")
SITES = {"E": ("PS1", 1910.4125, 650), "F": ("PS2", 2061, 650), "G": ("PS3", 2130, 740)}
GAPS = {"L": (1723.5, 650), "M": (2020, 650), "R": (2102, 650), "S": (2130, 695)}
SETTINGS = {
    f"B{i:02d}": setting
    for i, setting in enumerate(
        [(layout, fault) for layout in LAYOUTS for fault in FIXED]
        + [(layout, "S") for layout in LAYOUTS if "G" in layout],
        1,
    )
}


def records(layout, fault):
    """Keep the named test pads and coordinates stable across all variants."""
    require((layout, fault) in SETTINGS.values(), "布局或断点不在试验表内")
    pad, line, _ = routes(True)
    require(
        (pad["data"]["num"], pad["data"]["centerX"], pad["data"]["centerY"]) == SITES["E"]
        and line["data"]["width"] == 12,
        "PS1 参考记录已变化",
    )
    entries = []

    def add(template, label, **fields):
        entries.append(
            {
                "id": code("blind-" + label),
                "type": template["type"],
                "data": {**template["data"], **fields},
            }
        )

    xs = [1330]
    for key in layout:
        num, x, y = SITES[key]
        add(pad, num, num=num, centerX=x, centerY=y)
        if y == 650:
            xs.append(x)
    xs.append(2130)
    for a, b in pairwise(xs):
        add(line, f"main-{a}-{b}", startX=a, endX=b)
    if fault in ("L", "M", "R"):
        entries = fracture(entries, GAPS[fault][0])
    if "G" in layout:
        center = GAPS["S"][1]
        end = SITES["G"][2]
        spans = [(650, center - HALF), (center + HALF, end)] if fault == "S" else [(650, end)]
        for lo, hi in spans:
            add(line, f"spur-{lo}-{hi}", startX=2130, endX=2130, startY=lo, endY=hi)
    return entries


def prepare_blind(ident, target):
    layout, fault = SETTINGS[ident]
    gap = GAPS.get(fault)
    omitted = (TRUNK, code("cross")) if fault == "V" else (TRUNK,)
    board = omit_set(MASTER, target, omitted)
    pcb = board.parent / "pcb" / "PCB1.epcb2"
    require(pcb.read_bytes().endswith(b"|\n"), "样板缺少行尾")
    with pcb.open("ab") as stream:
        for ticket, entry in enumerate(records(layout, fault), 92):
            header = {"type": entry["type"], "ticket": ticket, "id": entry["id"]}
            stream.write((pack(header) + "||" + pack(entry["data"]) + "|\n").encode())
    settings = {
        "layout": layout,
        "condition": fault,
        "gap_center_mil": list(gap) if gap else None,
        "air_gap_mil": 2 * HALF - 12 if gap else None,
    }
    return board, settings, 14 + len(layout) + int(bool(gap)), int(fault != "V")


if __name__ == "__main__":
    run_native(SETTINGS, prepare_blind, __doc__)
