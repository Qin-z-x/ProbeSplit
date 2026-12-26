"""Create and re-read a separate EDA revision; verify the fixed fault universe."""

from __future__ import annotations

import hashlib
import math
from collections import defaultdict
from pathlib import Path

from shapely import LineString, union_all

from . import ProbeError
from .board import fingerprint, require, save_json
from .bridge import Bridge, CliError, copy_project, digest, isolated
from .capture import capture, extract, normalize
from .copper import Copper
from .gerber import export_files, verify_flashes
from .planner import Rules, optimize
from .session import study_for


def edit_request(board: dict, plan: dict):
    require(plan["selected"], "没有新增区分收益，无需写入工程")
    pins = {p["pin"] for p in board["pads"]}
    items = []
    number = 1
    for p in plan["selected"]:
        while f"PS{number}" in pins:
            number += 1
        items.append({"pin": f"PS{number}", "layer": p["layer"], "xy": p["xy"]})
        number += 1
    return {
        "project": board["name"],
        "net": plan["net"],
        "items": items,
        "diameter": plan["rules"]["diameter"],
    }


def trace_groups(board):
    groups = defaultdict(list)
    for t in board["traces"]:
        groups[t["layer"], t["net"], t["width"]].append(LineString([t["a"], t["b"]]))
    return {k: union_all(lines) for k, lines in groups.items()}


def verify_revision(old: dict, new: dict, net: str, spec: dict | None, rules: Rules):
    """Repeat the proposal deterministically; do not trust claimed scores in a file."""
    copper = Copper(old, net)
    original = study_for(copper, spec)
    plan = optimize(copper, original, rules)
    request = edit_request(old, plan)
    fixed = {**original.topo.freeze(), "order": original.labels}
    updated = study_for(Copper(new, net), fixed)
    for key in ("name", "pcb", "layers", "outline", "vias", "pins"):
        require(old[key] == new[key], f"副本中的 {key} 发生额外改变")
    a = trace_groups(old)
    b = trace_groups(new)
    require(a.keys() == b.keys(), "副本改变了走线网络、层或宽度")
    # JLCEDA splits a trace at an added test pad; IDs and counts can change.
    for k, geo in a.items():
        require(
            geo.buffer(0.00001).covers(b[k]) and b[k].buffer(0.00001).covers(geo),
            f"副本改变了走线覆盖 {k}",
        )
    pads = {p["id"]: p for p in new["pads"]}
    for pad in old["pads"]:
        require(pads.pop(pad["id"], None) == pad, f"既有焊盘改变 {pad['label']}")
    require(len(pads) == len(request["items"]), "实际增点数量与计划不符")
    labels = []
    for item in request["items"]:
        hit = [p for p in pads.values() if p["pin"] == item["pin"]]
        require(len(hit) == 1, "未读回对应测试点")
        p = hit[0]
        require(
            p["kind"] == 1
            and p["net"] == net
            and p["layer"] == item["layer"]
            and p["ref"] == ""
            and math.dist(p["xy"], item["xy"]) <= 0.003
            and p["shape"][0] == "ELLIPSE"
            and all(abs(d - rules.diameter) <= 0.003 for d in p["shape"][1:]),
            f"新增焊盘几何、类型、层或网络不符 {p['pin']}",
        )
        side = "top" if p["layer"] == 1 else "bottom"
        require(
            abs(p["mask"].get(side + "SolderMask", 0) - 0.05) < 0.003
            and p["mask"].get(side + "PasteMask", 0) < -rules.diameter / 2,
            "阻焊或锡膏扩展回读不符",
        )
        labels.append(p["label"])
    require(set(updated.labels) == set(original.labels) | set(labels), "可达端点集合异常")
    require(
        all(updated.columns[p] == value for p, value in original.columns.items()),
        "原有端点在相同故障下的指纹发生变化",
    )
    before = original.summary()
    after = updated.summary()
    require(
        after["metrics"] == plan["predicted"] and after["equivalence"] == plan["predicted_groups"],
        "实际与预期的分组不符",
    )
    return {
        "net": net,
        "comparison": "same_discrete_sites",
        "fixed_sites": fixed,
        "old_board": fingerprint(old),
        "new_board": fingerprint(new),
        "original_columns_preserved": len(original.columns),
        "original_pads_preserved": len(old["pads"]),
        "new_terminals": labels,
        "before": before["metrics"],
        "after": after["metrics"],
        "gain": plan["gain"],
        "before_groups": before["equivalence"],
        "after_groups": after["equivalence"],
        "old_checks": old["checks"],
        "new_checks": new["checks"],
    }


