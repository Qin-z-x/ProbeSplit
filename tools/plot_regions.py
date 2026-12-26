"""Independent connectivity for these round, two-sided, all-SMD test coupons.

Paths come only from plated drills and positive artwork. Schematic nets, layout
track names and fault templates are deliberately absent from this calculation.
"""

from shapely import LineString, Point, union_all

from probesplit.board import require
from probesplit.cam import Grid, Regions, raster_labels, ring_points


def conductor_labels(art, pitch=None):
    """Classify the same sample points using polygons or grid row runs."""
    require(
        set(art.layers) == {1, 2} and all(not p.through and p.face in art.layers for p in art.pins),
        "仅支持双面贴片练习板",
    )
    require(all(h.kind == "hole" and h.a == h.b for h in art.holes), "练习板仅支持金属化圆孔")
    require(
        all(m.kind in ("line", "C") for layer in art.layers.values() for m in layer),
        "要求直线和圆形焊盘",
    )
    groups = Regions()
    barrels = [groups.new() for _ in art.holes]
    contacts = {}
    points = {face: [p.xy for p in art.pins if p.face == face] for face in art.layers}
    rings = [xy for h in art.holes for xy in ring_points(h)]
    grid = Grid(art, pitch) if pitch else None
    for face, marks in art.layers.items():
        spots = points[face] + rings
        if grid:
            pixels = [grid.pixel(xy) for xy in spots]
            labels = raster_labels(grid.metal[face], pixels)
            classes = {xy: labels[grid.pixel(xy)] for xy in spots}
        else:
            strokes = [
                (Point(m.a) if m.kind == "C" else LineString([m.a, m.b])).buffer(
                    m.width / 2, quad_segs=48
                )
                for m in marks
            ]
            shape = union_all(strokes)
            for hole in art.holes:
                shape = shape.difference(Point(hole.a).buffer(hole.width / 2, quad_segs=48))
            regions = list(shape.geoms) if shape.geom_type == "MultiPolygon" else [shape]
            classes = {}
            for xy in spots:
                matches = [k for k, g in enumerate(regions) if g.contains(Point(xy))]
                require(len(matches) == 1, "飞针或孔环没有唯一的铜区")
                classes[xy] = matches[0]
        # Each barrel joins exactly its two annuli. A separate ID per hole
        # prevents connecting independent zones through a shared 'via' label.
        ids = {k: groups.new() for k in sorted(set(classes.values()))}
        for h, barrel in zip(art.holes, barrels, strict=True):
            local = {classes[p] for p in ring_points(h)}
            require(len(local) == 1, "同一孔环的采样点分属不同铜区")
            groups.link(ids[local.pop()], barrel)
        for p in art.pins:
            if p.face == face:
                contacts[p] = ids[classes[p.xy]]
    return {p: groups.root(k) for p, k in contacts.items()}
