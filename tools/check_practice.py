"""Audit the original SplitLab16 exercise board, without inferring electrical tests."""

from __future__ import annotations

import argparse
import math
import zipfile
from itertools import combinations, pairwise
from pathlib import Path

from shapely import MultiLineString, Point

from probesplit.board import load, read_json, require, save_json
from probesplit.bridge import Bridge, digest, isolated
from probesplit.cam import registered_tips, validate_registration
from probesplit.cam_input import (
    MASK_NAMES,
    NAMES,
    parse_layer,
    read_artwork,
    read_members,
)
from probesplit.capture import extract, normalize
from probesplit.gerber import export_files
from probesplit.stencil import parse_paste
from tools.native_cases import CHECK, EX, verify_format
from tools.omission_cam import sha
from tools.plot_regions import conductor_labels
from tools.practice import HEIGHT, NAME, ROWS, SAMPLES, WIDTH, design

EVIDENCE = EX.parent / "evidence"
PROJECT = EX / NAME / f"{NAME}.eprj3"
SAVED = EX / "practice-cam"
SILK = ("Gerber_TopSilkscreenLayer.GTO", "Gerber_BottomSilkscreenLayer.GBO")
PASTE = ("Gerber_TopPasteMaskLayer.GTP", "Gerber_BottomPasteMaskLayer.GBP")
BORDER = "Gerber_BoardOutlineLayer.GKO"
MEMBERS = (*NAMES, *MASK_NAMES, *SILK, *PASTE, BORDER)
SIZE = (round(WIDTH * 0.0254, 6), round(HEIGHT * 0.0254, 6))
LETTERS = ("ABC", "AB", "ABCD", "ABCDE")
MATES = {"A": "X", "B": "Y", "C": "Z"}


def contact_id(p):
    return p.name.removeprefix("TPJLC_") if p.test else p.name.removesuffix("_1")


def read_sheet(path):
    """Read just the checked, fixed dialect. Never unpack a zip by member path."""
    files = read_members(path, MEMBERS)
    if path.is_dir():
        require({p.name for p in path.iterdir()} == set(MEMBERS), "练习板制造子集成员不符")
    else:
        with zipfile.ZipFile(path) as arc:
            drills = [s for s in arc.namelist() if s.lower().endswith(".drl")]
            require(sorted(drills) == [NAMES[2], "Drill_PTH_Through_Via.DRL"], "另有未知钻孔文件")
    art = read_artwork(path, masks=True)

    def raw(n):
        return files[n].decode("utf-8-sig")

    silk = {i: parse_layer(raw(n)) for i, n in enumerate(SILK, 1)}
    for n in PASTE:
        require(parse_paste(raw(n)) == ([], []), "练习板上不应有锡膏开口")
    w, h = SIZE
    frame = [(0, 0), (0, h), (w, h), (w, 0), (0, 0)]
    edges = parse_layer(raw(BORDER))
    require(
        [(m.a, m.b) for m in edges] == list(pairwise(frame))
        and all(m.kind == "line" and m.width == 0.1016 for m in edges),
        "练习板板框不符",
    )
    return art, silk, {k: sha(v) for k, v in files.items()}


