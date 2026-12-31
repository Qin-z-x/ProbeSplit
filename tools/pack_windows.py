"""Build the source-only Windows kit. Never read cached dependencies or user boards."""

from __future__ import annotations

import hashlib
import zipfile
from argparse import ArgumentParser
from pathlib import Path

from windows import start

ROOT = Path(__file__).resolve().parents[1]
# This explicit list excludes untracked modules, builds, workspaces and reports.
MODULES = [
    "__init__",
    "__main__",
    "audit",
    "audit_geometry",
    "audit_input",
    "audit_page",
    "bench",
    "benchmark",
    "board",
    "bridge",
    "cam",
    "cam_input",
    "capture",
    "contact_html",
    "copper",
    "decision",
    "desktop",
    "eco",
    "gerber",
    "landings",
    "motion",
    "motion_page",
    "motion_run",
    "netcheck",
    "netcheck_review",
    "netcheck_cli",
    "netcheck_page",
    "partition",
    "planner",
    "recheck",
    "reference",
    "report",
    "web_assets",
    "session",
    "stencil",
    "survey",
    "witness",
]
STATIC = [
    "audit.html",
    "audit.css",
    "audit-core.js",
    "audit-draw.js",
    "audit-view.js",
    "bench.js",
    "board.js",
    "engine.js",
    "trials.js",
    "workspace.html",
    "workspace.css",
    "workspace.js",
    "ipc.html",
    "ipc.css",
    "ipc-input.js",
    "ipc-register.js",
    "ipc-review.js",
    "ipc-check.js",
    "ipc-game.js",
    "ipc-probe.js",
    "ipc-findings.js",
    "ipc-worker.js",
    "ipc-view.js",
    "fab.css",
    "fab.html",
    "eight.html",
    "eight.css",
    "eight-worker.js",
    "eight-core.js",
    "eight-view.js",
    "zipopen.html",
    "zipopen.css",
    "zipopen-worker.js",
    "zipopen-geometry.js",
    "zipopen-session.js",
    "zipopen-map.js",
    "zipopen-view.js",
    "contact.html",
    "contact.css",
    "contact-geometry.js",
    "contact-plan.js",
    "contact-review.js",
    "contact-notes.js",
    "contact-plot.js",
    "contact-worker.js",
    "contact-view.js",
    "fab-zip.js",
    "fab-parse.js",
    "fab-geometry.js",
    "fab-compare.js",
    "fab-facts.js",
    "fab-gap.js",
    "fab-gap-map.js",
    "fab-gap-view.js",
    "fab-gap.css",
    "fab-map.js",
    "fab-view.js",
    "fab-worker.js",
    "index.html",
    "insights.js",
    "lab.css",
    "lab.js",
    "motion.html",
    "motion.css",
    "motion-core.js",
    "motion-map.js",
    "motion-view.js",
    "netcheck.html",
    "netcheck.css",
    "netcheck-core.js",
    "netcheck-view.js",
    "style.css",
    "tips.js",
]
FILES = (
    "LICENSE",
    "Start-Windows.cmd",
    "plan/windows.md",
    "plan/netcheck.md",
    "plan/fab.md",
    "plan/ipc.md",
    "plan/gaps.md",
    "plan/eight.md",
    "plan/open.md",
    "plan/contact.md",
    "plan/touch.md",
    "plan/bench.md",
    "plan/blind.md",
    "windows/start.py",
    "windows/messages.json",
    "windows/runtime.lock.json",
    "probesplit/read_board.js",
    "probesplit/write_test.js",
    *(f"probesplit/{m}.py" for m in MODULES),
    *(f"probesplit/static/{asset}" for asset in STATIC),
    "examples/splitlab.json",
    "examples/pulse.json",
    "examples/pulse-ps1.json",
    "examples/bat.sites.json",
    "tools/three.cjs",
    "examples/SplitLab/SplitLab.eprj3",
    "examples/SplitLab/pcb/PCB1.epcb2",
    "examples/SplitLab/sch/Schematic1/P1.esch2",
    "examples/SplitLab/sch/Schematic1/Schematic1.ecfg",
    "docs/index.html",
    "docs/ProbeSplit.eext",
    "docs/practice.html",
    "docs/check.html",
    "docs/move.html",
    "docs/netcheck.html",
    "docs/inspect.html",
    "docs/ipc.html",
    "docs/eight.html",
    "docs/open.html",
    "docs/contact.html",
    "docs/blind.html",
    "docs/case.html",
    "docs/01-copper.png",
    "docs/02-matrix.png",
    "docs/03-loop.png",
)


def build(path: Path) -> str:
    if path.suffix.lower() != ".zip":
        raise ValueError("输出请使用 .zip")
    start.package_list()
    files = {}
    for name in FILES:
        source = ROOT / name
        if source.resolve() != source or not source.is_file() or name in files:
            raise ValueError(f"无法复核源文件 {name}")
        content = source.read_bytes()
        if name.endswith(".cmd"):
            if not content.isascii() or start.LOCK.encode("ascii") not in content:
                raise ValueError("启动器和运行依赖清单不匹配")
            content = content.replace(b"\r\n", b"\n").replace(b"\n", b"\r\n")
        elif name.endswith((".py", ".js", ".md", ".html", ".css")):
            content = content.replace(b"\r\n", b"\n")
        files[name] = content
    # Fixed ZIP metadata and uncompressed source avoid timestamp and zlib differences.
    with zipfile.ZipFile(path, "x") as out:
        for name, data in sorted(files.items()):
            info = zipfile.ZipInfo(name)
            info.create_system = 3
            info.external_attr = 0o100644 << 16
            out.writestr(info, data)
    with zipfile.ZipFile(path) as check:
        if sorted(files) != check.namelist() or any(check.read(n) != v for n, v in files.items()):
            raise ValueError("打包后的内容不一致")
    return hashlib.sha256(path.read_bytes()).hexdigest()


def main():
    parser = ArgumentParser(description="组装 Windows 便携入口与原始样板，不包含运行时")
    parser.add_argument("output", type=Path, help="新建 .zip 文件，拒绝覆盖")
    args = parser.parse_args()
    print(f"{build(args.output)}  {args.output.name}")


if __name__ == "__main__":
    main()
