"""Independent single-open audit from drilled polygon unions, without JS connectivity."""

from __future__ import annotations

import math
from collections import defaultdict
from itertools import combinations

from shapely import LineString, Point, Polygon, get_parts, union_all

from probesplit.board import require
from probesplit.cam import ring_points
from tools.gap_score import layers_by_net, polygon

SHIFTS = (-0.005, 0.005)
GAP = 0.120


def slot(site, grow):
    """The copper is intersected with a gap perpendicular to the straight centreline."""
    a, b = site["a"], site["b"]
    length = math.dist(a, b)
    dx, dy = (b[0] - a[0]) / length, (b[1] - a[1]) / length
    x, y = site["at"]
    # Cross both boundaries instead of sharing their floating-point edges.
    # This 10 pm overrun fits inside the 100 pm transverse guard. We check
    # the area actually removed against the full unpadded width below.
    arm = site["w"] / 2 + grow + 1e-8
    poly = Polygon(
        [
            (x + i * dx - j * dy, y + i * dy + j * dx)
            for i, j in ((-GAP / 2, -arm), (GAP / 2, -arm), (GAP / 2, arm), (-GAP / 2, arm))
        ]
    )
    line = LineString((a, b))
    require(
        line.distance(Point(x, y)) < 1e-8
        and abs(math.dist(site["left"], site["right"]) - GAP) < 1e-8
        and all(
            line.distance(Point(p)) < 1e-8 and abs(math.dist(site["at"], p) - GAP / 2) < 1e-8
            for p in (site["left"], site["right"])
        ),
        "候选缺口没有落在所述中心线上",
    )
    require(LineString(site["run"]).distance(Point(x, y)) < 1e-8, "代表点脱离检查区间")
    return poly


def labels_for(layers, tips, bridges, site, grow):
    """Split actual polygons and flood from terminal 0, crossing only intact holes."""
    lost = site["type"] == "via"
    segments = {}
    for face, original in layers.items():
        net = original
        if site["type"] == "track" and site["face"] == face:
            rectangle = slot(site, grow)
            require(rectangle.difference(net).area < 1e-8, "开口部分没有完整走线截面")
            net = net.difference(rectangle)
            require(
                abs(original.area - net.area - GAP * (site["w"] + 2 * grow)) < 1e-8,
                "挖去的铜面积不符",
            )
        segments.update(
            {(face, i): piece for i, piece in enumerate(get_parts(net)) if piece.area > 0}
        )

    def locate(face, xy):
        p = Point(xy)
        hits = [k for k, geom in segments.items() if k[0] == face and geom.contains(p)]
        require(len(hits) == 1, "接触点无法定位在单个铜区内")
        return hits[0]

    adjacency = defaultdict(set)
    omitted = 0
    for hole, via in bridges:
        if lost and via and math.dist(hole.a, site["at"]) < 0.0001:
            require(abs(site["bore"] - hole.width) < 0.0001, "过孔孔径不符")
            omitted += 1
            continue
        xy = ring_points(hole)[0]
        a, b = locate(1, xy), locate(2, xy)
        adjacency[a].add(b)
        adjacency[b].add(a)
    require(omitted == int(lost), "模拟未恰好去除指定过孔")
    contacts = [locate(face, xy) for face, xy in tips]
    parts = {}
    for start in contacts:
        if start in parts:
            continue
        index = len(set(parts.values()))
        todo = [start]
        while todo:
            point = todo.pop()
            if point in parts:
                continue
            parts[point] = index
            todo.extend(adjacency[point] - parts.keys())
    require(len(set(parts.values())) <= 2, "独立几何产生多于两个端点组")
    return "".join(str(parts[c]) for c in contacts)


def geometries(art, design, tips, board):
    """Assemble two independent shapes per net. Assign plated slots from their annulus."""
    material = {}
    for grow in SHIFTS:
        regions = layers_by_net(art, design, tips, grow)
        metal = defaultdict(dict)
        bridges = defaultdict(list)
        for (net, face), geom in regions.items():
            metal[net][face] = geom
        for h in art.holes:
            p = Point(ring_points(h)[0])
            on = [
                name
                for name, pieces in metal.items()
                if len(pieces) == 2 and all(shape.contains(p) for shape in pieces.values())
            ]
            require(len(on) == 1, "不能确定钻孔所属网络")
            via = any(
                math.dist(h.a, v["xy"]) <= 0.003 and h.a == h.b and v["net"] == on[0]
                for v in board["vias"]
            )
            bridges[on[0]].append((h, via))
        material[grow] = (metal, bridges)
    return material


