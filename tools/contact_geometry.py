"""Cross-check contact sites against independently parsed CAM flashes and drill sweeps."""

from __future__ import annotations

import math

from shapely import LineString, Point, box

from probesplit.board import require
from probesplit.cam_input import MASK_NAMES, parse_mask
from probesplit.landings import margin, one_flash
from tools.contact_samples import contents

NM = 1_000_000
QUADS = 128
# A plotting approximation only. This is not the physical allowance in the UI.
GEOS_GUARD = 0.00005


def centres(mark, radius):
    """A circumscribed polygon for the possible centres of a circular footprint."""
    x, y = mark.a
    a, b = mark.width / 2, mark.height / 2
    rounding = min(a, b) if mark.kind in ("C", "O") else mark.corner
    if min(a, b) <= radius:
        return None
    if radius >= rounding:
        return box(x - a + radius, y - b + radius, x + a - radius, y + b - radius)
    w, h = a - rounding, b - rounding
    if not w and not h:
        core = Point(x, y)
    elif not w or not h:
        core = LineString([(x - w, y - h), (x + w, y + h)])
    else:
        core = box(x - w, y - h, x + w, y + h)
    # Explicitly circumscribe instead of relying on inscribed circular chords.
    r = (rounding - radius) / math.cos(math.pi / (4 * QUADS))
    return core.buffer(r, quad_segs=QUADS)


def above_limit(pad, aperture, holes, high):
    """At a slightly larger radius no centre may remain even in a relaxed polygon."""
    r = high / NM + GEOS_GUARD
    a, b = centres(pad, r), centres(aperture, r)
    if a is None or b is None:
        return
    usable = a.intersection(b)
    for line, half in holes:
        if usable.is_empty:
            break
        # Inner chords remove less than a circular drill dilated by the trial radius.
        usable = usable.difference(line.buffer(r + half, quad_segs=QUADS))
    require(usable.is_empty, "报告上限之上仍有可行位置，需要检查几何上限")


def verify_faces(key, art, board, labels, data):
    raw = contents(key)
    openings = {i: parse_mask(raw[k].decode("utf-8-sig")) for i, k in enumerate(MASK_NAMES, 1)}
    holes = [(Point(h.a) if h.a == h.b else LineString([h.a, h.b]), h.width / 2) for h in art.holes]
    expected = {p["label"]: p for p in board["pads"]}
    pins = data["pins"]
    results = []
    for name, probe, entry in zip(labels, pins, data["contacts"], strict=True):
        pad = expected[name]
        sides = [1, 2] if pad["layer"] == 12 else [pad["layer"]]
        require(
            entry["name"] == probe["label"] and [f["face"] for f in entry["faces"]] == sides,
            "落点对应端点或板面不符",
        )
        for f in entry["faces"]:
            side = f["face"]
            a = one_flash(art.layers[side], pad, "铜")
            b = one_flash(openings[side], pad, "阻焊")
            for m, item in ((a, f["pad"]), (b, f["mask"])):
                require(
                    m.kind == item["shape"]
                    and m.a == tuple(item["a"])
                    and max(
                        abs(m.width - item["w"]),
                        abs(m.height - item["h"]),
                        abs(m.corner - item.get("corner", 0)),
                    )
                    < 1e-9,
                    "开窗或铜几何不符",
                )
            q = f["point"]
            lo, hi = f["low"], f["high"]
            require(len(q) == 2 and 0 < lo <= hi <= lo + 402, "缺少位置或上下界过宽")
            distance = min((g.distance(Point(q)) - r for g, r in holes), default=math.inf)
            gap = min(margin(a, q), margin(b, q), distance)
            require(
                0 <= gap - lo / NM < 1.002e-6 and gap <= hi / NM,
                "落点压到铜边、阻焊或孔边，或半径不一致",
            )
            require(
                abs(f["gaps"]["copper"] - margin(a, q)) < 1e-9
                and abs(f["gaps"]["opening"] - margin(b, q)) < 1e-9,
                "标注余量不符",
            )
            require(
                abs(f["gaps"]["drilled"] - distance) < 1e-9
                if holes
                else f["gaps"]["drilled"] is None,
                "最近孔边距离不符",
            )
            above_limit(a, b, holes, hi)
            results.append([entry["name"], side, q, lo, hi])
    return results