def read_revision(bridge, copy, project):
    """Fresh session. No pad creation or save operation in this path."""
    saved = digest(copy)
    with bridge.session(copy) as sid:
        raw = extract(bridge, sid, project, saved)
        new = normalize(raw)
        gerber = export_files(bridge, sid)
    return new, gerber


def run_eco(
    path: Path,
    destination: Path,
    net: str,
    spec: dict | None,
    rules: Rules,
    cli: str | None = None,
    scratch: Path | None = None,
    *,
    verify_existing: Path | None = None,
):
    """Write only in a new project copy, or audit a saved edit with no second write."""
    path = path.absolute()
    destination = destination.absolute()
    require(
        not destination.exists()
        and not destination.resolve().is_relative_to(path.parent.resolve()),
        "请使用工程外尚不存在的输出目录",
    )
    rules.check()
    if verify_existing is not None:
        verify_existing = verify_existing.absolute()
        require(path.resolve() != verify_existing.resolve(), "复查应分别指定原版和已保存的改版")
        require(
            not destination.resolve().is_relative_to(verify_existing.parent.resolve()),
            "复查输出目录不能位于改版工程内",
        )
        if scratch is not None:
            require(
                not scratch.resolve().is_relative_to(verify_existing.parent.resolve()),
                "临时目录不能位于改版工程内",
            )
        revision_hash = digest(verify_existing)
    original_hash = digest(path)
    old = capture(path, cli, scratch)
    copper = Copper(old, net)
    study = study_for(copper, spec)
    plan = optimize(copper, study, rules)
    request = edit_request(old, plan)
    bridge = Bridge(cli)
    destination.mkdir(parents=True, exist_ok=False)
    save_json(destination / "before.json", old)
    save_json(destination / "plan.json", plan)
    save_json(destination / "fixed-sites.json", {**study.topo.freeze(), "order": study.labels})
    require(original_hash == old["source"]["project_sha256"], "输入工程已变动")
    try:
        if verify_existing is not None:
            with isolated(verify_existing, scratch) as (copy, before):
                require(before == revision_hash, "复查期间改版文件发生变化")
                new, gerber = read_revision(bridge, copy, old["name"])
        else:
            copy = copy_project(path, destination / "board" / path.stem)
            require(original_hash == digest(copy), "输入工程已变动")
            try:
                with bridge.session(copy) as sid:
                    written = bridge.invoke(sid, Path(__file__).with_name("write_test.js"), request)
                    require(
                        written["drcGroups"] == 0 and written["ratlines"] == 0,
                        "新增点后出现 DRC 或飞线",
                    )
                new, gerber = read_revision(bridge, copy, old["name"])
            except CliError as exc:
                raise ProbeError(
                    f"{exc}。尚未确认改版。请勿重复写入。保留参数，改用新的 --dest "
                    f'并追加 --verify-existing "{copy}" 只读核对。'
                ) from exc
        verification = verify_revision(old, new, net, spec, rules)
        verification["gerber_flash_check"] = verify_flashes(
            gerber, request["items"], rules.diameter
        )
        verification["gerber_sha256"] = hashlib.sha256(gerber).hexdigest()
        verification["source_preserved"] = original_hash
        if verify_existing is not None:
            verification["revision_preserved"] = revision_hash
            verification["operation"] = "read_only_recheck"
    finally:
        require(original_hash == digest(path), "处理期间输入工程发生变化")
        if verify_existing is not None:
            require(revision_hash == digest(verify_existing), "处理期间改版工程发生变化")
    save_json(destination / "after.json", new)
    with (destination / "gerber.zip").open("xb") as file:
        file.write(gerber)
    save_json(destination / "verified.json", verification)
    return verification