def check_model(data, labels, design, tips, material):
    name = data["net"]
    names = [labels[i] for i in data["pins"]]
    require(set(names) == {k for k, v in design.items() if v == name}, "端点复核缺失或错网")
    contacts = [tips[p] for p in names]
    mx = data["matrix"]
    require(data["gap"] == GAP and len(contacts) == len(mx["terminals"]), "缺口设置或端点数不符")
    require(list(map(tuple, mx["tests"])) == list(combinations(mx["terminals"], 2)), "测试对遗漏")
    require(
        [s["key"] for s in data["candidates"]] == mx["hypotheses"]
        and len(set(mx["hypotheses"])) == len(mx["hypotheses"]),
        "假设编号错误",
    )
    verified = {}
    for site in data["candidates"]:
        observations = set()
        for shift, (layers, holes) in material.items():
            require(data["via"] == sum(via for _, via in holes[name]), "没有覆盖原图的过孔")
            observations.add(labels_for(layers[name], contacts, holes[name], site, shift))
        require(observations == {site["bits"]}, f"独立几何通断不符 {name} {site['key']}")
        bits = observations.pop()
        sig = "".join("1" if a == b else "0" for a, b in combinations(bits, 2))
        require(sig == mx["signature"][site["key"]], "通断表与几何不一致")
        verified[site["key"]] = sig
    require(len(verified) == 1 + data["tracks"] + data["via"], "候选数不符")
    require(data["raw"] >= data["merged"] >= len(data["excluded"]), "归并或排除统计有误")
    return names, verified


def copper(art):
    # Include added copper. These layers are not grouped by the design net.
    return {
        (face, grow): union_all([polygon(m, grow) for m in marks]).difference(
            union_all([polygon(h, -grow) for h in art.holes])
        )
        for face, marks in art.layers.items()
        for grow in (*SHIFTS, 0)
    }


def check_losses(model, regions, audit):
    tracks = {s["key"]: s for s in model["candidates"] if s["type"] == "track"}
    require([r["key"] for r in audit["missing"]] == list(tracks), "中心线核对不全")
    changes = []
    for record in audit["missing"]:
        t = tracks[record["key"]]
        line = LineString(t["run"])
        p, side = Point(t["at"]), t["face"]
        state = (
            "present"
            if regions[side, -0.005].contains(p)
            else "uncertain"
            if regions[side, 0.005].contains(p)
            else "absent"
        )
        require(record["at"] == state, "代表点剩余铜判断有误")
        lengths = {}
        for label, grow in (("lost", 0), ("sure", 0.005), ("possible", -0.005)):
            missing = line.difference(regions[side, grow])
            expected = sum(i["length"] for i in record[label])
            require(abs(missing.length - expected) < 0.000025, "沿检查区间缺失的铜长度不符")
            spans = []
            for part in record[label]:
                segment = LineString((part["a"], part["b"]))
                start, end = [line.project(Point(part[k])) for k in ("a", "b")]
                require(
                    abs(segment.length - part["length"]) < 1e-8
                    and start < end
                    and (not spans or spans[-1][1] < start)
                    and segment.interpolate(0.5, normalized=True).distance(Point(part["middle"]))
                    < 1e-8
                    and segment.difference(missing.buffer(0.000025)).length < 1e-8,
                    "轴向缺口端点偏离",
                )
                spans.append((start, end))
            lengths[label] = round(expected, 7)
        require(lengths["sure"] <= lengths["lost"] <= lengths["possible"], "铜区扰动的区间顺序颠倒")
        if lengths["lost"]:
            changes.append(
                {
                    "key": t["key"],
                    "face": side,
                    "marked_mm": [round(v, 7) for v in t["at"]],
                    "mark_state": state,
                    "first_gap_middle_mm": [round(v, 7) for v in record["lost"][0]["middle"]],
                    "centreline_missing_mm": lengths,
                }
            )
    return changes
