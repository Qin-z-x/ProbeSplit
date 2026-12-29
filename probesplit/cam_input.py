"""Strictly read the small JLCEDA output dialect needed by the independent check.

No extraction, macro execution, guessing omitted coordinates, or generic CAM import.
All resulting geometry is in millimetres. No snapshot geometry is used to draw it.
"""

from __future__ import annotations

import hashlib
import re
import zipfile
import zlib
from dataclasses import dataclass
from pathlib import Path

from . import ProbeError
from .board import XY, number, parse_json, require, text

NAMES = (
    "Gerber_TopLayer.GTL",
    "Gerber_BottomLayer.GBL",
    "Drill_PTH_Through.DRL",
    "FlyingProbeTesting.json",
)
MASK_NAMES = ("Gerber_TopSolderMaskLayer.GTS", "Gerber_BottomSolderMaskLayer.GBS")
MAX_FILE = 4 * 1024 * 1024
MAX_ITEMS = 12000
DECIMAL = r"\d+(?:\.\d+)?"
TOOL = re.compile(r"%ADD(\d+)([CRO]),(" + DECIMAL + r")(?:X(" + DECIMAL + r"))?\*%")
PLOT = re.compile(r"G01X(-?\d{1,9})Y(-?\d{1,9})D0([123])\*")
DRILL = re.compile(r"X(-?\d+\.\d+)Y(-?\d+\.\d+)(?:G85X(-?\d+\.\d+)Y(-?\d+\.\d+))?")


@dataclass(frozen=True)
class Mark:
    a: XY
    b: XY
    width: float
    height: float
    kind: str  # C, R, O for a flash; line for a circular sweep; hole for a plated bore
    corner: float = 0.0  # Only used by verified axis-aligned RoundRect mask flashes.


@dataclass(frozen=True)
class Contact:
    name: str
    net: str
    xy: XY
    face: int
    through: bool
    test: bool = False


@dataclass
class Artwork:
    layers: dict[int, list[Mark]]
    holes: list[Mark]
    pins: set[Contact]
    checksums: dict[str, str]
    masks: dict[int, list[Mark]] | None = None


def read_members(path: Path, names_to_read=NAMES):
    result = {}
    if path.is_dir():
        for name in names_to_read:
            member = path / name
            require(
                member.is_file() and not member.is_symlink() and member.stat().st_size <= MAX_FILE,
                f"缺少制造文件或超过 4 MiB 上限 {name}",
            )
            result[name] = member.read_bytes()
    else:
        require(path.stat().st_size <= 64 * 1024 * 1024, "制造包超过 64 MiB")
        with zipfile.ZipFile(path) as package:
            names = package.namelist()
            for name in names_to_read:
                require(names.count(name) == 1, f"找不到唯一的制造文件 {name}")
                item = package.getinfo(name)
                require(
                    item.file_size <= MAX_FILE
                    and not item.flag_bits & 1
                    and item.compress_type in (zipfile.ZIP_DEFLATED, zipfile.ZIP_STORED),
                    f"制造文件太大、已加密或压缩方式不支持 {name}",
                )
                result[name] = package.read(item)
    return result


def parse_layer(raw: str, *, allow_empty: bool = False):
    tools = {}
    active = None
    start = None
    marks = []
    lines = [s.strip() for s in raw.splitlines() if s.strip()]
    require(
        lines
        and lines[-1] == "M02*"
        and lines.count("%FSLAX45Y45*%") == 1
        and lines.count("%MOMM*%") == 1,
        "需要 X45 绝对毫米文件和完整的 M02 结尾",
    )
    for line in lines[:-1]:
        if re.fullmatch(r"G04 [^*]*\*", line) or line in ("%FSLAX45Y45*%", "%MOMM*%", "G75*"):
            continue
        if tool := TOOL.fullmatch(line):
            no, shape, w, h = tool.groups()
            require(no not in tools and (h is None) == (shape == "C"), "不支持重复光圈或孔洞光圈")
            width, height = float(w), float(h or w)
            # Some 4.1.140 exports declare a tiny spare D-code that is never
            # selected. Keep the 20 µm floor on every selected aperture.
            require(0 < min(width, height) and max(width, height) <= 50, "光圈尺寸超出支持范围")
            tools[no] = (shape, width, height)
        elif choice := re.fullmatch(r"G54D(\d+)\*", line):
            require(choice[1] in tools, "引用了未定义的光圈")
            active = tools[choice[1]]
            require(min(active[1:]) >= 0.02, "选中光圈尺寸超出支持范围")
        elif coord := PLOT.fullmatch(line):
            require(active is not None, "绘制前未选择光圈")
            point = (int(coord[1]) / 100000, int(coord[2]) / 100000)
            kind, w, h = active
            if coord[3] == "3":
                marks.append(Mark(point, point, w, h, kind))
            elif coord[3] == "1":
                require(kind == "C" and start is not None, "仅支持圆光圈直线")
                marks.append(Mark(start, point, w, h, "line"))
            start = point
        else:
            raise ProbeError(f"遇到不支持的光绘指令 {line[:60]}")
        require(len(marks) <= MAX_ITEMS, "光绘图元过多")
    require(allow_empty or marks, "光绘层为空")
    return marks


