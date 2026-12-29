"""Portable copper snapshot and strict input boundary. Lengths are mm; Y points up."""

from __future__ import annotations

import hashlib
import json
import math
from collections import Counter
from pathlib import Path
from typing import Any

from shapely import Polygon

from . import ProbeError

SCHEMA = "probesplit.board/1"
MAX_INPUT = 16 * 1024 * 1024
XY = tuple[float, float]


def require(ok: object, message: str) -> None:
    if not ok:
        raise ProbeError(message)


def number(v: Any) -> bool:
    return type(v) in (int, float) and abs(v) < 1_000_000 and math.isfinite(v)


def code(value: Any, *valid: int) -> bool:
    """EDA enumeration values and counts must not be booleans or rounded floats."""
    return type(value) is int and value in valid


def point(v: Any) -> bool:
    return isinstance(v, (list, tuple)) and len(v) == 2 and all(number(x) for x in v)


def text(v: Any, *, empty: bool = False) -> bool:
    return isinstance(v, str) and (empty or bool(v.strip())) and len(v) <= 160 and v.isprintable()


def _unique(pairs):
    result = {}
    for name, value in pairs:
        require(name not in result, "JSON 有重复字段，请移除歧义后再导入")
        result[name] = value
    return result


def _finite(raw):
    value = float(raw)
    require(math.isfinite(value), "JSON 出现非有限数值")
    return value


def parse_json(raw: str):
    """Unambiguous objects, including the fly-probe file read from a ZIP."""
    return json.loads(raw, object_pairs_hook=_unique, parse_float=_finite, parse_constant=_finite)


def read_json(path: Path):
    require(path.is_file(), f"找不到 JSON 文件 {path.name}")
    size = path.stat().st_size
    require(size <= MAX_INPUT, "需要不超过 16 MiB 的 JSON 文件")
    try:
        with path.open("rb") as f:
            raw = f.read(size + 1)
        require(len(raw) == size, "读取时文件大小变化，请保存后重试")
        return parse_json(raw.decode("utf-8-sig"))
    except ProbeError:
        raise
    except (UnicodeError, ValueError, RecursionError) as exc:
        raise ProbeError(f"{path.name} 不是有效的 UTF-8 JSON") from exc


def canonical(data: Any) -> str:
    return json.dumps(
        data, sort_keys=True, ensure_ascii=False, allow_nan=False, separators=(",", ":")
    )


def fingerprint(data: Any) -> str:
    return hashlib.sha256(canonical(data).encode()).hexdigest()


def save_json(path: Path, data: Any) -> None:
    """Do not clobber user files. Caller chooses a fresh destination."""
    payload = json.dumps(data, indent=2, ensure_ascii=False, allow_nan=False) + "\n"
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("x", encoding="utf8", newline="\n") as f:
        f.write(payload)


def validate_pad(pad: dict) -> None:
    ref = pad["label"]
    require(text(ref) and point(pad["xy"]) and number(pad["angle"]), f"损坏的焊盘 {ref}")
    require(code(pad["layer"], 1, 2, 12), f"{ref} 层不受支持")
    require(
        text(pad["ref"], empty=True) and text(pad["pin"], empty=not pad["ref"]),
        f"{ref} 位号或引脚名无效",
    )
    require(type(pad["plated"]) is bool, f"{ref} 金属化标识缺失")
    require(point(pad["offset"]), f"{ref} 缺少孔偏移量")
    shape, w, h = pad["shape"]
    require(
        shape in ("RECT", "ELLIPSE", "OVAL") and all(number(n) and n > 0 for n in [w, h]),
        f"{ref} 焊盘形状不受支持",
    )
    require(code(pad["kind"], 0, 1, 2), f"{ref} 焊盘类型不受支持")
    if pad["layer"] == 12:
        hole = pad["hole"]
        require(
            pad["plated"] is True and hole and hole[0] in ("ROUND", "SLOT"),
            f"{ref} 仅支持金属化通孔",
        )
        require(
            len(hole) == (2 if hole[0] == "ROUND" else 3)
            and all(number(v) and v > 0 for v in hole[1:]),
            f"{ref} 钻孔不合法",
        )
        hw, hh = hole[1], hole[-1]
        require(hw < w and hh < h, f"{ref} 孔径过大")
    else:
        require(pad["hole"] is None, f"{ref} 贴片焊盘不应有孔")
    require(
        isinstance(pad["mask"], dict) and all(number(x) for x in pad["mask"].values()),
        f"{ref} 缺少阻焊信息",
    )


