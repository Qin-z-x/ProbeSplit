"""Public CLI for fixed-table partition checks. Files and human input stay separate."""

from __future__ import annotations

import json
from pathlib import Path

from .audit import OUTCOMES, audit
from .audit_input import read_export
from .board import load, read_json, require, save_json
from .motion import ACCESS, Access
from .netcheck import alternative, make_table
from .netcheck_review import STATES, VALUES, from_artwork, manual_log, read_manual, review


def configure(commands):
    cli = commands.add_parser("netcheck", help="用最少固定笔数核对整板端点分组，可选容错一笔")
    cli.add_argument("board", type=Path, help="基准设计的板级快照 JSON")
    cli.add_argument("--one-error", action="store_true", help="整张表允许至多一笔通断记反")
    cli.add_argument("--access", choices=ACCESS, default="both", help="每一端点固定在一个面")
    cli.add_argument("--hold", nargs=2, metavar=("端点", "面"), help="固定一支表笔，面为 1 或 2")
    cli.add_argument("--min-diameter", type=float, default=0, help="可接受的最小接触直径 mm")
    cli.add_argument("--block", action="append", default=[], help="禁测端点，仍计入应覆盖的清单")
    cli.add_argument("--isolate-unnamed", action="store_true", help="明确各未命名焊盘都应独立")
    input_group = cli.add_mutually_exclusive_group()
    input_group.add_argument("--artwork", type=Path, help="从原厂双层制版文件复算整表")
    input_group.add_argument("--log", type=Path, help="导入本表的手动记录")
    input_group.add_argument("--read", action="append", choices=VALUES, help="按表顺序输入，可重复")
    input_group.add_argument("--omit", type=int, help="教学反例，假设删去第几行，从 1 开始")
    cli.add_argument("--pitch-um", type=int, help="仅限制版文件，首档栅格 10–20 µm")
    cli.add_argument("--save-log", type=Path, help="保存可重放的手动读数 JSON")
    cli.add_argument("--output", "-o", type=Path, help="保存核对报告 JSON")
    cli.add_argument("--html", type=Path, help="另存单文件离线核对页，含布局和读数")
    cli.add_argument("--json", action="store_true", help="打印完整 JSON")


def _check_args(args):
    paths = [f for f in (args.html, args.output, args.save_log) if f]
    unique = {p.resolve() for p in paths}
    require(len(unique) == len(paths), "不同输出请使用不同文件名")
    for path in paths:
        require(not path.exists() and not path.is_symlink(), f"{path.name} 已存在，请更换文件名")
        require(not unique.intersection(path.resolve().parents), "输出路径之间不能嵌套")
    if args.html:
        require(args.html.suffix.lower() == ".html", "网页请用 .html 文件名")
    if args.save_log:
        require(bool(args.read or args.log), "只可保存手动记录")
    if args.hold:
        require(args.hold[1] in ("1", "2"), "固定表笔的板面须为 1 或 2")
    if args.pitch_um is not None:
        require(args.artwork and 10 <= args.pitch_um <= 20, "栅格参数仅用于制造文件，范围 10–20 µm")


def build_report(board, args):
    access = Access(
        args.access,
        (args.hold[0], int(args.hold[1])) if args.hold else None,
        args.min_diameter,
        tuple(args.block),
    )
    table = make_table(
        board, errors=int(args.one_error), access=access, isolate_unnamed=args.isolate_unnamed
    )
    source = "plan"
    extra = {}
    values = []
    if args.omit is not None:
        extra["omission"] = alternative(table, args.omit)
        source = "counterexample"
    elif args.artwork:
        require(not table["blocked"], "接触限制使整表不可行，去掉 --artwork 查看不可区分示例")
        checks = audit(
            board,
            read_export(args.artwork, board),
            fine_um=args.pitch_um or 10,
            isolate_unnamed=args.isolate_unnamed,
        )
        values = from_artwork(table, checks)
        extra["audit"] = {k: checks[k] for k in ("verdict", "counts", "grid_um", "from_members")}
        source = "artwork"
    elif args.log or args.read:
        values = read_manual(table, read_json(args.log)) if args.log else args.read
        source = "manual"
    return {
        "schema": "probesplit.netcheck/1",
        "source": source,
        "physical_test": False,
        "table": table,
        "readings": values,
        "review": review(table, values),
        **extra,
    }


