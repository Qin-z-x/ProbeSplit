"""Account for every named net before opening the diagnostic workbench."""

from __future__ import annotations

from collections.abc import Callable
from pathlib import Path

from . import ProbeError
from .board import fingerprint, load, require, save_json, validate
from .cam_input import read_artwork
from .capture import capture
from .report import Bundle, write_report


def summarize(bundle: Bundle, board: dict, failed: dict[str, str]):
    """An inventory is for one physical revision; never count extra demos twice."""
    key = fingerprint(board)
    nets = named_nets(board)
    choices = {}
    for i, case in enumerate(bundle.cases):
        if case["board"] == key:
            require(case["net"] not in choices, "请为每个网络指定唯一的筛查清单")
            choices[case["net"]] = (i, case)
    require(
        set(choices).isdisjoint(failed) and set(choices) | set(failed) == set(nets),
        "筛查清单不完整",
    )
    rows = []
    for net in nets:
        if net in failed:
            rows.append({"net": net, "error": failed[net]})
            continue
        i, case = choices[net]
        matrix = case["matrix"]
        metrics = matrix["metrics"]
        rows.append(
            {
                "net": net,
                "index": i,
                "model": case["model"],
                "terminals": len(matrix["terminals"]),
                "positions": len(case["sites"]),
                "hidden": matrix["hidden"],
                "notes": matrix["notes"],
                "metrics": metrics,
                "gain": case["plan"]["gain"],
                "selected": case["plan"]["selected"],
                "manufacturing": case["manufacturing"],
            }
        )
    rows.sort(
        key=lambda x: (
            "error" in x,
            -len(x.get("hidden", [])),
            -x.get("gain", 0),
            -x.get("metrics", {}).get("ambiguous", 0),
            x["net"],
        )
    )
    entry = {
        "name": board["name"],
        "board": key,
        "nets": rows,
        "unnamed_pads": sum(not p["net"] for p in board["pads"]),
    }
    bundle.inventory.append(entry)
    return entry


def named_nets(board):
    return sorted(
        {q["net"] for group in ("traces", "pads", "vias") for q in board[group] if q["net"]}
    )


def build_inventory(
    board, *, verify=False, artwork=None, progress: Callable[[str], None] | None = None
):
    validate(board)
    bundle = Bundle()
    named = named_nets(board)
    require(len(named) <= 128, "整板筛查最多 128 个命名网络，请改用 report 指定单网")
    failed = {}
    for i, net in enumerate(named, 1):
        if progress:
            progress(f"正在检查 {net}   {i} / {len(named)}")
        try:
            bundle.add(
                board,
                net,
                verify=verify,
                artwork=artwork,
                title=net + " · 自动取样",
                guide="点击假设编号查看位置，或选择模拟故障后运行。",
            )
        except ProbeError as exc:
            failed[net] = str(exc)
    summarize(bundle, board, failed)
    bundle.initial = "overview"
    return bundle


def scan(
    source: Path,
    destination: Path,
    *,
    cli: str | None = None,
    scratch: Path | None = None,
    verify=False,
    artwork: Path | None = None,
    export_cam=False,
    progress=None,
):
    """Native inputs use an isolated copy. All outputs share a fresh directory."""
    source = source.absolute()
    destination = destination.absolute()
    is_native = source.suffix.lower() == ".eprj3"
    require(
        is_native or source.suffix.lower() == ".json",
        "请选择 .eprj3 工程索引或 ProbeSplit JSON 快照",
    )
    require(source.is_file() and not source.is_symlink(), "请选择本机已有的输入文件")
    require(not destination.exists(), "输出目录已存在，请选择新目录")
    require(
        not export_cam or (is_native and artwork is None),
        "导出制造包需要 .eprj3 且不能重复指定制造文件",
    )
    if is_native:
        require(
            not destination.resolve().is_relative_to(source.parent.resolve()),
            "输出目录不能位于原工程内部",
        )
    destination.mkdir(parents=True, exist_ok=False)
    if export_cam:
        artwork = destination / "gerber.zip"
    if is_native:
        if progress:
            progress("正在原厂客户端中打开临时副本并校验布线，请等待")
        board = capture(source, cli, scratch, output_cam=artwork if export_cam else None)
        save_json(destination / "board.json", board)
    else:
        board = load(source)
    cam = read_artwork(artwork) if artwork else None
    bundle = build_inventory(board, verify=verify, artwork=cam, progress=progress)
    inventory = bundle.inventory[0]
    result = {
        "schema": "probesplit.scan/1",
        **inventory,
        "cam_members": cam.checksums if cam else None,
        "passed": len(bundle.cases),
        "unavailable": len(inventory["nets"]) - len(bundle.cases),
    }
    save_json(destination / "inventory.json", result)
    if not bundle.cases:
        raise ProbeError("所有网络都无法判定，请查看 inventory.json 中各网原因")
    write_report(destination / "index.html", bundle)
    return result
