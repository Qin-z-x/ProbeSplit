"""Slow, test-only oracles. They never choose a probe or call the bridge solver."""

from __future__ import annotations

import math
from collections import defaultdict
from itertools import combinations

from shapely import LineString, Point, STRtree, get_parts, union_all
from shapely.ops import split, substring

from .board import require
from .copper import Site, Topology, faces, outline


def reachable(adj: dict, start):
    seen = {start}
    pending = [start]
    for u in pending:
        for v in adj[u]:
            if v not in seen:
                pending.append(v)
                seen.add(v)
    return seen


def by_deletion(topo: Topology, labels: list[str]) -> dict[str, str]:
    """Delete a single edge and re-run a flood from every accessible terminal."""
    vectors = {}
    for omitted, key in enumerate(["OK", *(s.key for s in topo.sites)]):
        adj = defaultdict(list)
        for idx, (a, b) in enumerate(topo.edges, 1):
            if idx != omitted:
                adj[a].append(b)
                adj[b].append(a)
        sets = {name: reachable(adj, topo.terminals[name]) for name in labels}
        vectors[key] = "".join(
            "1" if topo.terminals[b] in sets[a] else "0" for a, b in combinations(labels, 2)
        )
    return vectors


def section(traces, cut):
    """Compute a zero-area material break, independently of the region graph."""
    if not cut or cut.kind != "trace":
        return None
    pos = Point(cut.xy)
    hits = [
        t
        for t in traces
        if t["layer"] == cut.layer and LineString([t["a"], t["b"]]).distance(pos) < 0.00002
    ]
    require(hits, "参考法未找到该截面")
    target = max(hits, key=lambda t: t["width"])
    a, b = target["a"], target["b"]
    scale = (target["width"] / 2 + 0.003) / math.dist(a, b)
    sx, sy = (b[1] - a[1]) * scale, (a[0] - b[0]) * scale
    return LineString([(pos.x + sx, pos.y + sy), (pos.x - sx, pos.y - sy)])


def sever(t, cut, divider):
    """Cut a round-capped physical track by shortening original centre lines."""
    line = LineString([t["a"], t["b"]])
    radius = t["width"] / 2
    if cut is None or cut.kind != "trace" or t["layer"] != cut.layer:
        return [line.buffer(radius, quad_segs=24)]
    pos = Point(cut.xy)
    if line.distance(pos) > 0.00002:
        # A neighbouring segment's round cap can overlap this cross-section.
        # A physical crack cuts that copper too, not only the named segment.
        poly = line.buffer(radius, quad_segs=24)
        return list(split(poly, divider).geoms) if poly.intersects(divider) else [poly]
    distance = line.project(pos)
    gap = radius + 0.01
    if distance <= gap or line.length - distance <= gap:
        # A round end cap cannot be shortened past a vertex. Section this
        # individual stroke with a transverse divider instead. Two touching
        # faces of the divider share zero area and remain electrically separate.
        pieces = list(split(line.buffer(radius, quad_segs=24), divider).geoms)
        require(len(pieces) == 2, f"{cut.key} 无可用独立横截面")
        return pieces
    return [
        substring(line, 0, distance - gap).buffer(radius, quad_segs=24),
        substring(line, distance + gap, line.length).buffer(radius, quad_segs=24),
    ]


def physical_row(board: dict, net: str, labels: list[str], cut: Site | None) -> str:
    """Use original shapes, remove drill voids, then intersect each pair of objects.

    Independent from the production all-slits-at-once region graph, DFS, and
    fingerprint logic. Shares the snapshot and pad outline convention only.
    """
    pads = [p for p in board["pads"] if p["net"] == net]
    vias = [v for v in board["vias"] if v["net"] == net]
    voids = []
    for p in pads:
        if p["hole"]:
            hole = p["hole"]
            if hole[0] == "ROUND":
                require(p["offset"] == [0, 0], "参考法不支持偏心圆孔")
                voids.append(Point(p["xy"]).buffer(hole[1] / 2, quad_segs=24))
            else:
                require(hole[0] == "SLOT" and p["angle"] == 0, "参考法不支持旋转槽孔")
                x, y = (a + b for a, b in zip(p["xy"], p["offset"], strict=True))
                w, h = hole[1:]
                radius = min(w, h) / 2
                # The rectangle and two end circles form the actual routed void.
                dx, dy = w / 2 - radius, h / 2 - radius
                voids.append(
                    LineString([(x - dx, y - dy), (x + dx, y + dy)]).buffer(radius, quad_segs=24)
                )
    for via in vias:
        voids.append(Point(via["xy"]).buffer(via["drill"] / 2, quad_segs=24))
    holes = union_all(voids)
    objects = {1: [], 2: []}
    ids = {1: [], 2: []}
    adj = defaultdict(set)
    terminals = {}

    def add(layer, poly, *, track=False):
        parts = [g for g in get_parts(poly.difference(holes)) if g.area > 1e-10]
        require(track or len(parts) == 1, "缩线参考法遇到打孔后多区或空焊环")
        key = (layer, len(objects[layer]))
        # A tiny line inside the drill vanishes. A track cut by a drill
        # contributes separate pieces; do not silently reconnect its ends.
        for part in parts:
            ids[layer].append((layer, len(objects[layer])))
            objects[layer].append(part)
        return key

    def connect(u, v):
        adj[u].add(v)
        adj[v].add(u)

    for pad in pads:
        indices = [add(l, outline(pad)) for l in faces(pad)]
        terminals[pad["label"]] = indices[0]
        if len(indices) == 2:
            connect(*indices)
    for v in vias:
        poly = Point(v["xy"]).buffer(v["diameter"] / 2, quad_segs=24)
        top, bottom = add(1, poly), add(2, poly)
        if cut is None or cut.kind != "via" or math.dist(cut.xy, v["xy"]) > 0.00002:
            connect(top, bottom)
    traces = [t for t in board["traces"] if t["net"] == net]
    divider = section(traces, cut)
    for t in traces:
        for poly in sever(t, cut, divider):
            add(t["layer"], poly, track=True)
    for l, polys in objects.items():
        if not polys:
            continue
        tree = STRtree(polys)
        for i, poly in enumerate(polys):
            for j in tree.query(poly, predicate="intersects"):
                if j > i and poly.intersection(polys[j]).area > 1e-10:
                    connect(ids[l][i], ids[l][j])
    reach = {a: reachable(adj, terminals[a]) for a in labels}
    return "".join("1" if terminals[b] in reach[a] else "0" for a, b in combinations(labels, 2))


def by_copper(board: dict, net: str, labels: list[str], sites: list[Site]) -> dict[str, str]:
    return {s.key if s else "OK": physical_row(board, net, labels, s) for s in [None, *sites]}