def describe_change(table, change):
    if change["kind"] == "merge":
        nets = [table["names"][group] for group in change["nets"]]
        return "把 " + " 与 ".join(nets) + " 合成一组"
    names = [table["points"][i]["label"] for i in change["members"]]
    return "让 " + "、".join(names) + " 从原网分开"


def summary(result):
    table = result["table"]
    answer = result["review"]
    budget = table["errors"]
    bound = table["bound"]
    title = {
        "plan": "测量计划",
        "manual": "手动录入（来源未经核验）",
        "artwork": "制版文件复算",
        "counterexample": "教学反例",
    }[result["source"]]
    lines = [
        (
            f"{title} · {len(table['points'])} 个端点 / {len(table['sets'])} 组 / "
            f"{table['all_pairs']} 对 · 最多 {budget} 笔读反"
        )
    ]
    if table["blocked"]:
        change = table["blocked"]
        lines.append(f"{STATES['blocked']}。{describe_change(table, change)}，可测的通断仍不变。")
    else:
        lines.append(
            f"最短固定表 {bound['total']} 笔 · 网内 {bound['within']} / 网间 {bound['between']}"
        )
        if "omission" in result:
            demo = result["omission"]
            lines.append(
                f"删除第 {demo['omitted']} 行后，{describe_change(table, demo['change'])}。"
            )
            if budget:
                lines.append(
                    f"设计读反第 {demo['flip_design'][0]} 行，另一分组读反第 "
                    f"{demo['flip_other'][0]} 行，其余记录完全相同。行号沿用原表。"
                )
            else:
                lines.append("两种接法在其余行的通断完全相同。")
        elif result["source"] != "plan":
            lines.append(STATES[answer["status"]])
            if answer["disagreements"]:
                lines.append("与设计不符的行号 · " + "、".join(map(str, answer["disagreements"])))
            reason = answer.get("explanation", {})
            if reason.get("cycle"):
                lines.append("原始读数的冲突环 · " + "、".join(map(str, reason["cycle"])))
            if result.get("audit"):
                lines.append("完整制造复算 · " + OUTCOMES[result["audit"]["verdict"]])
        if answer["next"] and "omission" not in result:
            i = answer["next"]
            labels = []
            for j in table["tests"][i - 1]:
                p = table["points"][j]
                face = "顶面" if p["face"] == 1 else "底面"
                labels.append(f"{p['label']} {face} ({p['xy'][0]:.3f}, {p['xy'][1]:.3f}) mm")
            lines.append(f"第 {i} 笔 · " + " ↔ ".join(labels))
    lines.append("只核对稳定、可传递的二值端点关系。不作铜图、漏电、耐压或加工合格判定。")
    lines.append("仅用于已断电、未装件、无外接的双层裸板。坐标为顶视图。")
    return "\n".join(lines)


def result_code(result):
    state = result["review"]["status"]
    if state == "blocked":
        return 2
    if state in ("inconsistent", "different"):
        return 1
    if result["source"] == "manual" and state == "partial":
        return 3
    if result.get("audit") and result["audit"]["verdict"] != "no_difference_found":
        return 1
    return 0


def run(args):
    _check_args(args)
    board = load(args.board)
    result = build_report(board, args)
    if args.html:
        from .netcheck_page import write_page

        write_page(args.html, board, result)
    if args.output:
        save_json(args.output, result)
    if args.save_log:
        save_json(args.save_log, manual_log(result["table"], result["readings"]))
    print(json.dumps(result, ensure_ascii=False, indent=2) if args.json else summary(result))
    return result_code(result)
