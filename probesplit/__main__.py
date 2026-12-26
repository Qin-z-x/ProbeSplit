"""ProbeSplit command-line application."""

import sys
from argparse import ArgumentParser
from pathlib import Path

from . import ProbeError, __version__
from .board import fingerprint, load, save_json
from .capture import capture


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