def registered_lands(art, board):
    """Reconcile the names, positions, actual openings and the design. No path labels."""
    validate_registration(art, board)
    registered_tips(art, board["pads"])
    drawing = design()
    expected = {key: (net, face, (x * 0.0254, y * 0.0254)) for key, net, face, x, y in drawing.pads}
    for kind, _, data in drawing.extras:
        if kind == "PAD":
            expected[data["num"]] = (
                data["netName"],
                data["layerId"],
                (data["centerX"] * 0.0254, data["centerY"] * 0.0254),
            )
    contacts = {contact_id(p): p for p in art.pins}
    require(
        len(contacts) == len(art.pins) == 76 and contacts.keys() == expected.keys(),
        "飞针编号与练习区不符",
    )
    for key, (net, face, xy) in expected.items():
        p = contacts[key]
        require(
            (p.net, p.face, p.test) == (net, face, key.startswith("E"))
            and math.dist(xy, p.xy) < 0.001,
            f"练习板测点不匹配 {key}",
        )
    require(
        len(art.holes) == 6 and all(h.a == h.b and h.width == 0.3048 for h in art.holes), "过孔不符"
    )
    for face, layer in art.layers.items():
        top = [p for p in art.pins if p.face == face]
        tracks = [m for m in layer if m.kind == "line"]
        require(
            len(tracks) == (80 if face == 1 else 16) and all(m.width == 0.3048 for m in tracks),
            "练习板走线不符",
        )
        disks = [m for m in layer if m.kind != "line"]
        openings = list(art.masks[face])

        def take(items, centre, width):
            hits = [
                m
                for m in items
                if m.kind == "C" and m.width == width and math.dist(m.a, centre) < 0.001
            ]
            require(len(hits) == 1, f"焊盘、开窗或过孔环不符 {centre}")
            items.remove(hits[0])

        for p in top:
            take(disks, p.xy, 0.8 if p.test else 1.4224)
            take(openings, p.xy, 0.9 if p.test else 1.524)
        for h in art.holes:
            take(disks, h.a, 0.6604)
        require(not disks and not openings, "存在多余的闪绘或开窗")
    return contacts


def lettering(marks, windows):
    require(
        marks and all(m.kind == "line" and m.width == 0.1524 for m in marks), "无法核对丝印笔画"
    )
    lines = MultiLineString([(m.a, m.b) for m in marks])
    x0, y0, x1, y1 = lines.bounds
    radius = marks[0].width / 2
    edge = min(x0, y0, SIZE[0] - x1, SIZE[1] - y1) - radius
    gap = min(lines.distance(Point(m.a)) - m.width / 2 - radius for m in windows)
    require(min(edge, gap) >= 0.1, "丝印越界或靠近阻焊开窗")
    return {"strokes": len(marks), "edge_mm": round(edge, 5), "opening_mm": round(gap, 5)}


def matrix(art, pitch=None):
    labels = {contact_id(p): c for p, c in conductor_labels(art, pitch).items()}
    return {(a, b): int(labels[a] == labels[b]) for a, b in combinations(sorted(labels), 2)}


def score(bits, contacts):
    """Only after solving all pairs, consult nets and previous independent experiments."""
    cross = 0
    require(set(bits) == set(combinations(sorted(contacts), 2)), "不能漏读端点对")
    for (a, b), bit in bits.items():
        if a[1:] != b[1:]:
            require(bit == 0, f"不同练习区连通 {a} {b}")
            cross += 1
        require(bit == int(contacts[a].net == contacts[b].net), f"图形连通和飞针网络不同 {a} {b}")
    samples = read_json(EVIDENCE / "omissions.json")["boards"]
    paired = read_json(EVIDENCE / "pairs.json")["boards"]
    zones = []
    for n, ident in enumerate(SAMPLES, 1):
        row = (n - 1) // 4
        net = ROWS[row][0]
        letters = LETTERS[row]
        pairs = ["".join(p) for p in combinations(letters, 2)]
        key = [f"{k}{n}" for k in letters]
        vector = "".join(str(bits[p]) for p in combinations(key, 2))
        ref = samples[ident]["nets"][net] if row < 2 else paired[ident]["link"]
        require(vector == ref["vector"], f"练习区 {n} 与 {ident} 的原始导出结果不同")
        mates = []
        if row < 2:
            for k in letters:
                mate = MATES[k]
                require(bits[f"{k}{n}", f"{mate}{n}"] == 1, "接触核对点意外开路")
                mates.append(k + mate)
        zones.append(
            {
                "zone": n,
                "reference": ident,
                "net": net,
                "letters": letters,
                "pairs": pairs,
                "vector": vector,
                "check_pairs": mates,
            }
        )
    summary = {
        "contacts": len(contacts),
        "groups": len({p.net for p in contacts.values()}),
        "diagnostic_contacts": sum(len(z["letters"]) for z in zones),
        "all_pairs": len(bits),
        "closed": sum(bits.values()),
        "between_zones_open": cross,
        "diagnostic_pairs": sum(len(z["pairs"]) for z in zones),
        "contact_checks": sum(len(z["check_pairs"]) for z in zones),
    }
    return summary, zones


