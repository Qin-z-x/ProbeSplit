"""Turn JLCEDA primitive observations into a small, auditable board without library data."""

from __future__ import annotations

import json
import math
from collections import Counter, defaultdict
from pathlib import Path

from shapely import LineString, union_all

from . import ProbeError
from .board import SCHEMA, code, fingerprint, number, point, require, validate
from .bridge import Bridge, isolated

MIL_MM = 0.0254
ROUTE_TOLERANCE = 0.003  # Only for comparing exports. Never used to connect traces.


def mm(x):
    require(number(x), "EDA 返回的尺寸或坐标不是有效数值")
    return round(float(x) * MIL_MM, 6)


def xy(coords):
    return [mm(x) for x in coords]


def dimensions(spec):
    return [spec[0], *xy(spec[1:])]


def unique_pads(rows: list[dict]) -> list[dict]:
    # getAll() may include every pin also returned by getAllPinsByPrimitiveId().
    # Use ID to join these views, not pin number: a shield may have four pad 7s.
    by_id: dict[str, dict] = {}
    for item in rows:
        require(
            number(item["angle"]) and code(item["layer"], 1, 2, 12) and code(item["kind"], 0, 1, 2),
            "EDA 返回无效的焊盘层、角度或类型",
        )
        p = {**item, "angle": round(item["angle"], 6) % 360}
        key = p["id"]
        if key in by_id:
            previous = by_id[key]
            require(
                not (previous["ref"] and p["ref"] and previous["ref"] != p["ref"]),
                f"焊盘 {key} 对应多个器件",
            )
            require({**p, "ref": ""} == {**previous, "ref": ""}, f"焊盘 {key} 两次读数不符")
            p["ref"] = p["ref"] or previous["ref"]
        by_id[key] = p
    pads = []
    for p in by_id.values():
        label = f"{p['ref']}.{p['pin']}" if p["ref"] else f"@{p['pin'] or p['id']}"
        require(not p.get("special"), f"{label} 暂不支持特殊焊盘")
        require(not any(p["shape"][3:]), f"{label} 暂不支持圆角矩形")
        pads.append(
            {
                "id": p["id"],
                "label": label,
                "ref": p["ref"],
                "pin": p["pin"],
                "net": p["net"],
                "xy": xy(p["xy"]),
                "layer": p["layer"],
                "shape": dimensions(p["shape"][:3]),
                "hole": dimensions(p["hole"]) if p["hole"] else None,
                "plated": p["plated"],
                "angle": p["angle"],
                "kind": p["kind"],
                "offset": xy(p["offset"]),
                "mask": {k: mm(x) for k, x in (p["mask"] or {}).items() if x is not None},
            }
        )
    counts = Counter(p["label"] for p in pads)
    seen = Counter()
    pads.sort(key=lambda p: (p["label"], p["xy"], p["layer"], p["id"]))
    for p in pads:
        label = p["label"]
        if counts[label] > 1:
            seen[label] += 1
            p["label"] += f"~{seen[label]}"
    return pads


def match_route(pads, traces, vias, route):
    """Bidirectional spatial coverage per (net, layer, width), not path counts."""
    expected = Counter((p["ref"], p["pin"], p["net"]) for p in pads if p["ref"])
    independent = {p["id"]: p for p in pads if not p["ref"]}
    observed = Counter()
    for ref, c in route["components"].items():
        foot = route["footprints"][c["footprint"]]["pads"]
        for key, net in c["nets"].items():
            pin = str(foot[key]["number"])
            if ref == "eFREEPADCOMPONENT" and c["footprint"] == "FREEPADFOOTPRINT":
                p = independent.pop(key, None)
                require(
                    p is not None
                    and p["pin"] == pin
                    and p["net"] == (net or "")
                    and math.dist(p["xy"], foot[key]["location"]) <= ROUTE_TOLERANCE
                    and (
                        p["layer"] in foot[key]["layers"]
                        or (p["layer"] == 12 and set(foot[key]["layers"]) == {1, 2})
                    ),
                    f"独立焊盘位置、层或网名与布线快照不符 {pin}",
                )
                continue
            observed[ref, pin, net or ""] += 1
    require(not independent, "独立焊盘未出现在布线快照")
    require(expected == observed, "布线快照与器件焊盘的数量或网名不符")
    layers = route["layers"]["route"]
    require(sorted(layers) == [1, 2] and all(code(n, 1, 2) for n in layers), "布线快照的信号层不符")
    remaining = list(route["vias"])
    for v in vias:
        candidates = [
            other
            for other in remaining
            if other["net"] == v["net"]
            and math.dist(other["location"], v["xy"]) <= ROUTE_TOLERANCE
            and math.dist(other["size"], [v["diameter"], v["drill"]]) <= ROUTE_TOLERANCE
        ]
        require(len(candidates) == 1, f"过孔与布线快照不符 {v['id']}")
        remaining.remove(candidates[0])
    require(not remaining, "布线快照包含额外过孔")
    observed_lines, expected_lines = defaultdict(list), defaultdict(list)
    for t in traces:
        expected_lines[t["net"], t["layer"], round(t["width"], 3)].append(
            LineString([t["a"], t["b"]])
        )
    segments = 0
    for t in route["tracks"]:
        require(
            code(t["layer"], 1, 2)
            and number(t["width"])
            and t["width"] > 0
            and len(t["path"]) >= 2
            and all(point(p) for p in t["path"]),
            "布线快照中的路径或层不合法",
        )
        line = LineString(t["path"])
        segments += len(t["path"]) - 1
        observed_lines[t["net"], t["layer"], round(t["width"], 3)].append(line)
    require(expected_lines.keys() == observed_lines.keys(), "布线快照线宽、网络或层不符")
    worst = 0.0
    for k, lines in expected_lines.items():
        native = union_all(lines)
        exported = union_all(observed_lines[k])
        require(
            exported.buffer(ROUTE_TOLERANCE).covers(native)
            and native.buffer(ROUTE_TOLERANCE).covers(exported),
            f"布线快照位置不符 {k}",
        )
        worst = max(worst, native.hausdorff_distance(exported))
    return {
        "route_paths": len(route["tracks"]),
        "route_segments": segments,
        "sampled_hausdorff_mm": round(worst, 7),
        "comparison_tolerance_mm": ROUTE_TOLERANCE,
        "route_pads": len(pads),
        "route_vias": len(vias),
    }


