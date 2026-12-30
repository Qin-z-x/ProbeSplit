"""ProbeSplit command-line application."""

import json
import sys
from argparse import ArgumentParser
from pathlib import Path

from . import ProbeError, __version__
from .benchmark import assess
from .board import fingerprint, load, read_json, require, save_json
from .capture import capture
from .copper import Copper
from .decision import Reading
from .eco import run_eco, verify_revision
from .planner import Rules, optimize
from .report import Bundle, write_report
from .session import read_evidence, recheck_policy, report_text, save_evidence, study_for


def describe(board):
    groups = {}
    for p in board["pads"]:
        if p["net"]:
            groups[p["net"]] = groups.get(p["net"], 0) + 1
    print(f"{board['name']} / {board['pcb']}   {fingerprint(board)[:12]}")
    print(
        f"逻辑引脚 {len(board['pins'])}   物理焊盘 {len(board['pads'])}   "
        f"线段 {len(board['traces'])}   过孔 {len(board['vias'])}"
    )
    print("按网统计焊盘数（含不可探测焊盘）")
    print("   ".join(f"{k}×{groups[k]}" for k in sorted(groups)))


def common_eda(parser):
    parser.add_argument("project", type=Path, help="本地目录工程的 .eprj3 文件")
    parser.add_argument("--cli", help="lceda-pro 程序路径。也可用 JLCEDA_CLI")
    parser.add_argument("--scratch", type=Path, help="副本临时父目录，不能在原工程中")


def design_rules(plan):
    plan.add_argument("--diameter", type=float, default=0.8, help="圆形测试点直径 mm")
    plan.add_argument(
        "--clearance", type=float, default=0.25, help="测试点与其他铜、原焊盘和过孔的净距 mm"
    )
    plan.add_argument("--edge", type=float, default=0.5, help="测试点离板边最小净距 mm")
    plan.add_argument("--pitch", type=float, default=0.5, help="沿走线的采样间距上限 mm")
    plan.add_argument("--budget", type=int, default=1, help="最多添加 1–4 个点")
    plan.add_argument("--side", choices=("top", "bottom", "both"), default="both")


def rules_from(args):
    return Rules(args.diameter, args.clearance, args.edge, args.pitch, args.side, args.budget)


