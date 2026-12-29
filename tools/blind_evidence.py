"""Join blind copper readings to the predeclared SplitLab variants and hard controls."""

from __future__ import annotations

import math
import tempfile
from collections import Counter
from itertools import combinations, pairwise
from pathlib import Path

from shapely import LineString, Point

from probesplit.board import load, read_json, require
from probesplit.bridge import digest
from probesplit.cam_input import NAMES
from tools.blind_cam import EXTRA, KEYS, artwork, clocks, members, sha
from tools.fab_samples import pack
from tools.native_blind import FIXED, LAYOUTS, SETTINGS, prepare_blind
from tools.native_cases import EX, MASTER
from tools.native_pairs import TRUNK

CONTACT = {"A": "A2_1", "B": "B2_1", "C": "C2_1", "D": "D2_1"}
TEST = {"E": "TPJLC_PS1", "F": "TPJLC_PS2", "G": "TPJLC_PS3"}
PINS = CONTACT | TEST
# Independent dimensions in mm, including actual 4:5 plot resolution for PS1.
SITES = {"E": (48.52448, 16.51), "F": (52.3494, 16.51), "G": (54.102, 18.796)}
CUTS = {"L": (43.7769, 16.51), "M": (51.308, 16.51), "R": (53.3908, 16.51), "S": (54.102, 17.653)}
SPLIT = {"OK": "", "L": "AB", "M": "ABE", "R": "ABEF", "V": "ABEFG", "S": "G"}


def log_check(path, record, key, files, source):
    native = record["observed"]
    layout, fault = SETTINGS[key]
    with tempfile.TemporaryDirectory(prefix="blind-") as tmp:
        board, settings, lines, vias = prepare_blind(key, Path(tmp) / "SplitLab")
        require(
            digest(board) == record["input_sha256"]
            and all(record[k] == v for k, v in settings.items()),
            "与临时重建的工程或设定不符",
        )
    require(
        record["sample"] == key
        and record["layout"] == layout
        and record["condition"] == fault
        and record["layer_times"] == clocks(files)
        and record["preserved"] == {n: sha(v) for n, v in files.items()}
        and record["source_preserved"] == source
        and len(bytes.fromhex(record["archive_sha256"])) == 32
        and record["subset_sha256"] == sha(path.read_bytes()) == sha(pack(files))
        and sorted(record["members"]) == sorted(set(files) | EXTRA),
        "样板身份或文件校验异常",
    )
    require(
        set(record["format"]) == {"epcb2", "esch2", "ecfg"}
        and all(
            item["error"] == item["warning"] == 0
            and item["info"] == 1
            and item["byCode"] == {"REF_UNVERIFIABLE": 1}
            for item in record["format"].values()
        ),
        "原生格式检查记录不符",
    )
    require(
        native["version"] == "4.1.148"
        and native["lines"] == lines
        and native["vias"] == vias == int(NAMES[2] in files),
        "原生图元数或客户端版本异常",
    )
    return native


def planned_lines(board, layout, fault):
    """Check the whole board against mm measurements, separate from the mil writer."""
    pairs = [(t["layer"], t["a"], t["b"]) for t in board["traces"] if t["id"] != TRUNK]
    path = [(33.782, 16.51), *(SITES[k] for k in layout if k != "G"), (54.102, 16.51)]
    if "G" in layout:
        path.append(SITES["G"])
    for a, b in pairwise(path):
        if fault in CUTS and LineString([a, b]).contains(Point(CUTS[fault])):
            x, y = CUTS[fault]
            # The intended edge clearance is 0.508 mm. Each round cap contributes r.
            step = (0.508 + 0.3048) / 2
            dx, dy = (0, step) if a[0] == b[0] else (step, 0)
            pairs.extend([(1, a, (x - dx, y - dy)), (1, (x + dx, y + dy), b)])
        else:
            pairs.append((1, a, b))
    return pairs


