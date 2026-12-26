"""File-level check of suggested probe contact disks, in design coordinates.

Supports positive C/R/O flashes and one exact, axis-aligned rounded-rectangle
macro emitted by JLCEDA. No macro evaluation or fallback approximation.
"""

from __future__ import annotations

import math

from shapely import LineString, Point

from .board import require
from .cam import Grid, close, registered_tips, validate_registration


def margin(mark, xy):
    """Signed inward distance from a point to an axis-aligned flash boundary."""
    require(mark.kind in ("R", "C", "O", "RoundRect"), "需要焊盘闪绘")
    r = min(mark.width, mark.height) / 2 if mark.kind in ("C", "O") else mark.corner
    x = abs(xy[0] - mark.a[0]) - (mark.width / 2 - r)
    y = abs(xy[1] - mark.a[1]) - (mark.height / 2 - r)
    return r - math.hypot(max(x, 0), max(y, 0)) - min(max(x, y), 0)


def one_flash(marks, pad, kind):
    hits = [m for m in marks if m.kind != "line" and close(m.a, pad["xy"])]
    require(len(hits) == 1, f"{pad['label']} 未与{kind}闪绘一一对应")
    return hits[0]


def check_landings(art, board, positions):
    """Independently check an entire nominal disk, not just its centre pixel."""
    require(art.masks is not None, "需同时提供两面原始阻焊层")
    require(positions, "没有可用的落针位置")
    validate_registration(art, board)
    selected = [p for p in board["pads"] if p["label"] in positions]
    require(len(selected) == len(positions), "未知测点")
    registered_tips(art, selected)
    bores = [(Point(h.a) if h.a == h.b else LineString([h.a, h.b]), h.width / 2) for h in art.holes]
    grid = Grid(art, 10)
    rows = []
    for pad in selected:
        label = pad["label"]
        for face, data in positions[label].items():
            side = int(face)
            xy, radius = data["xy"], data["radius"]
            require(
                side in (1, 2) and pad["layer"] in (side, 12) and radius > 0,
                f"{label} 层或半径不合法",
            )
            copper = margin(one_flash(art.layers[side], pad, "铜层"), xy)
            opening = margin(one_flash(art.masks[side], pad, "阻焊"), xy)
            pt = Point(xy)
            drill = min((pt.distance(axis) - r for axis, r in bores), default=math.inf)
            require(drill >= radius, f"{label} L{face} 落针区碰到钻孔")
            require(copper >= radius, f"{label} L{face} 落针区超出焊盘铜面")
            require(opening >= radius, f"{label} L{face} 落针区超出阻焊开窗")
            require(grid.metal[side][grid.pixel(xy)[::-1]], f"{label} L{face} 栅格扣孔后无铜")
            rows.append(
                {
                    "label": label,
                    "layer": side,
                    **data,
                    "limits_mm": {
                        "copper": round(copper, 6),
                        "opening": round(opening, 6),
                        "bore": round(drill, 6) if bores else None,
                    },
                }
            )
    return rows
