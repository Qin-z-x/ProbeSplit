"""Audit the window inventory without JavaScript's lane or contact algorithms."""

from __future__ import annotations

import math
from collections import defaultdict

from shapely import LineString, STRtree, box, get_parts, union_all
from shapely.affinity import affine_transform

from probesplit.board import require
from probesplit.cam_input import Mark
from tools.gap_score import polygon
from tools.zipopen_geometry import GAP

GROW = 0.005
MARGIN = GAP / 2 + GROW
MIN_RUN = 0.010
TOL = 0.000030


def canonical(face, a, b, width):
    return (face, *sorted((tuple(a), tuple(b))), width)


def collinear(a, b, p):
    # The exported coordinate lattice has 100,000 subdivisions per mm.
    (x, y), (u, v), (s, t) = [(round(r * 100000), round(q * 100000)) for r, q in (a, b, p)]
    return (s - x) * (v - y) == (t - y) * (u - x)


def merge(tracks):
    """Pairwise union with restart, including chains introduced by a new stroke."""
    result = {}
    for key in sorted(tracks):
        face, a, b, w = key
        count = 1
        while True:
            for item in result:
                other, p, q, width = item
                if (
                    face == other
                    and w == width
                    and p <= b
                    and a <= q
                    and collinear(a, b, p)
                    and collinear(a, b, q)
                ):
                    a, b = min(a, p), max(b, q)
                    count += result.pop(item)
                    break
            else:
                break
        result[face, a, b, w] = count
    return result


def intervals(stroke, shapes):
    """Clip expanded polygons to a strip and project their bounds onto the line."""
    face, a, b, w = stroke
    length = math.dist(a, b)
    if length - 2 * MARGIN < MIN_RUN - 1e-12:
        return "short", []
    c, s = (b[0] - a[0]) / length, (b[1] - a[1]) / length
    transform = [c, s, -s, c, -a[0] * c - a[1] * s, a[0] * s - a[1] * c]
    r = w / 2 + GROW + 1e-7
    bar = box(0, -r, length, r)
    axis = LineString((a, b))
    busy = []
    entries, index = shapes[face]
    x, y, u, v = axis.bounds
    for i in index.query(box(x - r, y - r, u + r, v + r)):
        label, shape = entries[i]
        if label == stroke or axis.distance(shape) > r + 1e-8:
            continue
        local = affine_transform(shape, transform)
        hit = bar.intersection(local)
        if not hit.is_empty:
            lo, _, hi, _ = hit.bounds
            busy.append(LineString(((lo - MARGIN, 0), (hi + MARGIN, 0))))
    usable = LineString(((MARGIN, 0), (length - MARGIN, 0))).difference(union_all(busy))
    candidates = sorted(
        (g.bounds[0], g.bounds[2]) for g in get_parts(usable) if g.length >= MIN_RUN - 1e-10
    )
    return ("" if candidates else "near"), candidates


def check_windows(art, entry):
    lines = []
    shapes = defaultdict(list)
    for face, marks in art.layers.items():
        for m in marks:
            if m.kind == "line":
                lines.append(canonical(face, m.a, m.b, m.width))
            else:
                shapes[face].append((None, polygon(m, GROW, 1024)))
    merged = merge(lines)
    for track in merged:
        face, a, b, w = track
        shapes[face].append((track, polygon(Mark(a, b, w, w, "line"), GROW, 1024)))
    observed = defaultdict(list)
    for item in entry["models"]:
        m = item["model"]
        strokes = {}
        for site in [*m["excluded"], *(s for s in m["candidates"] if s["type"] == "track")]:
            key = canonical(site["face"], site["a"], site["b"], site["w"])
            strokes[key] = len(site["sources"])
            require(merged.get(key) == strokes[key], "归并前后的直线数量与独立几何不符")
            observed[key].append(site)
        require(
            len(strokes) == m["merged"] and sum(strokes.values()) == m["raw"], "原始直线计数不一致"
        )
    require(set(observed) == set(merged), "直线没有全部归入候选表或排除表")
    reasons = {"short": 0, "near": 0}
    indexed = {face: (items, STRtree([g for _, g in items])) for face, items in shapes.items()}
    runs = 0
    for stroke, records in observed.items():
        reason, cuts = intervals(stroke, indexed)
        if reason:
            require(len(records) == 1 and records[0].get("reason") == reason, "排除原因不符")
            reasons[reason] += 1
            continue
        axis = LineString(stroke[1:3])
        require(len(records) == len(cuts), f"抽样区间个数不符 {stroke}")
        for (lo, hi), record in zip(cuts, records, strict=True):
            for distance, xy in (
                (lo, record["run"][0]),
                (hi, record["run"][1]),
                ((lo + hi) / 2, record["at"]),
            ):
                delta = math.dist(xy, axis.interpolate(distance).coords[0])
                require(delta < TOL, f"独立复算直线区间不符 {stroke} {delta}")
            runs += 1
    require(sum(reasons.values()) + runs >= len(merged), "核对的直线或区间不足")
    return {"raw": len(lines), "merged": len(merged), "runs": runs, **reasons}
