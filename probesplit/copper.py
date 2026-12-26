"""Layered copper geometry and reproducible single-open sites.

The skeleton proposes testable cross-sections; it does NOT decide contact.
Electrical contact comes from the stroked copper polygons after slitting all
selected sites. Re-joining a specific slit is an edge in the resulting graph.
"""

from __future__ import annotations

import math
from collections import defaultdict
from dataclasses import dataclass
from itertools import pairwise

from shapely import (
    LineString,
    Point,
    Polygon,
    affinity,
    box,
    get_parts,
    line_merge,
    union_all,
)

from . import ProbeError
from .board import XY, code, fingerprint, point, require, text, validate

GRID = 0.000001
EPS = 0.00001
LAYERS = (1, 2)


def faces(p: dict) -> tuple[int, ...]:
    return LAYERS if p.get("layer", 12) == 12 else (p["layer"],)


def outline(p: dict):
    """Pad envelope. Holes in a plated annulus do not split the conductor."""
    shape, w, h = p["shape"]
    if shape == "RECT":
        poly = box(-w / 2, -h / 2, w / 2, h / 2)
    elif shape == "ELLIPSE" or w == h:
        poly = affinity.scale(Point(0, 0).buffer(1, quad_segs=48), w / 2, h / 2, origin=(0, 0))
    else:
        dx, dy = max(0, (w - h) / 2), max(0, (h - w) / 2)
        poly = LineString([(-dx, -dy), (dx, dy)]).buffer(min(w, h) / 2, quad_segs=48)
    return affinity.translate(affinity.rotate(poly, p["angle"], origin=(0, 0)), *p["xy"])


def stroke(t: dict):
    return LineString([t["a"], t["b"]]).buffer(t["width"] / 2, quad_segs=32)


def land(v: dict):
    return Point(v["xy"]).buffer(v["diameter"] / 2, quad_segs=48)


def pad_drill(p: dict) -> tuple[XY, XY, float]:
    """Expected PTH centreline and tool diameter for the supported pad subset.

    An unrotated oblong slot's two dimensions are the *finished extents*,
    whereas Excellon G85 gives centreline endpoints. Refuse other conventions.
    """
    x, y = p["xy"]
    dx, dy = p["offset"]
    hole = p["hole"]
    if hole[0] == "ROUND":
        require(dx == dy == 0, f"{p['label']} 偏心圆孔暂不支持")
        return (x, y), (x, y), hole[1]
    w, h = hole[1:]
    require(
        hole[0] == "SLOT"
        and p["angle"] == 0
        and p["shape"][0] == "OVAL"
        and math.hypot(dx, dy) <= 0.003
        and abs(w - h) > 0.01,
        f"{p['label']} 暂只支持未旋转、偏移不超过 0.003 mm 的长圆焊盘槽孔",
    )
    cx, cy = x + dx, y + dy
    sx, sy = max(0, w - h) / 2, max(0, h - w) / 2
    return (cx - sx, cy - sy), (cx + sx, cy + sy), min(w, h)


def annulus(p: dict) -> float:
    a, b, diameter = pad_drill(p)
    w, h = p["shape"][1:]
    ring = (min(w, h) - diameter) / 2
    if a == b:
        return ring
    # Eroding a capsule by a radius keeps its straight centre segment.
    # Distance to this segment is convex: its max over a slot is at one end.
    cx, cy = p["xy"]
    sx, sy = max(0, w - h) / 2, max(0, h - w) / 2

    def overshoot(x, y):
        return math.hypot(max(0, abs(x - cx) - sx), max(0, abs(y - cy) - sy))

    return ring - max(overshoot(*a), overshoot(*b))