# The aperture is the convex hull of four equal circles, with centres
# (a,b), (c,d), (-a,-b), (-c,-d). Only orthogonal, axis-aligned cases.
ROUND_RECT = (
    "%AMRoundRect*1,1,$1,$2,$3*1,1,$1,$4,$5*1,1,$1,0-$2,0-$3*1,1,$1,0-$4,0-$5"
    "*20,1,$1,$2,$3,$4,$5,0*20,1,$1,$4,$5,0-$2,0-$3,0*20,1,$1,0-$2,0-$3,0-$4,0-$5"
    ",0*20,1,$1,0-$4,0-$5,$2,$3,0*4,1,4,$2,$3,$4,$5,0-$2,0-$3,0-$4,0-$5,$2,$3,0*%"
)
ROUNDED = re.compile(r"%ADD(\d+)RoundRect,(" + DECIMAL + (r"(?:X-?" + DECIMAL + r"){4}") + r")\*%")


def parse_mask(raw: str):
    require(len(raw) <= MAX_FILE, "阻焊文件超过 4 MiB")
    lines = [line.strip() for line in raw.splitlines() if line.strip()]
    require(
        lines
        and lines[-1] == "M02*"
        and lines.count("%FSLAX45Y45*%") == lines.count("%MOMM*%") == 1,
        "阻焊层需 X45 绝对毫米坐标及 M02 结尾",
    )
    tools = {}
    active = None
    known = False
    flashes = []
    for line in lines[:-1]:
        if re.fullmatch(r"G04 [^*]*\*", line) or line in ("%FSLAX45Y45*%", "%MOMM*%", "G75*"):
            continue
        if line == ROUND_RECT:
            require(not known, "阻焊光圈宏重复定义")
            known = True
            continue
        if regular := TOOL.fullmatch(line):
            no, kind, w, h = regular.groups()
            require((h is None) == (kind == "C"), "阻焊层不支持带孔光圈")
            width, height, corner = float(w), float(h or w), 0
        elif custom := ROUNDED.fullmatch(line):
            require(known, "未找到能核对的 RoundRect 光圈定义")
            no = custom[1]
            diameter, a, b, c, d = map(float, custom[2].split("X"))
            require(
                0.001 <= diameter <= 50
                and 0 < min(abs(a), abs(b)) <= max(abs(a), abs(b)) <= 25
                and ((a == -c and b == d) or (a == c and b == -d)),
                "仅支持轴对齐圆角矩形",
            )
            kind, width, height, corner = (
                "RoundRect",
                2 * abs(a) + diameter,
                2 * abs(b) + diameter,
                diameter / 2,
            )
        elif choice := re.fullmatch(r"G54D(\d+)\*", line):
            require(choice[1] in tools, "未定义的阻焊光圈")
            active = tools[choice[1]]
            require(min(active[:2]) >= 0.02, "选用的阻焊光圈尺寸不支持")
            continue
        elif move := PLOT.fullmatch(line):
            require(move[3] == "3" and active, "阻焊层仅支持显式选择光圈后的 D03 正片闪绘")
            xy = int(move[1]) / 100000, int(move[2]) / 100000
            flashes.append(Mark(xy, xy, *active))
            require(len(flashes) <= MAX_ITEMS, "阻焊闪绘过多")
            continue
        else:
            raise ProbeError(f"未支持的阻焊指令 {line[:48]}")
        require(no not in tools and len(tools) < MAX_ITEMS, "阻焊光圈重复或过多")
        # 4.1.140 can declare a tiny aperture without ever selecting it.
        # Validate its definition here, and enforce the usable size at G54.
        require(0 < min(width, height) and max(width, height) <= 50, "阻焊光圈尺寸不支持")
        tools[no] = width, height, kind, corner
    return flashes