def parser():
    from .netcheck_cli import configure

    p = ArgumentParser(
        prog="probesplit", description="断点罗盘 · 裸板通断核对、单开路诊断与测试点规划"
    )
    p.add_argument("--version", action="version", version=__version__)
    s = p.add_subparsers(dest="action", required=True)
    configure(s)
    audit = s.add_parser("audit", help="逐对核对设计与制造文件的通断、跨网连接及铜图变化")
    audit.add_argument("board", type=Path, help="独立保存的设计快照 JSON")
    audit.add_argument("artwork", type=Path, help="嘉立创双层制造 ZIP 或受支持的文件目录")
    audit.add_argument("--pitch-um", type=int, default=10, help="首档栅格 10–20 µm，另一档加 10")
    audit.add_argument("--isolate-unnamed", action="store_true", help="逐个视未命名端点为独立单点")
    audit.add_argument("--json", action="store_true", help="打印完整的机器可读结果")
    audit.add_argument("--output", "-o", type=Path, help="另存新的 JSON 结果文件")
    audit.add_argument("--html", type=Path, help="另存本地交互式铜图报告，含板图与网名")
    desktop = s.add_parser("desktop", help="打开本地选板窗口，生成离线诊断台")
    desktop.add_argument("source", type=Path, nargs="?", help="预选原生工程或快照，不自动执行")
    desktop.add_argument("--folder", type=Path, default=Path("out"), help="每次检查的输出父目录")
    desktop.add_argument("--cli", help="嘉立创 EDA 专业版程序路径")
    export = s.add_parser("capture", help="在隔离副本上读取嘉立创 EDA 工程并交叉验证")
    common_eda(export)
    export.add_argument("-o", "--output", type=Path, required=True, help="新快照路径")
    bench = s.add_parser("bench", help="从工程副本生成已核对制版数据的本机落针页")
    common_eda(bench)
    bench.add_argument("-o", "--output", type=Path, required=True, help="工程目录外的新 .html 文件")
    bench.add_argument(
        "--isolate-unnamed",
        action="store_true",
        help="仅在确认每个未命名焊盘都应独立后使用",
    )
    inspect = s.add_parser("inspect", help="校验并列出快照网络")
    inspect.add_argument("board", type=Path)
    survey = s.add_parser("scan", help="从原生工程或快照逐网生成检查清单与离线诊断台")
    survey.add_argument("source", type=Path, help=".eprj3 工程索引或 JSON 快照")
    survey.add_argument("--dest", type=Path, required=True, help="工程以外的新目录")
    survey.add_argument("--scratch", type=Path, help="工程副本的临时父目录")
    survey.add_argument("--cli", help="嘉立创 EDA 专业版程序路径")
    survey.add_argument("--copper", action="store_true", help="独立几何与测量策略复算")
    cam_options = survey.add_mutually_exclusive_group()
    cam_options.add_argument("--artwork", type=Path, help="现有制造包或四项文件目录")
    cam_options.add_argument(
        "--export-cam", action="store_true", help="从原生工程副本导出制造包并逐网复算"
    )
    view = s.add_parser("report", help="输出无需服务或联网的自包含 HTML 诊断台")
    view.add_argument("board", type=Path)
    view.add_argument("--net", "-n", required=True)
    view.add_argument("--sites", type=Path)
    view.add_argument("-o", "--output", type=Path, required=True)
    view.add_argument("--copper", action="store_true", help="加入逐故障铜几何验证与步数对比")
    view.add_argument("--artwork", type=Path, help="额外用两种栅格间距复算制造文件")

    def analysis(name, desc):
        cmd = s.add_parser(name, help=desc)
        cmd.add_argument("board", type=Path)
        cmd.add_argument("--net", "-n", required=True)
        cmd.add_argument("--sites", type=Path, help="指定故障清单，默认自动生成")
        cmd.add_argument("--json", action="store_true", help="输出机器可读 JSON")
        cmd.add_argument("--output", "-o", type=Path, help="另存新的结果 JSON 文件")
        return cmd

    diag = analysis("diagnose", "输入通、断或跳过并建议下一次测量")
    diag.add_argument(
        "--read", nargs=3, metavar=("P", "Q", "open|closed|skip"), action="append", default=[]
    )
    diag.add_argument("--block", action="append", default=[])
    diag.add_argument("--replay", type=Path)
    diag.add_argument("--save-log", type=Path)
    diag.add_argument("--undo", action="count", default=0)
    mode = diag.add_mutually_exclusive_group()
    mode.add_argument(
        "--allow-one-error", action="store_true", default=None, help="复核整轮至多一条错误读数"
    )
    mode.add_argument(
        "--strict",
        dest="allow_one_error",
        action="store_false",
        default=None,
        help="要求每条都正确，覆盖回放设置",
    )
    analysis("freeze", "导出固定物理故障清单")
    motion = analysis("motion", "按可用板面对照测量笔数与表笔落针次数")
    motion.add_argument("--html", type=Path, help="另存独立工位页，包含网名、布局与已输入读数")
    motion.add_argument(
        "--access",
        choices=("both", "same", "top", "bottom"),
        default="both",
        help="可跨面 / 每笔同面 / 仅顶面 / 仅底面",
    )
    motion.add_argument(
        "--hold", nargs=2, metavar=("LABEL", "FACE"), help="固定一支表笔，指定端点和板面 1 或 2"
    )
    motion.add_argument("--block", action="append", default=[], help="屏蔽指定端点，可重复")
    motion.add_argument("--min-diameter", type=float, default=0, help="可接受的落针区最小直径 mm")
    motion.add_argument(
        "--strategy",
        choices=("original", "readings", "landings"),
        help="按哪棵建议树逐笔记录，默认落针优先",
    )
    walk = motion.add_mutually_exclusive_group()
    walk.add_argument("--truth", help="模拟指定假设的完整测量过程")
    walk.add_argument(
        "--read",
        choices=("open", "closed"),
        action="append",
        default=[],
        help="按建议顺序追加一个通断值，可重复",
    )
    tips = analysis("tips", "列出各焊盘的建议落针区，按需对照铜层、金属化钻孔、飞针与阻焊")
    tips.add_argument("--artwork", type=Path, help="含顶底阻焊的嘉立创制造包或六个原始文件的目录")
    plan = analysis("plan", "按新增可区分假设对数排序可行测试点")
    design_rules(plan)
    eco = s.add_parser("eco", help="在新副本中加测试点，落盘重开并核对制造闪绘")
    common_eda(eco)
    eco.add_argument("--net", "-n", required=True)
    eco.add_argument("--sites", type=Path)
    eco.add_argument("--dest", type=Path, required=True)
    eco.add_argument(
        "--verify-existing",
        type=Path,
        metavar="REVISION.eprj3",
        help="只读复核已保存的改版，重新读取两个工程的副本，不写入测试点",
    )
    design_rules(eco)
    check = analysis("compare", "复查两份固定故障集的工程快照")
    check.add_argument("after", type=Path)
    design_rules(check)
    bench = analysis("benchmark", "独立删边复算与三种测量策略对比")
    bench.add_argument("--copper", action="store_true", help="另行对铜线缩短与过孔失联做几何复算")
    witness = analysis("cam", "用光绘铜层、钻孔和飞针表独立复算通断指纹")
    witness.add_argument(
        "artwork", type=Path, help="受支持的嘉立创 Gerber 压缩包或四个原始文件的目录"
    )
    witness.add_argument("--pitch-um", type=int, default=20, help="栅格间距 10–40 µm")
    return p