def run(path=SAVED):
    art, silk, checksums = read_sheet(path)
    board = load(EX / "practice.json")
    log = read_json(EVIDENCE / "practice-native.json")
    require(
        digest(PROJECT) == board["source"]["project_sha256"] == log["source_sha256"],
        "练习板原件和快照不同",
    )
    require(
        all(v["error"] == v["warning"] == 0 for v in log["format"].values())
        and all(board["checks"][k] == 0 for k in ("drc", "schDrc", "ratlines"))
        and log["result"]
        == {
            "version": board["source"]["version"],
            "drc": [],
            "ratlines": 0,
            "nets": [],
            "lines": 96,
            "vias": 6,
        },
        "原生检查记录不符",
    )
    bits = matrix(art)
    for pitch in (20, 25):
        require(bits == matrix(art, pitch), f"多边形和 {pitch} 微米整板栅格的通断不符")
    contacts = registered_lands(art, board)
    summary, zones = score(bits, contacts)
    return {
        "schema": "splitlab.practice/1",
        "physical_test": False,
        "method": ["polygon", "20um", "25um"],
        "outline_mm": list(SIZE),
        "paste_openings": [0, 0],
        "silk": [lettering(silk[k], art.masks[k]) for k in (1, 2)],
        "checksums": checksums,
        "summary": summary,
        "zones": zones,
    }


def reopen(target, scratch):
    """Exercise the exact public project in an isolated native session, never a user's PCB."""
    baseline = read_json(EVIDENCE / "practice-native.json")
    require(digest(PROJECT) == baseline["source_sha256"], "不能对修改过的输入执行复核")
    target = target.resolve()
    require(not target.is_relative_to(PROJECT.parent.resolve()), "输出不能位于练习工程内")
    target.mkdir(parents=True, exist_ok=False)
    client = Bridge()
    with isolated(PROJECT, scratch) as (copy, source):
        fmt = verify_format(client, copy)
        with client.session(copy) as sid:
            result = client.invoke(sid, CHECK.replace('"SplitLab"', '"SplitLab16"'))
            packet = export_files(client, sid)
            raw = extract(client, sid, NAME, source)
    observed = {"source_sha256": source, "format": fmt, "result": result}
    save_json(target / "observed.json", observed)
    with (target / "plots.zip").open("xb") as stream:
        stream.write(packet)
    board = normalize(raw)
    save_json(target / "board.json", board)
    require(observed == baseline and board == load(EX / "practice.json"), "原生回读和记录不同")
    compare_plots(target / "plots.zip")
    return target / "plots.zip"


def compare_plots(path):
    # Time and unused aperture definitions can change. Compare all parsed primitives.
    a, s, _ = read_sheet(path)
    b, t, _ = read_sheet(SAVED)
    require(
        (a.layers, a.pins, a.holes, a.masks, s) == (b.layers, b.pins, b.holes, b.masks, t),
        "复查得到的几何图元和保存的导出不同",
    )


if __name__ == "__main__":
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--reopen", type=Path, help="可选，启动嘉立创 EDA CLI 复查至全新的目录")
    ap.add_argument("--scratch", type=Path, help="EDA 临时工作区")
    ap.add_argument("--out", type=Path, help="将本次核对另存为新的 JSON")
    args = ap.parse_args()
    report = run(reopen(args.reopen, args.scratch) if args.reopen else SAVED)
    if args.out:
        save_json(args.out, report)
    print("导出文件几何核对通过，未做实物测试", report["summary"])
