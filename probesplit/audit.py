"""Compare design intent and manufactured-file geometry before single-net diagnosis."""

from __future__ import annotations

from .audit_geometry import EDGE_MM, ROUNDING_MM, changes, derive
from .audit_input import align, read_export
from .board import fingerprint, require, validate
from .partition import compare_partitions

OUTCOMES = {
    "changed_connections": "端点关系不同",
    "changed_copper": "端点关系相同，铜图有变化",
    "no_difference_found": "在本次范围内未发现差异",
}


def audit(board, art, *, fine_um=10, isolate_unnamed=False):
    validate(board)
    reference, tips, isolated = align(board, art, isolate_unnamed)
    labels = derive(art, tips, board["outline"], fine_um)
    result = compare_partitions(reference, labels, tips)
    geometry = changes(board, art)
    verdict = "no_difference_found"
    if result["status"] == "different":
        verdict = "changed_connections"
    elif geometry:
        verdict = "changed_copper"
    return {
        "schema": "probesplit.audit/1",
        "physical_test": False,
        "verdict": verdict,
        "board_sha256": fingerprint(board),
        "from_members": art.checksums,
        "grid_um": [fine_um, fine_um + 10],
        "vector_edge_um": [0, -round(EDGE_MM * 1000), round(EDGE_MM * 1000)],
        "rounding_um": round(ROUNDING_MM * 1000),
        "plated_holes": len(art.holes),
        "isolated_by_request": isolated,
        **result,
        "positive_copper_changes": geometry,
    }


def summary(data):
    c = data["counts"]
    lines = [
        "文件核对 · " + OUTCOMES[data["verdict"]],
        f"{c['terminals']} 个端点 · {c['pairs']} 对 · 设计 {c['networks']} 网 / 铜图 {c['components']} 组",
        (
            f"导通对 {c['design_connected']} → {c['artwork_connected']} · "
            f"应通未通 {c['open']} 对 · 意外连通 {c['short']} 对"
        ),
    ]
    if data["isolated_by_request"]:
        lines.append("按指定假设各自隔离 · " + "、".join(data["isolated_by_request"]))
    for item in data["findings"]:
        action = "应通未通" if item["kind"] == "open" else "意外连通"
        pairs = [" ↔ ".join(pair) for pair in item["witnesses"]]
        lines.append(
            f"{action} · {item['group']} · 涉及 {item['affected']} 对 · 例 " + "、".join(pairs)
        )
    for item in data["positive_copper_changes"]:
        kind = "缺铜" if item["kind"] == "missing" else "多铜"
        x, y, z, t = item["largest_bounds_mm"][0]
        lines.append(
            f"L{item['layer']} {kind} · {item['regions']} 区 · "
            f"最大区域外框 ({x:.3f}, {y:.3f})–({z:.3f}, {t:.3f}) mm"
        )
    lines.append(
        "仅对照端点关系及钻孔前正片。差异对数和区域数不能推断故障数。"
        "未做实物电测、阻焊或加工合格判定。"
    )
    return "\n".join(lines)


def run(args):
    import json

    from .board import load, save_json

    board = load(args.board)
    art = read_export(args.artwork, board)
    result = audit(board, art, fine_um=args.pitch_um, isolate_unnamed=args.isolate_unnamed)
    if args.html:
        from .audit_page import write_page

        if args.output:
            require(
                not args.output.exists() and args.output.resolve() != args.html.resolve(),
                "请为 JSON 与网页选择不同且未使用的文件名",
            )
        write_page(args.html, board, art, result)
    if args.output:
        save_json(args.output, result)
    print(json.dumps(result, indent=2, ensure_ascii=False) if args.json else summary(result))
    return int(result["verdict"] != "no_difference_found")
