"""Measure SplitLab coupons from the plotted metal before reading the experiment log.

Restricted to a single published fixture. No general import, macro execution or
extraction. The observer does not use schematic net names to infer connections.
"""

from __future__ import annotations

import math
import zipfile
from datetime import datetime
from hashlib import sha256
from itertools import combinations
from pathlib import Path

from probesplit.audit_input import VIA
from probesplit.board import read_json, require, save_json
from probesplit.cam_input import (
    MASK_NAMES,
    NAMES,
    Artwork,
    parse_holes,
    parse_layer,
    parse_mask,
    parse_probes,
    read_members,
)
from tools.fab_samples import pack
from tools.plot_regions import conductor_labels

ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT / "examples/blind"
TOP, BOTTOM, DRILL, PROBE = NAMES
OUTLINE = "Gerber_BoardOutlineLayer.GKO"
PASTE = ("Gerber_TopPasteMaskLayer.GTP", "Gerber_BottomPasteMaskLayer.GBP")
BASE = {TOP, BOTTOM, PROBE, OUTLINE, *MASK_NAMES, *PASTE}
FULL = BASE | {DRILL, VIA}
EXTRA = {
    "Gerber_TopSilkscreenLayer.GTO",
    "Gerber_BottomSilkscreenLayer.GBO",
    "Gerber_DrillDrawingLayer.GDD",
    "PCB下单必读.txt",
}
KEYS = tuple(f"B{i:02d}" for i in range(1, 45))


def sha(data):
    return sha256(data).hexdigest()


def clocks(files):
    """Report wall clocks verbatim. Equality alone never proves shared provenance."""
    common = set()
    observed = {}
    for name in sorted(set(files) - {PROBE}):
        lines = files[name].decode("utf-8-sig").splitlines()
        if name in (VIA, DRILL):
            moment = datetime.strptime(lines[2], ";EasyEDA Pro Client v4.1.148, %Y-%m-%d %H:%M:%S")
        else:
            common.add(tuple(lines[2:10]))
            moment = datetime.strptime(lines[1], "G04 EasyEDA Pro v4.1.148, %Y-%m-%d %H:%M:%S*")
        observed[name] = moment.isoformat(" ", timespec="seconds")
    require(len(common) == 1, "公开样板的光绘配置不同")
    return observed


def members(path: Path, *, original=False):
    require(
        path.is_file() and not path.is_symlink() and path.stat().st_size < 1024 * 1024,
        "只读取一份小于 1 MiB 的样板 ZIP",
    )
    with zipfile.ZipFile(path) as archive:
        names = archive.namelist()
        chosen = FULL if DRILL in names else BASE
        allowed = chosen | EXTRA if original else chosen
        require(
            sorted(names) == sorted(allowed)
            and sum(e.file_size for e in archive.infolist()) < 1024 * 1024
            and archive.testzip() is None,
            "样板成员列表、大小或校验异常",
        )
    return read_members(path, sorted(chosen))


def archive_subset(source: Path, target: Path):
    """Preserve all electrical members, masks, paste and outline, byte-for-byte."""
    payloads = {}
    entries = {}
    for key in KEYS:
        path = source / (key + ".zip")
        files = members(path, original=True)
        log = read_json(source / (key + ".json"))
        require(
            log["sample"] == key
            and log["archive_sha256"] == sha(path.read_bytes())
            and sorted(log["members"]) == sorted(set(files) | EXTRA),
            "原始导出与记录不一致",
        )
        payloads[key] = pack(files)
        entries[key] = {
            **log,
            "layer_times": clocks(files),
            "preserved": {name: sha(raw) for name, raw in files.items()},
            "subset_sha256": sha(payloads[key]),
        }
    target.mkdir(parents=True, exist_ok=False)
    for key, data in payloads.items():
        with (target / (key + ".zip")).open("xb") as stream:
            stream.write(data)
    save_json(target / "origin.json", entries)


def _outline(text):
    edges = parse_layer(text)
    corners = [(0, 0), (0, 33.02), (60.96, 33.02), (60.96, 0)]
    require(
        [m.a for m in edges] == corners
        and [m.b for m in edges] == corners[1:] + corners[:1]
        and all(m.kind == "line" and m.width == 0.1016 for m in edges),
        "板框与样板不符",
    )


def artwork(files):
    """Read all marks. Reject lost drill data even if a matching via flash remains."""
    require(set(files) in (BASE, FULL), "光绘文件不全")
    s = {key: buf.decode("utf-8-sig") for key, buf in files.items()}
    _outline(s[OUTLINE])
    require(
        all(not parse_layer(s[name], allow_empty=True) for name in PASTE),
        "练习板钢网不应有开口",
    )
    holes = []
    if DRILL in s:
        holes = parse_holes(s[DRILL])
        require(
            len(holes) == 1 and holes[0].a == holes[0].b and parse_holes(s[VIA]) == holes,
            "总钻孔和过孔分表必须是同一个圆孔",
        )
    pins = parse_probes(s[PROBE], strict_duplicates=True)
    layers = {face: parse_layer(s[name]) for face, name in enumerate((TOP, BOTTOM), 1)}
    masks = {face: parse_mask(s[name]) for face, name in enumerate(MASK_NAMES, 1)}
    require(
        9 <= len(pins) <= 12
        and len({p.name for p in pins}) == len(pins)
        and sum(not p.test for p in pins) == 9
        and all(not p.through and (not p.test or p.face == 1) for p in pins),
        "样板只含九个贴片端点和最多三个顶面测试点",
    )
    for face, marks in layers.items():
        require(
            len(marks) <= 32
            and all(m.kind in ("line", "C") for m in marks)
            and all(m.kind == "C" for m in masks[face]),
            "仅接受圆焊盘和直线样板",
        )
        flashes = [m for m in marks if m.kind == "C"]
        windows = list(masks[face])
        for p in (p for p in pins if p.face == face):
            for options, width in (
                (flashes, 0.8 if p.test else 1.4224),
                (windows, 0.9 if p.test else 1.524),
            ):
                hits = [m for m in options if math.dist(p.xy, m.a) <= 0.00001]
                require(len(hits) == 1 and hits[0].width == width, "焊盘与开窗未逐点配准")
                options.remove(hits[0])
        require(
            not windows
            and len(flashes) == len(holes)
            and (not holes or (flashes[0].a == holes[0].a and flashes[0].width == 0.6604)),
            "孔环与钻孔未逐个对应，或出现额外开窗",
        )
    return Artwork(layers, holes, pins, {n: sha(v) for n, v in files.items()}, masks)


def readings(art, pitch=None):
    groups = {p.name: label for p, label in conductor_labels(art, pitch).items()}
    return {a + "|" + b: int(groups[a] == groups[b]) for a, b in combinations(sorted(groups), 2)}


def measure(files):
    art = artwork(files)
    bits = readings(art)
    for pitch in (10, 20):
        require(readings(art, pitch) == bits, f"矢量和 {pitch} µm 网格不一致")
    return bits


def observe(folder: Path):
    require(
        {p.name for p in folder.iterdir()} == {"origin.json", *(key + ".zip" for key in KEYS)},
        "公开样本不齐或夹带未登记文件",
    )
    return {
        "schema": "splitlab.blind-observations/1",
        "metrology": ["polygon", "10um", "20um"],
        "pairs": {key: measure(members(folder / (key + ".zip"))) for key in KEYS},
    }