def parse_holes(raw: str):
    lines = [s.strip() for s in raw.splitlines() if s.strip() and not s.strip().startswith(";")]
    require(
        [s.strip() for s in raw.splitlines() if s.strip().startswith(";TYPE=")] == [";TYPE=PLATED"]
        and lines[:2] == ["M48", "METRIC,LZ,0000.00000"]
        and lines[-1:] == ["M30"]
        and lines.count("%") == 1,
        "需要显式绝对毫米坐标的金属化钻孔文件",
    )
    stop = lines.index("%")
    require(lines[stop + 1 : stop + 3] == ["G05", "G90"], "不支持的钻孔坐标模式")
    tools = {}
    for line in lines[2:stop]:
        spec = re.fullmatch(r"T(\d+)C(" + DECIMAL + r")", line)
        require(spec and spec[1] not in tools and 0.05 <= float(spec[2]) <= 10, "钻孔刀具表无效")
        tools[spec[1]] = float(spec[2])
    holes = []
    drill = None
    for line in lines[stop + 3 : -1]:
        if tool := re.fullmatch(r"T(\d+)", line):
            require(tool[1] in tools, "钻孔刀具未定义")
            drill = tools[tool[1]]
            continue
        m = DRILL.fullmatch(line)
        require(m and drill, f"不支持的钻孔指令 {line[:70]}")
        a = float(m[1]), float(m[2])
        b = (float(m[3]), float(m[4])) if m[3] is not None else a
        require(all(number(n) for n in (*a, *b)), "孔坐标越界")
        holes.append(Mark(a, b, drill, drill, "hole"))
    require(
        0 < len(holes) <= 3000 and len(set(holes)) == len(holes), "钻孔为空、重复或超过 3000 个"
    )
    return holes


def parse_probes(raw: str, *, strict_duplicates=False):
    source = parse_json(raw)
    require(source["lengthUnit"] == "mil", "暂只核对 mil 飞针表")
    fields = source["pins"]["fields"]
    rows = source["pins"]["rows"]
    require(
        isinstance(fields, list)
        and len(set(fields)) == len(fields)
        and isinstance(rows, list)
        and 0 < len(rows) <= MAX_ITEMS,
        "飞针表格式或规模不支持",
    )
    pins = set()
    repeated = {}
    for entry in rows:
        require(isinstance(entry, list), "飞针表行无效")
        r = dict(zip(fields, entry, strict=True))
        x, y = r["PIN_X"], r["PIN_Y"]
        require(
            number(x)
            and number(y)
            and text(r["PIN_NAME"])
            and text(r["NET_NAME"])
            and r["LAYER"] in ("T", "B")
            and r["PIN_TYPE"] in ("SMD", "DIP", "TP"),
            "飞针类型、网名或坐标无效",
        )
        # Some clients duplicate a through-hole record. Physical position and side matter.
        contact = Contact(
            r["PIN_NAME"],
            r["NET_NAME"],
            (x * 0.0254, y * 0.0254),
            1 if r["LAYER"] == "T" else 2,
            r["PIN_TYPE"] == "DIP",
            r["PIN_TYPE"] == "TP",
        )
        if strict_duplicates:
            payload = {key: value for key, value in r.items() if key != "PIN_NO"}
            if contact in pins:
                require(
                    contact.through and repeated.pop(contact, None) == payload,
                    "飞针表有意外重复或通孔记录不一致",
                )
            else:
                repeated[contact] = payload
        pins.add(contact)
    return pins


def read_artwork(path: Path, *, masks=False):
    try:
        files = read_members(path, (*NAMES, *MASK_NAMES) if masks else NAMES)
        hashes = {k: hashlib.sha256(v).hexdigest() for k, v in files.items()}
        top, bot, drills, probe = [files[name].decode("utf-8-sig") for name in NAMES]
        art = Artwork(
            {1: parse_layer(top), 2: parse_layer(bot)},
            parse_holes(drills),
            parse_probes(probe),
            hashes,
        )
        if masks:
            art.masks = {
                i: parse_mask(files[name].decode("utf-8-sig"))
                for i, name in enumerate(MASK_NAMES, 1)
            }
        return art
    except ProbeError:
        raise
    except (
        zlib.error,
        EOFError,
        zipfile.BadZipFile,
        KeyError,
        TypeError,
        ValueError,
        IndexError,
        RecursionError,
        OverflowError,
    ) as exc:
        raise ProbeError(f"无法解释制造文件 {str(exc)[:120]}") from exc
