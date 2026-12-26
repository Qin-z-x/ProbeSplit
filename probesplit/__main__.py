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
from .session import read_evidence, report_text, save_evidence, study_for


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


def parser():
    p = ArgumentParser(prog="probesplit", description="断点罗盘 · 断电、未装件裸板的单开路诊断")
    p.add_argument("--version", action="version", version=__version__)
    s = p.add_subparsers(dest="action", required=True)
    export = s.add_parser("capture", help="在隔离副本上读取嘉立创 EDA 工程并交叉验证")
    common_eda(export)
    export.add_argument("-o", "--output", type=Path, required=True, help="新快照路径")
    inspect = s.add_parser("inspect", help="校验并列出快照网络")
    inspect.add_argument("board", type=Path)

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
    analysis("freeze", "导出固定物理故障清单")
    bench = analysis("benchmark", "独立删边复算与三种测量策略对比")
    bench.add_argument("--copper", action="store_true", help="另行对铜线缩短与过孔失联做几何复算")
    return p


def execute(args):
    if args.action == "capture":
        if args.output.exists() or args.output.resolve().is_relative_to(
            args.project.parent.resolve()
        ):
            raise ProbeError("请指定原工程目录外、尚不存在的快照路径")
        board = capture(args.project, args.cli, args.scratch)
        save_json(args.output, board)
        print(f"副本回读与输入完整性校验通过，已写入 {args.output}")
        describe(board)
    elif args.action == "inspect":
        describe(load(args.board))
    else:
        board = load(args.board)
        copper = Copper(board, args.net)
        spec = read_json(args.sites) if args.sites else None
        study = study_for(copper, spec)
        message = None
        if args.action == "freeze":
            payload = {**study.topo.freeze(), "order": study.labels}
        elif args.action == "benchmark":
            payload = assess(study, board if args.copper else None)
            message = json.dumps(
                {k: v for k, v in payload.items() if k != "runs"}, indent=2, ensure_ascii=False
            )
        else:
            rows, disabled = (
                read_evidence(read_json(args.replay), board, study) if args.replay else ([], [])
            )
            rows.extend(Reading((a, b), v) for a, b, v in args.read)
            require(args.undo <= len(rows) <= 512, "读数超过 512 条或撤销过多")
            rows = rows[: len(rows) - args.undo]
            disabled.extend(args.block)
            status = study.analyze(rows, disabled)
            payload = {"summary": study.summary(), "result": status}
            message = report_text(study, status)
            if args.save_log:
                save_json(args.save_log, save_evidence(board, study, rows, disabled))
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
        execute(args)
    except (ProbeError, OSError) as exc:
        print(f"无法继续 · {exc}", file=sys.stderr)
        return 2
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