def execute(args):
    if args.action == "netcheck":
        from .netcheck_cli import run

        return run(args)
    if args.action == "audit":
        from .audit import run

        return run(args)
    if args.action == "desktop":
        from .desktop import launch

        launch(args.source, args.folder, args.cli)
    elif args.action == "scan":
        from .survey import scan

        info = scan(
            args.source,
            args.dest,
            cli=args.cli,
            scratch=args.scratch,
            verify=args.copper,
            artwork=args.artwork,
            export_cam=args.export_cam,
            progress=lambda msg: print(msg, file=sys.stderr, flush=True),
        )
        print(
            f"可分析 {info['passed']} 网 · 未判定 {info['unavailable']} 网。详情见 {args.dest / 'index.html'}"
        )
    elif args.action == "bench":
        from .bench import generate

        receipt = generate(
            args.project,
            args.output,
            args.cli,
            args.scratch,
            isolate_unnamed=args.isolate_unnamed,
        )
        print(
            f"已核对 {receipt['counts']['pairs']} 对端点、{receipt['masks']} 处开窗"
            f" · 按要求视作独立的未命名焊盘 {receipt['isolated']} 个"
        )
        print(f"仅做文件复算。页面含板图与网名，请勿公开。已写入 {args.output}")
    elif args.action == "capture":
        if args.output.exists() or args.output.resolve().is_relative_to(
            args.project.parent.resolve()
        ):
            raise ProbeError("请指定原工程目录外、尚不存在的快照路径")
        board = capture(args.project, args.cli, args.scratch)
        save_json(args.output, board)
        print(f"副本回读与输入完整性校验通过，已写入 {args.output}")
        describe(board)
    elif args.action == "eco":
        spec = read_json(args.sites) if args.sites else None
        summary = run_eco(
            args.project,
            args.dest,
            args.net,
            spec,
            rules_from(args),
            args.cli,
            args.scratch,
            verify_existing=args.verify_existing,
        )
        mode = "只读复查" if args.verify_existing else "工程副本"
        print(f"{mode}、回读与闪绘核对通过 · 额外区分 {summary['gain']} 对假设")
        print(args.dest / "verified.json")
    elif args.action == "inspect":
        describe(load(args.board))
    elif args.action == "report":
        from .cam_input import read_artwork

        bundle = Bundle()
        bundle.add(
            load(args.board),
            args.net,
            spec=read_json(args.sites) if args.sites else None,
            verify=args.copper,
            artwork=read_artwork(args.artwork) if args.artwork else None,
        )
        write_report(args.output, bundle)
        print(f"离线诊断台已写入 {args.output}，含整板铜几何，仅向有权查看者分享。")
    else:
        board = load(args.board)
        copper = Copper(board, args.net)
        spec = read_json(args.sites) if args.sites else None
        study = study_for(copper, spec)
        message = None
        if args.action == "freeze":
            payload = {**study.topo.freeze(), "order": study.labels}
        elif args.action == "motion":
            from .motion_run import process

            payload, message = process(args, board, copper, study)
        elif args.action == "tips":
            from .cam_input import read_artwork
            from .landings import check_landings

            payload = {
                "schema": "probesplit.tips/1",
                "board": fingerprint(board),
                "net": args.net,
                "coordinates": "top view, X right, Y up",
                "units": "mm",
                "physical_test": False,
                "contacts": copper.contacts,
                "blocked": study.topo.blocked,
            }
            lines = [f"{args.net} · 原设计坐标 mm · L1 顶面 / L2 底面 · 断电、无外接的未装配裸板"]
            if args.artwork:
                art = read_artwork(args.artwork, masks=True)
                checks = check_landings(art, board, copper.contacts)
                payload.update({"checks": checks, "from_members": art.checksums})
                lines.append(f"{len(checks)} 个落针区通过制造文件核对，未做实测。")
            else:
                lines.append("仅按快照预测，开窗、钻孔和实物可达性需另核。")
            for label in study.labels:
                for side, loc in copper.contacts[label].items():
                    x, y = loc["xy"]
                    lines.append(
                        f"{label}  L{side}  X {x:.4f}  Y {y:.4f}  建议区半径 {loc['radius']:.4f}"
                    )
            lines.extend(f"{p} · 禁用 · {reason}" for p, reason in study.topo.blocked.items())
            message = "\n".join(lines)
        elif args.action == "cam":
            from .cam import compare_cam
            from .cam_input import read_artwork

            payload = compare_cam(read_artwork(args.artwork), board, study, args.pitch_um)
            message = (
                f"{args.net} · {args.pitch_um} µm 制造图栅格复算 · "
                f"逐位相符 {payload['checked_bits']} 项 · {payload['registered_holes']} 个孔。仅为文件验证。"
            )
        elif args.action == "compare":
            payload = verify_revision(board, load(args.after), args.net, spec, rules_from(args))
        elif args.action == "plan":
            payload = optimize(copper, study, rules_from(args))
            prev, nxt = payload["before"], payload["predicted"]
            message = (
                f"{args.net} · 采样 {payload['sampled']}  通过几何筛选 {payload['feasible']}  "
                f"有区分收益 {payload['positive']}\n"
                f"可区分假设对 {prev['distinguished']}/{prev['pairs']} → "
                f"{nxt['distinguished']}/{nxt['pairs']}  （几何预测，尚需 EDA 复查）"
            )
            for i, point in enumerate(payload["selected"], 1):
                x, y = point["xy"]
                message += f"\nPS{i}  L{point['layer']}  ({x:.4f}, {y:.4f}) mm  独立收益 +{point['single_gain']}"
            if not payload["selected"]:
                message += "\n当前条件下未找到有收益的测试点。"
        elif args.action == "benchmark":
            payload = assess(study, board if args.copper else None)
            message = json.dumps(
                {k: v for k, v in payload.items() if k != "runs"}, indent=2, ensure_ascii=False
            )
        else:
            check = False
            if args.replay:
                log = read_json(args.replay)
                rows, disabled = read_evidence(log, board, study)
                check = recheck_policy(log)
            else:
                rows, disabled = [], []
            if args.allow_one_error is not None:
                check = args.allow_one_error
            rows.extend(Reading((a, b), v) for a, b, v in args.read)
            require(args.undo <= len(rows) <= 512, "读数超过 512 条或撤销过多")
            rows = rows[: len(rows) - args.undo]
            disabled.extend(args.block)
            status = study.analyze(rows, disabled, allow_one_error=check)
            payload = {"summary": study.summary(), "result": status}
            message = report_text(study, status)
            if any(row.source == "simulation" for row in rows):
                message = "本轮包含模拟读数，不属于实物测量记录。\n" + message
                payload["includes_simulation"] = True
            inverted = [i for i, row in enumerate(rows, 1) if row.inverted]
            if inverted:
                payload["simulation_inversions"] = inverted
                message = (
                    "模拟记录标注了翻转的行号 "
                    + "、".join(map(str, inverted))
                    + "。此标记不参与求解。\n"
                    + message
                )
            if args.save_log:
                save_json(
                    args.save_log,
                    save_evidence(board, study, rows, disabled, allow_one_error=check),
                )
        if args.output:
            save_json(args.output, payload)
        print(
            json.dumps(payload, indent=2, ensure_ascii=False)
            if args.json or message is None
            else message
        )


def main(argv=None):
    args = parser().parse_args(argv)
    try:
        return execute(args) or 0
    except (ProbeError, OSError) as exc:
        print(f"无法继续 · {exc}", file=sys.stderr)
        return 2


if __name__ == "__main__":
    raise SystemExit(main())
