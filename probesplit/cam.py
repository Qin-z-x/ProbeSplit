"""An independent, finite-resolution witness from copper, drill and probe exports.

The board contributes only registration checks, the requested pad names, the
fault locations and expected results.  Neither snapshot copper nor its graph
can create paths in the reference image.
"""

from __future__ import annotations

import math
from bisect import bisect_right
from collections import defaultdict
from itertools import combinations

import numpy as np

from .board import require
from .cam_input import Artwork, Mark
from .copper import Site, pad_drill
from .decision import Study

MATCH = 0.003  # mm, for correspondence of exported coordinates only


def close(a, b):
    return math.dist(a, b) <= MATCH


def rectangular_bounds(mark: Mark):
    return (
        (min(mark.a[0], mark.b[0]) - mark.width / 2, min(mark.a[1], mark.b[1]) - mark.height / 2),
        (max(mark.a[0], mark.b[0]) + mark.width / 2, max(mark.a[1], mark.b[1]) + mark.height / 2),
    )


class Grid:
    """Pixel centres are sampled at a fixed mm lattice, never snapped to artwork."""

    @staticmethod
    def bounds(cam: Artwork, pitch_um: int):
        """Size a grid before allocating any arrays. Never loosen the pixel budget."""
        require(type(pitch_um) is int and 10 <= pitch_um <= 40, "复算间距须为 10–40 整数微米")
        pitch = pitch_um / 1000
        bbox = [rectangular_bounds(m) for group in (*cam.layers.values(), cam.holes) for m in group]
        require(bbox, "没有可核对的制造图元")
        low = [math.floor(min(a[k] for a, _ in bbox) / pitch) - 4 for k in (0, 1)]
        w, h = [math.ceil(max(b[k] for _, b in bbox) / pitch) + 5 - low[k] for k in (0, 1)]
        if h * w <= 28_000_000 and 10 <= min(w, h) <= max(w, h) <= 16000:
            return low, (h, w)
        return None

    def __init__(self, cam: Artwork, pitch_um: int):
        bounds = self.bounds(cam, pitch_um)
        require(bounds is not None, "制造图栅格过大或几何异常，尝试增大 --pitch-um")
        self.low, self.shape = bounds
        self.pitch = pitch_um / 1000
        self.metal = {}
        self.visits = 0
        for side, marks in cam.layers.items():
            img = np.zeros(self.shape, dtype=bool)
            for m in marks:
                self.paint(img, m, True)
            for hole in cam.holes:
                self.paint(img, hole, False)
            self.metal[side] = img

    def pixel(self, p):
        x, y = (
            round(coord / self.pitch) - origin for origin, coord in zip(self.low, p, strict=True)
        )
        require(0 <= y < self.shape[0] and 0 <= x < self.shape[1], "核对坐标在制造图之外")
        return int(x), int(y)

    def window(self, a, b):
        x0, y0 = self.pixel(a)
        x1, y1 = self.pixel(b)
        x0 = max(0, x0 - 2)
        y0 = max(0, y0 - 2)
        x1 = min(self.shape[1], x1 + 3)
        y1 = min(self.shape[0], y1 + 3)
        self.visits += (x1 - x0) * (y1 - y0)
        require(self.visits <= 240_000_000, "制造图重叠过多，缩小范围后再复算")
        step = max(1, 400000 // (x1 - x0))
        x = self.pitch * (np.arange(x0, x1) + self.low[0])
        for i in range(y0, y1, step):
            j = min(y1, i + step)
            y = self.pitch * (np.arange(i, j) + self.low[1])
            yield (slice(i, j), slice(x0, x1)), x[None, :], y[:, None]

    def paint(self, img, mark, value):
        ax, ay = mark.a
        bx, by = mark.b
        w, h = mark.width, mark.height
        if mark.kind == "O":
            sx, sy = max(w - h, 0) / 2, max(h - w, 0) / 2
            ax, bx = ax - sx, bx + sx
            ay, by = ay - sy, by + sy
        dx, dy = bx - ax, by - ay
        square = dx * dx + dy * dy
        radius2 = (min(w, h) / 2) ** 2
        for area, x, y in self.window(*rectangular_bounds(mark)):
            if mark.kind == "R":
                inside = (np.abs(x - ax) <= w / 2) & (np.abs(y - ay) <= h / 2)
            elif not square:
                inside = ((x - ax) ** 2 + (y - ay) ** 2) <= radius2
            else:
                k = np.clip(((x - ax) * dx + (y - ay) * dy) / square, 0.0, 1.0)
                inside = ((x - ax - k * dx) ** 2 + (y - ay - k * dy) ** 2) <= radius2
            img[area][inside] = value

    def erase(self, marks: list[Mark], site: Site):
        qx, qy = site.xy
        directions = []
        for mark in marks:
            if mark.kind != "line" or mark.a == mark.b:
                continue
            dx, dy = mark.b[0] - mark.a[0], mark.b[1] - mark.a[1]
            length = math.hypot(dx, dy)
            u, v = dx / length, dy / length
            rx, ry = qx - mark.a[0], qy - mark.a[1]
            if abs(rx * v - ry * u) <= MATCH and -MATCH <= rx * u + ry * v <= length + MATCH:
                directions.append((mark.width, u, v))
        require(directions, f"光绘未找到 {site.key} 所在直线")
        width, u, v = max(directions)
        require(
            all(abs(u * b - v * a) < 0.01 for _, a, b in directions),
            "光绘截面处存在不同方向的交叉线",
        )
        half = self.pitch * 1.15
        across = width / 2 + self.pitch * 1.6
        reach = half + across
        img = self.metal[site.layer].copy()
        require(img[self.pixel(site.xy)[::-1]], f"制造图 {site.key} 没有目标铜")
        for area, x, y in self.window((qx - reach, qy - reach), (qx + reach, qy + reach)):
            along = (x - qx) * u + (y - qy) * v
            normal = (x - qx) * v - (y - qy) * u
            img[area][(np.abs(along) <= half) & (np.abs(normal) <= across)] = False
        return img


class Regions:
    def __init__(self):
        self.parent = []

    def new(self):
        n = len(self.parent)
        self.parent.append(n)
        return n

    def root(self, n):
        while self.parent[n] != n:
            self.parent[n] = self.parent[self.parent[n]]
            n = self.parent[n]
        return n

    def link(self, a, b):
        ra, rb = self.root(a), self.root(b)
        if ra != rb:
            self.parent[max(ra, rb)] = min(ra, rb)


def raster_labels(img, points):
    """Four-connected component IDs at requested pixels by row runs, not geometry."""
    pending = defaultdict(set)
    for x, y in points:
        pending[y].add(x)
    labels = {}
    uf = Regions()
    require(not img[:, 0].any() and not img[:, -1].any(), "没有可用图像边距")
    prev = []
    for y, row in enumerate(img):
        edges = np.flatnonzero(row[1:] != row[:-1]) + 1
        if not edges.size:
            require(y not in pending, "探点或孔环处无铜")
            prev = []
            continue
        left = edges[::2].tolist()
        right = edges[1::2].tolist()
        runs = []
        cursor = 0
        for x0, x1 in zip(left, right, strict=True):
            ident = uf.new()
            while cursor < len(prev) and prev[cursor][1] <= x0:
                cursor += 1
            j = cursor
            while j < len(prev) and prev[j][0] < x1:
                uf.link(ident, prev[j][2])
                j += 1
            runs.append((x0, x1, ident))
        for x in pending.get(y, ()):
            pos = bisect_right(left, x) - 1
            require(pos >= 0 and x < right[pos], f"制造图探点或孔环处无铜，像素 ({x}, {y})")
            labels[x, y] = runs[pos][2]
        prev = runs
    require(len(labels) == len(set(points)), "制造图采样位置未全部回读")
    return {p: uf.root(k) for p, k in labels.items()}


def ring_points(hole: Mark):
    # At least 40 um of annulus at four witness positions. For a slot, sample
    # at the two ends and on both sides of its centre.
    x, y = hole.a
    z, t = hole.b
    radius = hole.width / 2 + 0.04
    d = math.hypot(z - x, t - y)
    dx, dy = ((z - x) * radius / d, (t - y) * radius / d) if d else (radius, 0.0)
    cx, cy = (x + z) / 2, (y + t) / 2
    return [(x - dx, y - dy), (z + dx, t + dy), (cx - dy, cy + dx), (cx + dy, cy - dx)]


def contacts(cam, board, study):
    by_label = {p["label"]: p for p in board["pads"]}
    selected = [by_label[label] for label in study.labels]
    require(all(p["net"] == study.topo.net for p in selected), "焊盘与待核网络不符")
    return registered_tips(cam, selected)


def registered_tips(cam, selected):
    """Match physical pins and plated drills independent of a fault model."""
    spots = {}
    used = set()
    used_drills = set()
    for pad in selected:
        label = pad["label"]
        # The exported bottom TEST records use TPJLC2, unlike TPJLC for the
        # top. Require type, face, net and coordinate as well as the full name.
        ref = pad["ref"] or ("TPJLC2" if pad["layer"] == 2 else "TPJLC")
        name = ref + "_" + pad["pin"]
        matched = [
            pin
            for pin in cam.pins
            if pin.name == name
            and pin.net == pad["net"]
            and pin.through == (pad["layer"] == 12)
            and pin.test == (pad["kind"] == 1)
            and (pin.through or pin.face == pad["layer"])
            and close(pin.xy, pad["xy"])
        ]
        require(len(matched) == 1 and matched[0] not in used, f"无法与飞针表一一对齐 {label}")
        p = matched[0]
        used.add(p)
        if p.through:
            a, b, d = pad_drill(pad)
            through = [
                q
                for q in cam.holes
                if (q.a == q.b) == (a == b)
                and abs(d - q.width) <= MATCH
                and ((close(a, q.a) and close(b, q.b)) or (close(a, q.b) and close(b, q.a)))
            ]
            require(
                len(through) == 1 and through[0] not in used_drills,
                f"制造图通孔或槽孔的位置、方向或直径与快照不符 {label}",
            )
            used_drills.add(through[0])
            xy = ring_points(through[0])[0]
        else:
            xy = p.xy
        spots[label] = (p.face, xy)
    return spots


def validate_registration(cam, board):
    """Check all flashed centres and drilled through connections before comparing."""
    for side in (1, 2):
        actual = [m.a for m in cam.layers[side] if m.kind != "line"]
        wanted = [p["xy"] for p in board["pads"] if p["layer"] in (side, 12)]
        wanted.extend(v["xy"] for v in board["vias"])
        require(len(actual) == len(wanted) <= 2500, f"第 {side} 层光绘与快照闪绘数量不符或过多")
        for coord in wanted:
            hit = [i for i, q in enumerate(actual) if close(coord, q)]
            require(len(hit) == 1, f"第 {side} 层光绘焊盘与快照位置不对应")
            actual.pop(hit[0])
    plated = sum(1 for p in board["pads"] if p["layer"] == 12) + len(board["vias"])
    require(len(cam.holes) == plated, "钻孔数量与工程不符")
    for v in board["vias"]:
        require(
            sum(
                1
                for h in cam.holes
                if h.a == h.b and close(v["xy"], h.a) and abs(v["drill"] - h.width) <= MATCH
            )
            == 1,
            "过孔与 PTH 钻孔表不符",
        )


def compare_cam(cam: Artwork, board: dict, study: Study, pitch_um: int = 20):
    validate_registration(cam, board)
    require(len(study.keys) <= 101, "复算每网最多支持 100 个故障截面")
    tips = contacts(cam, board, study)
    grid = Grid(cam, pitch_um)
    targets = {k: (layer, grid.pixel(point)) for k, (layer, point) in tips.items()}
    rings = [[grid.pixel(p) for p in ring_points(hole)] for hole in cam.holes]
    samples = {
        side: [p for ring in rings for p in ring]
        + [xy for layer, xy in targets.values() if layer == side]
        for side in (1, 2)
    }
    intact = {side: raster_labels(grid.metal[side], samples[side]) for side in (1, 2)}

    def circuit(cut):
        opened = None
        labels = intact.copy()
        if cut and cut.kind == "via":
            matches = [i for i, h in enumerate(cam.holes) if h.a == h.b and close(cut.xy, h.a)]
            require(len(matches) == 1, "需断开的孔未出现在制造文件中")
            opened = matches[0]
        elif cut:
            img = grid.erase(cam.layers[cut.layer], cut)
            labels[cut.layer] = raster_labels(img, samples[cut.layer])
        uf = Regions()
        nodes = {}

        def region(layer, pixel):
            key = (layer, labels[layer][pixel])
            if key not in nodes:
                nodes[key] = uf.new()
            return nodes[key]

        for i, ring in enumerate(rings):
            sides = []
            for layer in (1, 2):
                around = {region(layer, p) for p in ring}
                require(len(around) == 1, "孔周铜环不连通，停止简化钻孔检查")
                sides.append(around.pop())
            if opened != i:
                uf.link(*sides)
        values = {label: uf.root(region(*ref)) for label, ref in targets.items()}
        return "".join(
            "1" if values[a] == values[b] else "0" for a, b in combinations(study.labels, 2)
        )

    observed = {}
    expected = study.summary()["signature"]
    for site in (None, *study.topo.sites):
        key = "OK" if site is None else site.key
        value = circuit(site)
        observed[key] = value
        require(
            value == expected[key],
            f"制造图复算不一致 · {study.topo.net} / {key} / {pitch_um} µm · 光绘 {value[:90]} · 预期 {expected[key][:90]}",
        )
    return {
        "net": study.topo.net,
        "pitch_um": pitch_um,
        "shape_yx": grid.shape,
        "terminals": study.labels,
        "checked_bits": sum(map(len, observed.values())),
        "vector_match": True,
        "signature": observed,
        "registered_holes": len(rings),
        "from_members": cam.checksums,
    }