def geometry(art, board, layout, fault):
    def stroke(face, a, b, width):
        return face, *sorted(tuple(round(x, 5) for x in p) for p in (a, b)), width

    counts = Counter(stroke(f, a, b, 0.3048) for f, a, b in planned_lines(board, layout, fault))
    marks = [(f, m) for f, group in art.layers.items() for m in group]
    actual = Counter(stroke(f, m.a, m.b, m.width) for f, m in marks if m.kind == "line")
    require(counts == actual, "实际走线与毫米对照表不符")
    require(
        len(art.holes) == int(fault != "V")
        and all(h.a == (54.102, 16.51) and h.width == 0.3048 for h in art.holes),
        "孔位或孔径异常",
    )
    if fault in CUTS:
        centre = Point(CUTS[fault])
        distances = sorted(
            (Point(m.a) if m.kind == "C" else LineString([m.a, m.b])).distance(centre) - m.width / 2
            for f, m in marks
            if f == 1
        )
        require(
            all(abs(d - 0.254) < 1e-8 for d in distances[:2]) and distances[2] > 0.254,
            "断口两个圆头的实际净距或邻近铜皮异常",
        )
    labels = {p["ref"] + "_" + p["pin"]: (p["layer"], p["net"], p["xy"]) for p in board["pads"]}
    labels.update({TEST[k]: (1, "LINK", SITES[k]) for k in layout})
    require({p.name for p in art.pins} == set(labels), "端点名字与布局不符")
    clearances = []
    for p in art.pins:
        face, net, xy = labels[p.name]
        require(
            (p.face, p.net) == (face, net)
            and math.dist(xy, p.xy) < 0.00001
            and p.test == (p.name in TEST.values()),
            "飞针表与点位或网名不符",
        )
        # All flashes are circular. Measure the available radius at the actual
        # flying-probe coordinate, including rounding and hole exclusion.
        edges = []
        for group in (art.layers[p.face], art.masks[p.face]):
            (flash,) = [m for m in group if m.kind == "C" and math.dist(m.a, p.xy) < 0.00001]
            edges.append(flash.width / 2 - math.dist(flash.a, p.xy))
        edges += [math.dist(p.xy, h.a) - h.width / 2 for h in art.holes]
        clearances.append(min(edges))
    require(min(clearances) >= 0.205, "不能放下含偏移余量的接触圆")
    require(
        all(
            math.dist(p.xy, q.xy) > 0.410 for p, q in combinations(art.pins, 2) if p.face == q.face
        ),
        "同面两个演示接触圆存在碰撞",
    )
    return math.floor(min(clearances) * 1000 + 1e-8)


def verify_pairs(art, bits, native, layout, fault):
    """All same-net and cross-net pairs, then compare the inferred open to native DRC."""
    labels = {p.name: p.net for p in art.pins}
    left = {PINS[k] for k in SPLIT[fault]}
    expected = {}
    missing = set()
    for a, b in combinations(sorted(labels), 2):
        joined = labels[a] == labels[b] and ((a in left) == (b in left))
        expected[a + "|" + b] = int(joined)
        if labels[a] == labels[b] and not joined:
            missing.add(labels[a])
    require(expected == bits and all(type(v) is int for v in bits.values()), "端点通断与对照表不符")
    require(
        native["ratlines"] == len(missing)
        and native["nets"] == sorted(missing)
        and native["drc"] == ([{"name": "Connection Error", "nets": ["LINK"]}] if missing else []),
        "原生飞线或 DRC 与实际断开情况不符",
    )
    return {
        a + b: bits["|".join(sorted([PINS[a], PINS[b]]))]
        for a, b in combinations("ABCD" + layout, 2)
    }


def check(folder, observations):
    before = digest(MASTER)
    board = load(EX / "splitlab.json")
    log = read_json(folder / "origin.json")
    measured = observations["pairs"]
    require(
        before == board["source"]["project_sha256"]
        and set(KEYS) == set(log) == set(SETTINGS) == set(measured)
        and len({row["input_sha256"] for row in log.values()}) == len(KEYS)
        and len({row["archive_sha256"] for row in log.values()}) == len(KEYS),
        "数据来源或编号不符",
    )
    link = {layout: {} for layout in LAYOUTS}
    by_case = {}
    tally = Counter()
    for key in KEYS:
        layout, fault = SETTINGS[key]
        bits = measured[key]
        by_case[layout, fault] = bits
        path = folder / (key + ".zip")
        files = members(path)
        native = log_check(path, log[key], key, files, before)
        art = artwork(files)
        radius = geometry(art, board, layout, fault)
        local = verify_pairs(art, bits, native, layout, fault)
        link[layout][fault] = {"sample": key, "read": local, "radius_floor_um": radius}
        tally.update(
            boards=1,
            file_members=len(files),
            pins=len(art.pins),
            tests=len(layout),
            pairs=len(bits),
            link_pairs=len(local),
            gaps=int(fault in CUTS),
            drc_clean=int(not native["drc"]),
            ratlines=native["ratlines"],
        )
    for (layout, fault), bits in by_case.items():
        if not layout:
            continue
        reference = by_case["", fault if fault in FIXED else "OK"]
        require(
            len(reference) == 36 and all(bits[p] == v for p, v in reference.items()),
            "新增测点改变了旧端点的通断",
        )
        tally["spur_control_pairs" if fault == "S" else "matched_control_pairs"] += len(reference)
    require(before == digest(MASTER), "原始工程发生改变")
    mixed = [key for key in KEYS if len(set(log[key]["layer_times"].values())) != 1]
    return {"counts": dict(tally), "layouts": link, "cross_second": mixed}
