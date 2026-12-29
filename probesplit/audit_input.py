"""Read a supported JLCEDA production export for a whole-board comparison."""

from __future__ import annotations

import hashlib
import re
import zipfile
import zlib
from collections import Counter
from pathlib import Path

from . import ProbeError
from .audit_geometry import MAX_HOLES, MAX_MARKS
from .board import require
from .cam import close, registered_tips, validate_registration
from .cam_input import (
    MASK_NAMES,
    NAMES,
    Artwork,
    parse_holes,
    parse_layer,
    parse_probes,
    read_members,
)
from .partition import MAX_PADS

TOP, BOTTOM, DRILL, PROBE = NAMES
VIA = "Drill_PTH_Through_Via.DRL"
# Do not accidentally ignore inner copper, another drill file, nested exports
# or an additional CAM dialect. Only these non-electrical files may be skipped.
AUX = {
    *MASK_NAMES,
    "Gerber_TopSilkscreenLayer.GTO",
    "Gerber_BottomSilkscreenLayer.GBO",
    "Gerber_TopPasteMaskLayer.GTP",
    "Gerber_BottomPasteMaskLayer.GBP",
    "Gerber_BoardOutlineLayer.GKO",
    "Gerber_DocumentLayer.GDL",
    "Gerber_DrillDrawingLayer.GDD",
    "PCB下单必读.txt",
}


def _names(path: Path):
    require(not path.is_symlink(), "请直接选择制造目录或 ZIP 文件")
    if path.is_dir():
        names = []
        for member in path.iterdir():
            require(
                member.is_file() and not member.is_symlink() and len(names) < 32,
                "需要无子目录、无链接且至多 32 项的制造文件目录",
            )
            names.append(member.name)
    else:
        require(
            path.is_file() and path.stat().st_size <= 64 * 1024 * 1024, "需要不超过 64 MiB 的制造包"
        )
        with zipfile.ZipFile(path) as z:
            names = z.namelist()
            require(
                len(names) <= 32 and all(i.filename == i.orig_filename for i in z.infolist()),
                "制造包成员名或数量异常",
            )
    require(len(names) == len(set(names)), "制造包有同名文件")
    require(
        set(names) <= {*NAMES, VIA, *AUX},
        "有额外图层、钻孔或未知文件。仅支持嘉立创双层正片，不可忽略内层、非金属化孔或铣槽",
    )
    return set(names)


def read_export(path: Path, board: dict) -> Artwork:
    """Consume named bytes only. No extraction, execution or disk cache."""
    try:
        names = _names(path)
        drilled = bool(board["vias"] or any(p["layer"] == 12 for p in board["pads"]))
        require((DRILL in names) == drilled, "钻孔表与设计的金属化孔有无不一致")
        keys = [TOP, BOTTOM, PROBE] + [key for key in (DRILL, VIA) if key in names]
        raw = read_members(path, keys)
        text = {k: v.decode("utf-8-sig") for k, v in raw.items()}
        layers = {}
        for face, filename, headers in (
            (1, TOP, ("G04 Layer: TopLayer*", "G04 Layer: TOP*")),
            (2, BOTTOM, ("G04 Layer: BottomLayer*", "G04 Layer: BOTTOM*")),
        ):
            lines = text[filename].splitlines()
            require(
                lines
                and lines[0] in headers
                and sum(s.startswith("G04 Layer:") for s in lines) == 1,
                f"第 {face} 层文件与层名不符",
            )
            layers[face] = parse_layer(text[filename])
        holes = parse_holes(text[DRILL]) if drilled else []
        if VIA in names:
            subset = parse_holes(text[VIA])
            require(
                len(subset) == len(board["vias"]) and set(subset) <= set(holes),
                "过孔分表与完整钻孔表不一致",
            )
            for via in board["vias"]:
                require(
                    sum(
                        h.a == h.b
                        and close(h.a, via["xy"])
                        and abs(h.width - via["drill"]) <= 0.003
                        for h in subset
                    )
                    == 1,
                    "过孔分表与快照位置或孔径不一致",
                )
        return Artwork(
            layers,
            holes,
            parse_probes(text[PROBE], strict_duplicates=True),
            {key: hashlib.sha256(data).hexdigest() for key, data in raw.items()},
        )
    except ProbeError:
        raise
    except (
        zipfile.BadZipFile,
        zlib.error,
        EOFError,
        KeyError,
        TypeError,
        ValueError,
        IndexError,
        RecursionError,
        OverflowError,
        NotImplementedError,
    ) as exc:
        raise ProbeError("制造包的格式、编码或飞针字段无效") from exc


def align(board, art: Artwork, isolate_unnamed: bool):
    """Verify the complete contact set before using *any* copper connectivity."""
    pads = board["pads"]
    require(
        2 <= len(pads) <= MAX_PADS and len(art.pins) == len(pads),
        f"须有 2–{MAX_PADS} 个端点，飞针表和设计端点数须一致",
    )
    require(all(p["kind"] != 2 for p in pads), "本版暂不核对含基准标记的设计")
    require(
        len(art.holes) <= MAX_HOLES
        and len(board["vias"]) <= MAX_HOLES
        and sum(map(len, art.layers.values())) <= MAX_MARKS
        and len(board["traces"]) <= MAX_MARKS,
        "钻孔或布线图元过多",
    )
    validate_registration(art, board)
    labels = {p["net"] for p in pads if p["net"]}
    counts = Counter(p.net for p in art.pins)
    resolved = []
    isolated = []
    for pad in pads:
        if pad["net"]:
            resolved.append(pad)
            continue
        require(
            isolate_unnamed and pad["net"] == "" and pad["ref"] and pad["kind"] == 0,
            f"{pad['label']} 未命名，确认各自应独立后才可使用 --isolate-unnamed",
        )
        matches = [
            p
            for p in art.pins
            if p.name == pad["ref"] + "_" + pad["pin"]
            and close(p.xy, pad["xy"])
            and re.fullmatch(r"NET_[0-9]+", p.net)
            and p.net not in labels
            and counts[p.net] == 1
        ]
        require(len(matches) == 1, "未命名端点没有独立且唯一的飞针代号")
        alias = matches[0].net
        labels.add(alias)
        isolated.append(pad["label"])
        resolved.append({**pad, "net": alias})
    tips = registered_tips(art, resolved)
    require(len(set(tips.values())) == len(tips), "多个端点共用了同一采样点")
    return {p["label"]: p["net"] for p in resolved}, tips, sorted(isolated)
