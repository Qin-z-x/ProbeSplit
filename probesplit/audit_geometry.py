"""Derive terminal partitions from the plotted copper and drills alone.

Registration supplies sample positions, not conductive paths. A side is joined
to the other side only through the two verified rings of a plated bore.
"""

from __future__ import annotations

from shapely import LineString, Point, Polygon, STRtree, box, get_parts, union_all
from shapely.errors import GEOSException

from . import ProbeError
from .board import require
from .cam import Grid, Regions, raster_labels, ring_points
from .cam_input import Artwork, Mark
from .copper import faces, land, outline, stroke
from .partition import groups

EDGE_MM = 0.005
MAX_MARKS = 2048
MAX_HOLES = 512
ROUNDING_MM = 0.003


def _polygon(m: Mark, grow=0.0):
    x, y = m.a
    w, h = m.width, m.height
    if m.kind == "R":
        return box(x - w / 2 - grow, y - h / 2 - grow, x + w / 2 + grow, y + h / 2 + grow)
    a, b = m.a, m.b
    if m.kind == "O":
        dx, dy = max(0, w - h) / 2, max(0, h - w) / 2
        a, b = (x - dx, y - dy), (x + dx, y + dy)
    else:
        require(m.kind in ("line", "C", "hole"), "不支持该光绘形状")
    spine = Point(a) if a == b else LineString([a, b])
    return spine.buffer(min(w, h) / 2 + grow, quad_segs=48)


def _copper(art, outline):
    holes = union_all([_polygon(h) for h in art.holes])
    # Sampled points alone cannot rule out a broken annulus. Require the
    # complete 20–40 um band to be copper after all bores are subtracted.
    collars = [_polygon(h, 0.040).difference(_polygon(h, 0.020)) for h in art.holes]
    boundary = Polygon(outline).buffer(0.003)
    layers = {}
    for face, marks in art.layers.items():
        metal = union_all([_polygon(m) for m in marks]).difference(holes)
        require(not metal.is_empty and metal.is_valid, f"第 {face} 层铜区为空或无效")
        require(boundary.covers(metal), f"第 {face} 层有铜越出参考板框，无法忽略铣切")
        require(
            all(metal.covers(ring) for ring in collars),
            f"第 {face} 层缺少完整孔环，不能推定跨层连接",
        )
        layers[face] = metal
    return layers


def _vector_ids(shape, coords):
    tree = STRtree(get_parts(shape))
    labels = {}
    for xy in coords:
        hits = tree.query(Point(xy), predicate="within")
        require(len(hits) == 1, "探点或孔环未落在唯一铜区内")
        labels[xy] = int(hits[0])
    return labels


def changes(board, art):
    """Independent second question: did the positive artwork itself change?

    Compare both unions before drilling. Exclude a small envelope for file
    rounding. Never use these design polygons to derive terminal classes.
    """
    out = []
    try:
        for face in (1, 2):
            design = union_all(
                [outline(p) for p in board["pads"] if face in faces(p)]
                + [land(v) for v in board["vias"]]
                + [stroke(t) for t in board["traces"] if t["layer"] == face]
            )
            plot = union_all([_polygon(m) for m in art.layers[face]])
            for kind, left, right in (("missing", design, plot), ("extra", plot, design)):
                diff = left.difference(right.buffer(ROUNDING_MM, quad_segs=12))
                patches = sorted(
                    (g for g in get_parts(diff) if g.area > 0),
                    key=lambda g: (-g.area, g.bounds),
                )
                if patches:
                    out.append(
                        {
                            "layer": face,
                            "kind": kind,
                            "regions": len(patches),
                            "area_mm2": round(diff.area, 9),
                            "largest_bounds_mm": [
                                [round(v, 6) for v in g.bounds] for g in patches[:8]
                            ],
                        }
                    )
    except GEOSException as exc:
        raise ProbeError("铜图差异计算失败，无法给出比较结果") from exc
    return out


def _grid_ids(grid, side, coords):
    pixels = [grid.pixel(xy) for xy in coords]
    require(len(set(pixels)) == len(pixels), "不同采样点落在同一像素，请核对坐标或减小间距")
    labels = raster_labels(grid.metal[side], pixels)
    return {xy: labels[px] for xy, px in zip(coords, pixels, strict=True)}


def _partition(art, tips, classify):
    uf = Regions()
    rings = [ring_points(h) for h in art.holes]
    barrels = [uf.new() for _ in rings]
    contacts = {}
    for side in (1, 2):
        pins = {key: tuple(xy) for key, (face, xy) in tips.items() if face == side}
        coords = sorted(set(pins.values()).union(*rings))
        ids = classify(side, coords)
        nodes = {k: uf.new() for k in sorted(set(ids.values()))}
        for ring, barrel in zip(rings, barrels, strict=True):
            local = {ids[xy] for xy in ring}
            require(len(local) == 1, "孔环采样点分属不同铜区，无法建立可靠跨层关系")
            uf.link(barrel, nodes[local.pop()])
        for label, xy in pins.items():
            contacts[label] = nodes[ids[xy]]
    return {label: uf.root(node) for label, node in contacts.items()}


def derive(art: Artwork, tips, outline, fine_um: int):
    """Two row-run grids, nominal polygons and two edge sensitivity checks."""
    require(type(fine_um) is int and 10 <= fine_um <= 20, "细栅格间距须为 10–20 整数微米")
    require(
        set(art.layers) == {1, 2}
        and sum(len(rows) for rows in art.layers.values()) <= MAX_MARKS
        and len(art.holes) <= MAX_HOLES,
        f"仅核对双层、至多 {MAX_MARKS} 个光绘图元及 {MAX_HOLES} 个金属化孔",
    )

    # Run the bounded grid first to reject impractically large inputs early.
    def raster(pitch):
        grid = Grid(art, pitch)
        return _partition(art, tips, lambda face, xy: _grid_ids(grid, face, xy))

    labels = raster(fine_um)
    baseline = groups(labels)
    require(groups(raster(fine_um + 10)) == baseline, "两档栅格分组不同，不能确定端点关系")
    try:
        copper = _copper(art, outline)
        for margin in (0.0, -EDGE_MM, EDGE_MM):
            layers = {
                s: shape.buffer(margin, quad_segs=12) if margin else shape
                for s, shape in copper.items()
            }
            observed = _partition(
                art, tips, lambda face, xy, data=layers: _vector_ids(data[face], xy)
            )
            require(
                groups(observed) == baseline,
                f"铜边偏移 {margin * 1000:+g} µm 时矢量与栅格分组不同，需人工核对",
            )
    except GEOSException as exc:
        raise ProbeError("铜区几何运算失败，无法确定端点关系") from exc
    return labels