def probe_locations(p: dict, other_holes=()) -> dict:
    """Candidate disks on exposed copper, in unmirrored design coordinates.

    A mask expansion never creates copper. For PTHs, move perpendicular to
    the bore by its radius plus half the exposed ring thickness. Refuse a
    disk intersecting another same-net bore, e.g. a via in an SMD pad.
    """
    if p["kind"] == 2:
        return {}
    width = min(p["shape"][1:])
    ring = annulus(p) if p["hole"] else None
    out = {}
    for layer in faces(p):
        key = "topSolderMask" if layer == 1 else "bottomSolderMask"
        if key not in p["mask"]:
            continue
        shrink = min(0.0, p["mask"][key])
        if width + 2 * shrink < 0.25 or (ring is not None and ring + shrink < 0.10):
            continue
        if ring is None:
            x, y = p["xy"]
            radius = width / 2 + shrink
        else:
            a, b, diameter = pad_drill(p)
            x, y = (a[0] + b[0]) / 2, (a[1] + b[1]) / 2
            radius = (ring + shrink) / 2
            if a[0] == b[0]:
                x += diameter / 2 + radius
            else:
                y += diameter / 2 + radius
        if other_holes:
            center = Point(x, y)
            radius = min(radius, *(center.distance(axis) - r for axis, r in other_holes))
            if radius < 0.05:
                continue
        # Leave 5 µm for file/coordinate rounding, not a process tolerance.
        out[str(layer)] = {
            "xy": [round(x, 6), round(y, 6)],
            "radius": math.floor((radius - 0.005) * 1e6) / 1e6,
        }
    return out


def access_reason(p: dict) -> str:
    if p["kind"] == 2:
        return "基准标记不可探测"
    if p["hole"] and annulus(p) < 0.10:
        return "焊环径向宽度不足 0.10 mm"
    return "" if probe_locations(p) else "阻焊开窗数据不全或开窗过小"


def contact_map(pads, vias):
    holes = [(v["id"], Point(v["xy"]), v["drill"] / 2) for v in vias]
    for p in pads:
        if p["hole"]:
            a, b, d = pad_drill(p)
            holes.append((p["id"], Point(a) if a == b else LineString([a, b]), d / 2))
    result = {}
    for p in pads:
        other = [(axis, r) for oid, axis, r in holes if oid != p["id"]]
        if options := probe_locations(p, other):
            result[p["label"]] = options
    return result


@dataclass(frozen=True)
class Site:
    key: str
    kind: str
    layer: int
    xy: XY
    # Display-only extent between junctions or lands. The fault is at xy.
    path: tuple[XY, ...] = ()

    def spec(self):
        return {"key": self.key, "kind": self.kind, "layer": self.layer, "xy": list(self.xy)}


@dataclass
class Topology:
    """Node 0 is an arbitrary reference. Edge i corresponds to sites[i]."""

    net: str
    sites: list[Site]
    count: int
    edges: list[tuple[int, int]]
    terminals: dict[str, int]
    blocked: dict[str, str]
    regions: dict[int, list[tuple[Polygon, int]]]
    notes: list[str]

    def locate(self, layer: int, where: XY) -> int:
        p = Point(where)
        hit = {idx for shape, idx in self.regions[layer] if shape.covers(p)}
        require(len(hit) == 1, f"不在唯一导体上 L{layer} {where}")
        return hit.pop()

    def freeze(self):
        return {
            "schema": "probesplit.sites/1",
            "net": self.net,
            "sites": [s.spec() for s in self.sites],
        }


def covered(layers: dict, layer: int):
    return union_all(layers[layer], grid_size=GRID)


def centerlines(traces):
    grouped = defaultdict(list)
    for t in traces:
        grouped[t["layer"]].append((LineString([t["a"], t["b"]]), t))
    return grouped


