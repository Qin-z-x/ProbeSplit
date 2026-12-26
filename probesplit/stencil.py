"""Check the whole disk around a TEST pad, including off-centre stencil openings.

Limited to positive C/R/O flashes and single-contour, linear G36 regions in
the absolute-mm dialect emitted by the tested client. Unsupported -> no pass.
"""

from __future__ import annotations

import math

from shapely import Point, Polygon

from .board import require
from .cam_input import MAX_FILE, MAX_ITEMS, PLOT, parse_layer


def parse_paste(raw: str):
    require(len(raw) <= MAX_FILE, "锡膏文件超过 4 MiB")
    require(raw.rstrip().endswith("M02*"), "锡膏文件结尾不完整")
    regular = []
    regions = []
    ring = None
    for row in raw.splitlines():
        line = row.strip()
        if not line:
            continue
        if line == "G36*":
            require(ring is None, "锡膏层不支持嵌套区域")
            ring = []
        elif line == "G37*":
            require(ring and len(ring) >= 4 and ring[-1] == ring[0], "锡膏轮廓未闭合")
            polygon = Polygon(ring)
            require(polygon.is_valid and polygon.area > 0, "锡膏轮廓退化或自交")
            regions.append(polygon)
            require(len(regions) <= MAX_ITEMS, "锡膏区域过多")
            ring = None
        elif ring is not None:
            move = PLOT.fullmatch(line)
            require(move and move[3] == ("1" if ring else "2"), "锡膏区仅支持单一闭合直线轮廓")
            ring.append((int(move[1]) / 100000, int(move[2]) / 100000))
            require(len(ring) <= MAX_ITEMS, "锡膏轮廓过大")
        else:
            move = PLOT.fullmatch(line)
            require(not move or move[3] == "3", "锡膏区域之外仅支持规则闪绘")
            regular.append(line)
    require(ring is None, "锡膏层区域缺少 G37 结尾")
    marks = parse_layer("\n".join(regular), allow_empty=True)
    return marks, regions


def clearance(pattern, xy, diameter):
    """Radial gap from the land to the nearest positive paste feature, in mm.

    A non-positive number denotes overlap/contact. None means an explicitly
    present but empty layer. Distances use the whole shape, not its centre.
    """
    marks, regions = pattern
    x, y = xy
    p = Point(xy)
    distance = min((p.distance(region) for region in regions), default=math.inf)
    for m in marks:
        dx, dy = abs(m.a[0] - x), abs(m.a[1] - y)
        if m.kind == "R":
            d = math.hypot(max(0, dx - m.width / 2), max(0, dy - m.height / 2))
        else:
            r = min(m.width, m.height) / 2
            d = max(
                0, math.hypot(max(0, dx - (m.width / 2 - r)), max(0, dy - (m.height / 2 - r))) - r
            )
        distance = min(distance, d)
    return None if math.isinf(distance) else distance - diameter / 2