def validate(board: dict) -> dict:
    try:
        require(board["schema"] == SCHEMA and board["unit"] == "mm", "快照版本或单位不匹配")
        require(text(board["name"]) and text(board["pcb"]), "工程名或 PCB 名无效")
        require(
            board["layers"] == [1, 2] and all(type(x) is int for x in board["layers"]),
            "仅支持双层普通信号层",
        )
        require(
            board["unsupported"] == [],
            f"未支持结构清单无效或存在未建模的铜或约束结构 {str(board['unsupported'])[:130]}",
        )
        outline = board["outline"]
        require(3 <= len(outline) <= 20000 and all(point(p) for p in outline), "缺少有效板框")
        boundary = Polygon(outline)
        require(boundary.is_valid and boundary.area > 0, "板框退化或自交")
        require(isinstance(board["checks"], dict), "缺少检查元数据")
        for name in ("drc", "schDrc", "ratlines"):
            require(code(board["checks"][name], 0), f"未通过工程基线 {name}")
        seen = set()
        labels = set()
        drilled = set()
        for kind in ("pads", "traces", "vias"):
            require(isinstance(board[kind], list) and len(board[kind]) < 100000, "图元数或格式超限")
            for obj in board[kind]:
                oid = obj["id"]
                require(text(oid) and oid not in seen, f"图元 ID 重复或缺失 {oid}")
                seen.add(oid)
                require(text(obj["net"], empty=kind == "pads"), f"网名缺失或无效 {oid}")
                if kind == "pads":
                    validate_pad(obj)
                    require(obj["label"] not in labels, f"重复的端点名 {obj['label']}")
                    labels.add(obj["label"])
                elif kind == "traces":
                    require(
                        code(obj["layer"], 1, 2)
                        and point(obj["a"])
                        and point(obj["b"])
                        and obj["a"] != obj["b"]
                        and number(obj["width"])
                        and obj["width"] > 0,
                        f"线段退化或图层错误 {oid}",
                    )
                else:
                    require(
                        code(obj["kind"], 0)
                        and point(obj["xy"])
                        and number(obj["drill"])
                        and number(obj["diameter"])
                        and 0 < obj["drill"] < obj["diameter"],
                        f"仅支持有效的普通贯通过孔 {oid}",
                    )
                    where = tuple(obj["xy"])
                    require(where not in drilled, f"过孔中心重复 {oid}")
                    drilled.add(where)
        require(len(board["pads"]) >= 2 and board["traces"], "工程缺少可测焊盘或布线")
        # The set of physical pads may exceed the set of logical pin numbers.
        require(
            isinstance(board["pins"], list) and 0 < len(board["pins"]) <= len(board["pads"]),
            "原理图引脚列表无效",
        )
        require(
            all(
                text(p["ref"]) and text(p["pin"]) and text(p["net"], empty=True)
                for p in board["pins"]
            ),
            "原理图引脚数据无效",
        )
        ends = Counter((p["ref"], p["pin"], p["net"]) for p in board["pads"] if p["ref"])
        schematic = [(p["ref"], p["pin"], p["net"]) for p in board["pins"]]
        require(len({(r, p) for r, p, _ in schematic}) == len(schematic), "原理图引脚编号重复")
        require(set(ends) == set(schematic) and bool(ends), "原理图与 PCB 引脚网络不一致")
        fingerprint(board)
    except ProbeError:
        raise
    except (
        KeyError,
        TypeError,
        IndexError,
        AttributeError,
        ValueError,
        OverflowError,
        RecursionError,
    ) as exc:
        raise ProbeError(f"快照字段不完整或不合法 {exc}") from exc
    return board


def load(path: Path) -> dict:
    return validate(read_json(path))