class Copper:
    def __init__(self, board: dict, net: str):
        self.board = validate(board)
        self.net = net
        self.hash = fingerprint(board)
        self.pads = [p for p in board["pads"] if p["net"] == net]
        self.traces = [t for t in board["traces"] if t["net"] == net]
        self.vias = sorted((v for v in board["vias"] if v["net"] == net), key=lambda v: v["xy"])
        require(
            text(net) and len(self.pads) >= 2 and self.traces, f"网络 {net} 缺少两个焊盘或有效布线"
        )
        require(
            len(self.traces) <= 3500 and len(self.pads) <= 128,
            "单网超出当前规模限制（3500 段、128 个端点）",
        )
        self.lines = centerlines(self.traces)
        anchors = defaultdict(list)
        plates = defaultdict(list)
        for p in self.pads:
            if p["hole"]:
                require(annulus(p) > EPS, f"{p['label']} 不能确认钻孔外存在连续焊环")
            for layer in faces(p):
                anchors[layer].append(outline(p))
        for v in self.vias:
            for layer in LAYERS:
                anchors[layer].append(land(v))
        for t in self.traces:
            plates[t["layer"]].append(stroke(t))
        self.contacts = contact_map(self.pads, self.vias)
        self.anchors = {l: covered(anchors, l) for l in LAYERS}
        self.metals = {
            l: union_all([covered(plates, l), self.anchors[l]], grid_size=GRID) for l in LAYERS
        }
        boundary = Polygon(board["outline"]).buffer(EPS)
        for layer, metal in self.metals.items():
            require(
                metal.is_empty or boundary.covers(metal),
                f"L{layer} 目标网铜超出板框，未建模铣边或板边触点",
            )
        # Do not infer continuity from a net label in the presence of a short.
        for items, make in [
            (board["traces"], stroke),
            (board["pads"], outline),
            (board["vias"], land),
        ]:
            for other in items:
                if other["net"] == net:
                    continue
                part = make(other)
                for layer in faces(other):
                    require(
                        not self.metals[layer].intersects(part),
                        f"检测到异网铜接触 L{layer} {other['id']}，单开路模型不适用",
                    )

    def paths(self, layer: int):
        """Node intersections and overlap, cut out lands, then merge degree-two vertices."""
        lines = [l for l, _ in self.lines[layer]]
        if not lines:
            return []
        noded = union_all(lines, grid_size=GRID)
        exposed = noded.difference(self.anchors[layer], grid_size=GRID)
        parts = [
            tuple(line.coords)
            for line in get_parts(line_merge(exposed))
            if line.geom_type == "LineString" and line.length > EPS
        ]
        return sorted(min(coords, coords[::-1]) for coords in parts)

    def cross_section(self, layer: int, where: XY):
        """Only accept a straight, isolated, full-width section of one trace."""
        if layer not in LAYERS or not point(where):
            return None
        p = Point(where)
        hits = [(line, t) for line, t in self.lines[layer] if line.distance(p) < EPS]
        if not hits:
            return None
        line, t = max(hits, key=lambda row: row[1]["width"])
        a, b = line.coords
        dx, dy = (b[0] - a[0]) / line.length, (b[1] - a[1]) / line.length
        w = t["width"]
        g = min(0.015, w / 10)

        def pos(along, normal):
            return (p.x + along * dx - normal * dy, p.y + along * dy + normal * dx)

        if min(p.distance(Point(a)), p.distance(Point(b))) <= 2 * g + EPS:
            return None
        radius = w / 2 + 0.004
        slit = Polygon([pos(-g, -radius), pos(g, -radius), pos(g, radius), pos(-g, radius)])
        if slit.intersects(self.anchors[layer]):
            return None
        # Reject junctions, near parallel contacts and changes of width in the slit.
        for along in (-g, 0, g):
            line = LineString([pos(along, -radius), pos(along, radius)])
            if abs(line.intersection(self.metals[layer]).length - w) > EPS:
                return None
        return slit, pos(-2 * g, 0), pos(2 * g, 0)

    def automatic(self):
        sites = []
        notes = []
        for layer in LAYERS:
            for path in self.paths(layer):
                # Prefer the middle of long straight spans. Nearby width changes
                # and original end vertices may need an off-centre sample.
                spans = sorted(pairwise(path), key=lambda ab: -math.dist(*ab))
                found = None
                for a, b in spans:
                    for f in (0.5, 0.4, 0.6, 0.3, 0.7, 0.2, 0.8):
                        x = round(a[0] + (b[0] - a[0]) * f, 6)
                        y = round(a[1] + (b[1] - a[1]) * f, 6)
                        if self.cross_section(layer, (x, y)) is not None:
                            found = (x, y)
                            break
                    if found:
                        break
                if found:
                    sites.append(Site(f"T{len(sites) + 1:02}", "trace", layer, found, path))
                else:
                    notes.append(f"L{layer} {path[0]} 附近没有可隔离截面，未计入")
        for n, v in enumerate(self.vias, 1):
            sites.append(Site(f"V{n:02}", "via", 12, tuple(v["xy"])))
        return sites, notes

    def fixed(self, plan: dict):
        """Bind an externally specified set of physical sites, including after an ECO."""
        require(
            isinstance(plan, dict)
            and plan.get("schema") == "probesplit.sites/1"
            and plan.get("net") == self.net
            and isinstance(plan.get("sites"), list),
            "故障清单的格式或网络不符",
        )
        paths = {layer: self.paths(layer) for layer in LAYERS}
        sites = []
        for spec in plan["sites"]:
            require(
                isinstance(spec, dict)
                and point(spec.get("xy"))
                and text(spec.get("key"))
                and spec.get("kind") in ("trace", "via"),
                "故障清单条目错误",
            )
            p = tuple(spec["xy"])
            layer = spec.get("layer")
            if spec["kind"] == "via":
                require(
                    code(layer, 12) and sum(math.dist(v["xy"], p) < EPS for v in self.vias) == 1,
                    f"找不到指定的过孔 {p}",
                )
                sites.append(Site(spec["key"], "via", layer, p))
            else:
                require(code(layer, *LAYERS), "指定截面层错误")
                hit = [path for path in paths[layer] if LineString(path).distance(Point(p)) < EPS]
                require(len(hit) == 1, f"指定截面不在唯一的裸露走线上 {p}")
                sites.append(Site(spec["key"], "trace", layer, p, hit[0]))
        return sites, []

    def build(self, plan: dict | None = None) -> Topology:
        sites, notes = self.automatic() if plan is None else self.fixed(plan)
        require(0 < len(sites) <= 512, "当前网络没有可用假设或超过 512 个截面")
        require(
            len({s.key for s in sites} | {"OK"}) == len(sites) + 1, "故障标识重复或使用保留字 OK"
        )
        slits = defaultdict(list)
        ends = {}
        via_site = {}
        for site in sites:
            if site.kind == "via":
                v = next(v for v in self.vias if math.dist(site.xy, v["xy"]) < EPS)
                require(v["id"] not in via_site, "同一过孔重复指定")
                via_site[v["id"]] = site
                continue
            result = self.cross_section(site.layer, site.xy)
            if result is None:
                raise ProbeError(f"{site.key} 不是可单独切断的安全截面")
            slit, a, b = result
            require(
                not any(slit.distance(other) < EPS for other in slits[site.layer]), "指定截面过近"
            )
            slits[site.layer].append(slit)
            ends[site.key] = (site.layer, a, b)

        parent = []
        pieces = defaultdict(list)
        for l in LAYERS:
            copper = self.metals[l].difference(covered(slits, l), grid_size=GRID)
            for polygon in get_parts(copper):
                if polygon.is_empty:
                    continue
                require(polygon.geom_type == "Polygon" and polygon.is_valid, "无法分解层内铜区")
                pieces[l].append((polygon, len(parent)))
                parent.append(len(parent))

        def find(i):
            while parent[i] != i:
                parent[i] = parent[parent[i]]
                i = parent[i]
            return i

        def join(upper, lower):
            parent[find(upper)] = find(lower)

        def at(layer, where):
            hit = [i for shape, i in pieces[layer] if shape.covers(Point(where))]
            require(len(hit) == 1, f"铜区边界不确定 L{layer} {where}")
            return hit[0]

        bridges = {}
        for via in self.vias:
            pair = (at(1, via["xy"]), at(2, via["xy"]))
            if via["id"] in via_site:
                bridges[via_site[via["id"]].key] = pair
            else:
                join(*pair)
        raw_terminals = {}
        blocked = {}
        for p in self.pads:
            nodes = [at(l, p["xy"]) for l in faces(p)]
            if len(nodes) == 2:
                join(*nodes)
            raw_terminals[p["label"]] = nodes[0]
            if p["label"] not in self.contacts:
                blocked[p["label"]] = access_reason(p) or "建议落针区被其他钻孔占用"
        remap = {root: n for n, root in enumerate(sorted({find(i) for i in range(len(parent))}))}

        def mapped(i):
            return remap[find(i)]

        regions = {l: [(g, mapped(i)) for g, i in pieces[l]] for l in LAYERS}
        edges = []
        for s in sites:
            if s.kind == "via":
                a, b = bridges[s.key]
            else:
                layer, first, last = ends[s.key]
                a, b = at(layer, first), at(layer, last)
            edges.append((mapped(a), mapped(b)))
        terminals = {label: mapped(i) for label, i in raw_terminals.items()}
        require(len(terminals) - len(blocked) >= 2, "可触达焊盘不足两个")
        return Topology(self.net, sites, len(remap), edges, terminals, blocked, regions, notes)