def normalize(raw: dict) -> dict:
    try:
        require(
            code(raw["ratlines"], 0) and code(raw["ratItems"], 0),
            "飞线检查缺失或存在未布通飞线，不能用作完整基线",
        )
        for name in ("drc", "schDrc"):
            require(
                code(raw[name]["count"], 0) and raw[name]["types"] == [],
                f"设计检查 {name} 未通过 {raw[name]['types']}",
            )
        route = raw["route"]
        unsupported = [
            f"{item['kind']} {item['id']}"
            for item in raw["extra"]
            if item["layer"] in (1, 2, 5, 6, 12) or item["kind"] in ("region", "pour")
        ]
        unsupported.extend(
            k for k in ("fillRegions", "constraintRegions", "prohibitedRegions") if route.get(k)
        )
        traces = [
            {
                "id": t["id"],
                "net": t["net"],
                "layer": t["layer"],
                "a": xy(t["a"]),
                "b": xy(t["b"]),
                "width": mm(t["width"]),
            }
            for t in raw["traces"]
        ]
        vias = [
            {
                "id": v["id"],
                "net": v["net"],
                "kind": v["kind"],
                "xy": xy(v["xy"]),
                "drill": mm(v["drill"]),
                "diameter": mm(v["diameter"]),
            }
            for v in raw["vias"]
        ]
        pads = unique_pads(raw["pads"])
        checks = {"drc": 0, "schDrc": 0, "ratlines": 0, "pad_observations": len(raw["pads"])}
        data = validate(
            {
                "schema": SCHEMA,
                "name": raw["name"],
                "pcb": raw["pcb"],
                "unit": "mm",
                "source": {
                    "tool": "lceda-pro",
                    "version": raw["version"],
                    "project_sha256": raw["digest"],
                    "route_sha256": fingerprint(route),
                },
                "layers": sorted(raw["layers"]),
                "outline": route["boardOutline"]["path"],
                "pins": sorted(raw["pins"], key=lambda p: (p["ref"], p["pin"])),
                "pads": pads,
                "traces": sorted(traces, key=lambda t: t["id"]),
                "vias": sorted(vias, key=lambda t: t["id"]),
                "unsupported": unsupported,
                "checks": checks,
            }
        )
        checks.update(match_route(pads, traces, vias, route))
    except ProbeError:
        raise
    except (KeyError, TypeError, IndexError, ValueError, AttributeError) as exc:
        raise ProbeError(f"无法验证本版 EDA 返回值 {exc}") from exc
    return data


def extract(bridge: Bridge, sid: str, project: str, source_hash: str) -> dict:
    observation = bridge.invoke(
        sid, Path(__file__).with_name("read_board.js"), {"project": project}
    )
    observation["digest"] = source_hash
    return observation


def capture(
    path: Path,
    cli: str | None = None,
    scratch: Path | None = None,
    *,
    output_cam: Path | None = None,
) -> dict:
    if output_cam is not None:
        require(
            not output_cam.exists()
            and not output_cam.resolve().is_relative_to(path.parent.resolve()),
            "制造文件必须存入原工程外的全新路径",
        )
    bridge = Bridge(cli)
    with isolated(path, scratch) as (copy, before), bridge.session(copy) as sid:
        name = json.loads(copy.read_text(encoding="utf-8-sig"))["name"]
        data = normalize(extract(bridge, sid, name, before))
        if output_cam is not None:
            from .gerber import export_files

            archive = export_files(bridge, sid)
    if output_cam is not None:
        with output_cam.open("xb") as f:
            f.write(archive)
    return data
