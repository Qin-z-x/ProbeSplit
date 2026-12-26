"""Compare matched physical gaps on both sides of PS1, with and without the test pad.

Generate only from the public, original SplitLab board. Reuse the three routing
records of a verified native ECO, excluding editor/session metadata.
"""

from __future__ import annotations

from probesplit.board import read_json, require
from tools.make_coupon import code, pack
from tools.native_cases import EX, MASTER, omit_set
from tools.native_sweep import run_native

GAPS = {"T03": 1723.5, "T06": 2020.0}  # x in mil. Y is always 650 mil.
HALF = 16
SETTINGS = {
    f"P{i:02d}": (after, fault)
    for i, (after, fault) in enumerate(
        ((revised, site) for revised in (False, True) for site in ("OK", "T03", "V01", "T06")), 1
    )
}
TRUNK = code("line-3-0")


def routes(after):
    if after:
        pad, left, right = read_json(EX / "ps1-routing.json")
        require(
            pad["type"] == "PAD"
            and pad["data"]["num"] == "PS1"
            and left["type"] == right["type"] == "LINE"
            and left["data"]["endX"] == right["data"]["startX"] == pad["data"]["centerX"],
            "改版测点记录不符",
        )
        return [pad, left, right]
    return [
        {
            "type": "LINE",
            "id": TRUNK,
            "data": {
                "groupId": 0,
                "netName": "LINK",
                "layerId": 1,
                "width": 12,
                "startX": 1330,
                "startY": 650,
                "endX": 2130,
                "endY": 650,
                "locked": False,
                "zIndex": -1,
            },
        }
    ]


def fracture(entries, gap):
    if gap is None:
        return entries
    result = []
    for entry in entries:
        row = entry["data"]
        if entry["type"] == "LINE" and row["startX"] < gap - HALF < gap + HALF < row["endX"]:
            for side, override in (
                ("first", {"endX": gap - HALF}),
                ("second", {"startX": gap + HALF}),
            ):
                result.append(
                    {
                        "type": "LINE",
                        "id": code(f"gap-{gap}-{side}-{entry['id']}"),
                        "data": {**row, **override},
                    }
                )
        else:
            result.append(entry)
    require(len(result) == len(entries) + 1, "断口不在唯一的主干段内")
    return result


def prepare_pair(ident, target):
    after, fault = SETTINGS[ident]
    gap = GAPS.get(fault)
    omitted = [TRUNK] if after or gap else []
    if fault == "V01":
        omitted.append(code("cross"))
    board = omit_set(MASTER, target, tuple(omitted))
    if TRUNK in omitted:
        entries = fracture(routes(after), gap)
        pcb = board.parent / "pcb" / "PCB1.epcb2"
        require(pcb.read_bytes().endswith(b"|\n"), "样板缺少行尾")
        with pcb.open("ab") as f:
            for ticket, entry in enumerate(entries, 92):
                head = {"type": entry["type"], "ticket": ticket, "id": entry["id"]}
                f.write((pack(head) + "||" + pack(entry["data"]) + "|\n").encode("utf-8"))
    settings = {
        "revised": after,
        "condition": fault,
        "gap_center_mil": [gap, 650] if gap else None,
        "air_gap_mil": 2 * HALF - 12 if gap else None,
    }
    return board, settings, 14 + int(after) + int(bool(gap)), int(fault != "V01")


if __name__ == "__main__":
    run_native(SETTINGS, prepare_pair, __doc__)
