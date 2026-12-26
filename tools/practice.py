"""Build a passive, unpowered practice sheet from the same SplitLab routes.

The intended gaps are separate nets here. Diagnosing this document as one intact
board would answer a different question: use the original STAR, LOOP and LINK
models for each labelled zone. All layout coordinates below are mil.
"""

from __future__ import annotations

import argparse
from collections import defaultdict
from itertools import pairwise
from pathlib import Path

from probesplit.board import read_json, require
from tools.make_coupon import PADS, TRACKS, Drawing, code, create
from tools.native_cases import EX
from tools.native_pairs import GAPS, SETTINGS, fracture, routes

NAME = "SplitLab16"
WIDTH, HEIGHT = 3880, 3540
STRIDE = WIDTH // 4
SAMPLES = (
    "M01",
    "M03",
    "M17",
    "M02",
    "M01",
    "M11",
    "M14",
    "M19",
    "P01",
    "P02",
    "P03",
    "P04",
    "P05",
    "P06",
    "P07",
    "P08",
)
ROWS = (
    # Source network, its local centre, new Y, silk bottom and top.
    ("STAR", (560, 900), 2990, 2900, 3380),
    ("LOOP", (560, 380), 2570, 2290, 2860),
    ("LINK", (1730, 650), 1720, 1210, 2250),
    ("LINK", (1730, 650), 590, 75, 1165),
)


def geometry(net, ident):
    """Only shape edits are used here, without consulting predicted fault labels."""
    pads = {ref[0]: (face, x, y) for ref, name, face, x, y in PADS if name == net}
    omitted = set()
    via = None
    if ident.startswith("M"):
        omitted = set(read_json(EX / "omissions/origin.json")[ident]["omitted"])
    else:
        omitted.add(code("line-3-0"))
    tracks = []
    for i, (name, face, path) in enumerate(TRACKS):
        if name == net:
            for j, (a, b) in enumerate(pairwise(path)):
                if code(f"line-{i}-{j}") not in omitted:
                    tracks.append((face, a, b))
    if net == "LINK":
        after, fault = SETTINGS[ident]
        for obj in fracture(routes(after), GAPS.get(fault)):
            row = obj["data"]
            if obj["type"] == "PAD":
                pads["E"] = (1, row["centerX"], row["centerY"])
            else:
                tracks.append((1, (row["startX"], row["startY"]), (row["endX"], row["endY"])))
        if fault != "V01":
            via = (2130, 650)
    return pads, tracks, via


def connected_nets(n, pads, tracks, via):
    """Assign one schematic net per intended conductor on these endpoint-joined paths."""
    links = defaultdict(set)

    def join(a, b):
        links[a].add(b)
        links[b].add(a)

    for face, a, b in tracks:
        join((face, *a), (face, *b))
    if via:
        join((1, *via), (2, *via))
    nets = {}
    for letter, start in sorted(pads.items()):
        if start in nets:
            continue
        name = f"R{n:02}{letter}"
        todo = [start]
        while todo:
            p = todo.pop()
            if p not in nets:
                nets[p] = name
                todo.extend(links[p])
    require(set(links) <= nets.keys(), "练习板存在未接触焊盘的铜段")
    return nets


def silk(key, value, x, y, face=3, size=40):
    return (
        "STRING",
        "sl16-" + key,
        {
            "groupId": 0,
            "layerId": face,
            "x": x,
            "y": y,
            "text": value,
            "fontFamily": "default",
            "fontSize": size,
            "strokeWidth": 6,
            "bold": 0,
            "italic": 0,
            "origin": "LEFT_BOTTOM",
            "angle": 0,
            "reverse": False,
            "expansion": 0,
            "mirror": False,
            "locked": False,
            "zIndex": -1,
        },
    )


