"""Read as-exported SplitLab copper, without any fault model or digital cuts.

The reader receives plots and flying-probe positions only. It uses no experiment
IDs, fault keys, expected signatures, DRC results, board snapshot or edits.
This intentionally narrow reader requires nine circular SMD lands, optionally
one PS1 test point and at most one plated via. It is not a CAM importer.
"""

from __future__ import annotations

import argparse
import hashlib
import math
import zipfile
from itertools import combinations
from pathlib import Path

from shapely import LineString, Point, union_all

from probesplit.board import read_json, require, save_json
from probesplit.cam import Grid, raster_labels, ring_points
from probesplit.cam_input import (
    NAMES,
    Artwork,
    parse_holes,
    parse_layer,
    parse_probes,
    read_members,
)

ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT / "examples" / "omissions"
IDS = tuple(f"M{i:02d}" for i in range(1, 21))
TOP, BOTTOM, DRILL, PROBE = NAMES


def sha(raw):
    return hashlib.sha256(raw).hexdigest()


def pack(archives: Path, target: Path, ids=IDS):
    """Preserve the exact relevant bytes. Never extract archive paths."""
    target.mkdir(parents=True, exist_ok=False)
    manifest = {}
    for ident in ids:
        log = read_json(archives / f"{ident}.json")
        packet = archives / f"{ident}.zip"
        require(packet.stat().st_size < 1024 * 1024, "样板制造包超出上限")
        require(
            log["sample"] == ident and sha(packet.read_bytes()) == log["archive_sha256"],
            "原始归档摘要或编号不符",
        )
        with zipfile.ZipFile(packet) as z:
            names = z.namelist()
            require(
                sorted(names) == log["members"] and len(names) == len(set(names)),
                "原始归档成员有异",
            )
        drills = {n for n in names if n.lower().endswith(".drl")}
        vias = log["observed"]["vias"]
        require(
            vias in (0, 1) and drills == ({DRILL, "Drill_PTH_Through_Via.DRL"} if vias else set()),
            "过孔数和钻孔文件列表不符",
        )
        files = read_members(packet, NAMES if vias else (TOP, BOTTOM, PROBE))
        dest = target / ident
        dest.mkdir()
        for name, raw in files.items():
            with (dest / name).open("xb") as stream:
                stream.write(raw)
        manifest[ident] = {**log, "preserved": {n: sha(buf) for n, buf in files.items()}}
    save_json(target / "origin.json", manifest)


def read_sample(folder: Path):
    # The all-SMD zero-via case has no DRL at all. Reject a missing drill
    # whenever a non-land flash is present, including an annular via pad.
    has_drill = (folder / DRILL).exists()
    files = read_members(folder, NAMES if has_drill else (TOP, BOTTOM, PROBE))
    require({p.name for p in folder.iterdir()} == set(files), "样板目录不是约定的制造文件子集")
    texts = {n: b.decode("utf-8-sig") for n, b in files.items()}
    pins = parse_probes(texts[PROBE])
    tests = [p for p in pins if p.test]
    lands = [p for p in pins if not p.test]
    require(
        len(lands) == len({p.name for p in lands}) == 9
        and all(not p.through and p.name.endswith("_1") for p in lands)
        and (
            not tests or (len(tests) == 1 and tests[0].name == "TPJLC_PS1" and tests[0].face == 1)
        ),
        "只接受本试验的九个单针贴片焊盘和可选 PS1",
    )
    layers = {i: parse_layer(texts[name]) for i, name in enumerate((TOP, BOTTOM), 1)}
    holes = parse_holes(texts[DRILL]) if has_drill else []
    require(not holes or (len(holes) == 1 and holes[0].a == holes[0].b), "样板最多一个金属化圆孔")
    for face, marks in layers.items():
        require(
            len(marks) <= 24 and all(m.kind in ("C", "line") for m in marks), "仅支持圆点和直线"
        )
        flashes = [m for m in marks if m.kind == "C"]
        for pin in sorted((p for p in pins if p.face == face), key=lambda p: p.name):
            hits = [
                m
                for m in flashes
                if math.dist(m.a, pin.xy) < 0.001
                and math.isclose(m.width, 0.8 if pin.test else 1.4224)
            ]
            require(len(hits) == 1, "焊盘必须逐个对应到本面正片")
            flashes.remove(hits[0])
        require(len(flashes) == len(holes), "额外闪绘与钻孔数不符")
        if holes:
            require(
                flashes[0].a == holes[0].a and flashes[0].width >= holes[0].width + 0.12,
                "孔和孔环不符",
            )
    return Artwork(layers, holes, pins, {k: sha(v) for k, v in files.items()})


def layer_components(art, pitch):
    """Classify the same sample points using polygons or grid row runs."""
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
        via = {classes[p] for p in rings}
        require(len(via) == len(art.holes), "同一孔环的采样点分属不同铜区")
        # Only the drilled, verified annulus can join faces on this coupon.
        for p in art.pins:
            if p.face == face:
                c = classes[p.xy]
                yield (
                    ("@PS1" if p.test else p.name.replace("_", ".")),
                    ("via" if c in via else (face, c)),
                )


def matrix(art, pitch=None):
    parts = dict(layer_components(art, pitch))
    return {
        "|".join(pair): int(parts[pair[0]] == parts[pair[1]])
        for pair in combinations(sorted(parts), 2)
    }


def observe(art):
    bits = matrix(art)
    for pitch in (10, 20):
        require(matrix(art, pitch) == bits, f"矢量和 {pitch} µm 栅格不一致")
    return bits


def record(folder: Path, ids=IDS):
    # The identity is a join key only. There is no truth file in this step.
    readings = {ident: observe(read_sample(folder / ident)) for ident in ids}
    return {
        "schema": "splitlab.observations/1",
        "method": ["polygon", "10um", "20um"],
        "bits": readings,
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--samples", type=Path, default=DATA)
    parser.add_argument(
        "--pack", type=Path, help="从原生实验目录收集子集，--samples 必须指定新目录"
    )
    parser.add_argument("--out", type=Path, required=True)
    args = parser.parse_args()
    if args.pack:
        pack(args.pack, args.samples)
    result = record(args.samples)
    save_json(args.out, result)
    print(
        f"{len(result['bits'])} 板，{sum(map(len, result['bits'].values()))} 对焊盘，矢量和两种栅格一致"
    )


if __name__ == "__main__":
    main()