def frame(n, x, bottom, top, face):
    return (
        "POLY",
        f"sl16-box-{n}-{face}",
        {
            "groupId": 0,
            "netName": "",
            "layerId": face,
            "width": 6,
            "path": ["R", x + 28, top, STRIDE - 56, top - bottom, 0, 0],
            "locked": True,
            "zIndex": -1,
            "polyType": "NORMAL",
        },
    )


def design():
    pads, tracks, vias, extras = [], [], [], []
    positions = {}
    prototype = routes(True)[0]["data"]
    extras.extend(
        [
            silk(
                "top",
                "PROBESPLIT  /  SPLITLAB 16      TOP        NO POWER",
                64,
                3432,
                3,
                49,
            ),
            silk("bot", "SPLITLAB 16    /    C-D    BOTTOM     NO POWER", WIDTH - 64, 3432, 4, 49),
            silk("guide1", "01 - 08      CONTACT CHECK", WIDTH - 160, 3110, 4, 63),
            silk("guide2", "A - X      B - Y      C - Z   (01 - 04)", WIDTH - 160, 2940, 4, 58),
            silk("guide3", "09 - 16      TOP: A B      BOT: C D", WIDTH - 160, 2670, 4, 60),
            silk("guide4", "13 - 16      E = EXTRA TOP POINT", WIDTH - 160, 2500, 4, 56),
        ]
    )
    for n, ident in enumerate(SAMPLES, 1):
        row, col = divmod(n - 1, 4)
        net, (ox, oy), cy, bottom, top = ROWS[row]
        offset = col * STRIDE
        dx, dy = offset + STRIDE // 2 - ox, cy - oy
        points, segments, via = geometry(net, ident)
        groups = connected_nets(n, points, segments, via)
        for k, (letter, (face, x, y)) in enumerate(sorted(points.items())):
            ref = f"{letter}{n}"
            group = groups[(face, x, y)]
            px, py = x + dx, y + dy
            if letter == "E":
                extras.append(
                    (
                        "PAD",
                        "sl16-extra-" + ref,
                        dict(prototype, num=ref, centerX=px, centerY=py, netName=group),
                    )
                )
                extras.append(silk(ref, ref, px - 42, py + 48))
            else:
                pads.append((ref, group, face, px, py))
                sx, sy = 230 + col * 260, 1950 - row * 500 - 75 * k
                positions[ref] = sx, sy
                # Paired local contacts on every STAR/LOOP terminal. These allow
                # a probe check without disclosing which nets have only one
                # measurement terminal. Never include them as diagnostic choices.
                if row < 2:
                    mate = {"A": "X", "B": "Y", "C": "Z"}[letter] + str(n)
                    h = 0 if letter == "C" or row == 1 else 110
                    x2 = px + (-165 if letter == "B" else 165)
                    pads.append((mate, group, face, x2, py + h))
                    positions[mate] = sx, sy - 75 * len(points)
                    tracks.append((group, face, [(px, py), (x2, py + h)]))
        for face, a, b in segments:
            tracks.append((groups[(face, *a)], face, [(x + dx, y + dy) for x, y in (a, b)]))
        if via:
            vias.append((f"sl16-via-{n}", groups[(1, *via)], via[0] + dx, via[1] + dy))
        extras.append(frame(n, offset, bottom, top, 3))
        if net == "LINK":
            extras.append(frame(n, offset, bottom, top, 4))
            extras.append(silk(f"b{n}", f"{n:02} / BOT", offset + 630, top - 90, 4))
        x = offset + (318 if net == "LINK" else 68)
        title = net + str(len(points)) if net == "LINK" else net
        extras.append(silk(f"t{n}", f"{n:02} / {title}", x, top - 88))
    names = sorted({p[1] for p in pads})
    require(all(net in names for net, _, _ in tracks), "铜线没有原理图网络")
    return Drawing(
        NAME,
        pads,
        tracks,
        vias,
        names,
        (WIDTH, HEIGHT),
        positions,
        extras,
        mirror_bottom_labels=False,
    )


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("new_directory", type=Path)
    print(create(parser.parse_args().new_directory, design()))
