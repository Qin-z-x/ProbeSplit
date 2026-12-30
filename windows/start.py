"""Application-local Python for the Windows edition.

Start-Windows.cmd checks the interpreter before this file can run. This module
has no downloader. It handles only the two exact, unpack-only wheels saved
alongside the app. It has no access to the system's site-packages.
"""

from __future__ import annotations

import hashlib
import json
import os
import stat
import sys
import zipfile
from pathlib import Path, PurePosixPath

ROOT = Path(__file__).resolve().parents[1]
LOCAL = ROOT / "win-local"
ARCHIVES = LOCAL / "archives"
LIB = LOCAL / "packages-3.14-2.5.5-2.2.0"
LOCK = "eb7004a05c7cf95f44427f5ded3c33d3f5eb108050bd146dcc3fb7fd9a92a188"


def ensure(value, reason):
    if not value:
        raise ValueError(reason)


def regular(item, folder=False):
    attrs = item.lstat()
    ensure(
        not stat.S_ISLNK(attrs.st_mode)
        and not getattr(attrs, "st_file_attributes", 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT
        and (stat.S_ISDIR if folder else stat.S_ISREG)(attrs.st_mode),
        f"不是普通文件或目录 {item.name}",
    )


def package_list():
    raw = (ROOT / "windows/runtime.lock.json").read_bytes()
    ensure(hashlib.sha256(raw).hexdigest() == LOCK, "依赖清单和当前版本不符")
    return json.loads(raw)


def protected_archive(folder, pkg):
    path = folder / pkg["file"]
    regular(path)
    ensure(path.stat().st_size == pkg["bytes"], f"文件长度不符 {path.name}")
    data = path.read_bytes()
    ensure(hashlib.sha256(data).hexdigest() == pkg["sha256"], f"文件摘要不符 {path.name}")
    return data


def expand_or_match(archives, target):
    """A strict subset for these wheel files. Never load .pth, entry points or installers."""
    from io import BytesIO

    create = not target.exists()
    if create:
        target.mkdir(exist_ok=False)
    regular(target, folder=True)
    files, dirs = set(), set()
    for payload in archives:
        with zipfile.ZipFile(BytesIO(payload)) as pack:
            for member in pack.infolist():
                name = member.filename
                path = PurePosixPath(name)
                ensure(
                    not path.is_absolute()
                    and path.parts
                    and ".." not in path.parts
                    and "\\" not in name
                    and ":" not in name
                    and path.as_posix() == name.removesuffix("/")
                    and not stat.S_ISLNK(member.external_attr >> 16)
                    and not path.parts[0].endswith(".data")
                    and path.suffix.lower() != ".pth",
                    "文件超出简化的 wheel 解包范围",
                )
                dest = target / path
                parents = path.parts if member.is_dir() else path.parts[:-1]
                parent = target
                for part in parents:
                    parent /= part
                    if parent not in dirs:
                        if create:
                            parent.mkdir(exist_ok=False)
                        regular(parent, folder=True)
                        dirs.add(parent)
                if member.is_dir():
                    continue
                ensure(dest not in files, "压缩包内有重复文件")
                files.add(dest)
                data = pack.read(member)
                if create:
                    with dest.open("xb") as stream:
                        stream.write(data)
                regular(dest)
                ensure(
                    dest.stat().st_size == len(data) and dest.read_bytes() == data,
                    f"本地模块与固定版不符 {dest.name}",
                )
    # Walk only verified directories. Reject unlisted siblings before importing.
    allowed = files | dirs
    for folder in dirs | {target}:
        ensure(all(p in allowed for p in folder.iterdir()), "本地模块目录中存在额外文件")
    return len(files)


def prepare():
    ensure(
        sys.version_info[:3] == (3, 14, 11)
        and sys.flags.isolated
        and sys.flags.dont_write_bytecode,
        "请用 Start-Windows.cmd 从隔离目录启动",
    )
    regular(LOCAL, True)
    regular(ARCHIVES, True)
    exe = LOCAL / "python-3.14.11" / "python.exe"
    ensure(Path(sys.executable).resolve() == exe.resolve(), "启动目录不匹配")
    packages = package_list()
    count = expand_or_match((protected_archive(ARCHIVES, p) for p in packages[1:]), LIB)
    # Use the application root explicitly, regardless of the caller's working directory.
    sys.path.extend([str(LIB), str(ROOT)])
    import numpy
    import shapely

    import probesplit

    for dep, release in ((numpy, "2.5.5"), (shapely, "2.2.0")):
        ensure(
            Path(dep.__file__).resolve().is_relative_to(LIB) and dep.__version__ == release,
            "第三方库来源不符",
        )
    ensure(
        Path(probesplit.__file__).resolve().parent == ROOT / "probesplit",
        "未加载本目录的 ProbeSplit",
    )
    temp = LOCAL / "temp"
    temp.mkdir(exist_ok=True)
    regular(temp, True)
    os.environ["TEMP"] = os.environ["TMP"] = str(temp)
    print(
        f"  ProbeSplit {probesplit.__version__}   /   Python {sys.version.split()[0]}   /   校验 {count} 个模块文件"
    )


def choose(title, ext, initial):
    """Ask the native Unicode file chooser for one existing file. No shell command."""
    import ctypes as ct
    from ctypes import wintypes as w

    class OpenFileName(ct.Structure):
        _fields_ = [
            ("lStructSize", w.DWORD),
            ("hwndOwner", w.HWND),
            ("hInstance", w.HINSTANCE),
            ("lpstrFilter", w.LPCWSTR),
            ("lpstrCustomFilter", w.LPWSTR),
            ("nMaxCustFilter", w.DWORD),
            ("nFilterIndex", w.DWORD),
            ("lpstrFile", w.LPWSTR),
            ("nMaxFile", w.DWORD),
            ("lpstrFileTitle", w.LPWSTR),
            ("nMaxFileTitle", w.DWORD),
            ("lpstrInitialDir", w.LPCWSTR),
            ("lpstrTitle", w.LPCWSTR),
            ("Flags", w.DWORD),
            ("nFileOffset", w.WORD),
            ("nFileExtension", w.WORD),
            ("lpstrDefExt", w.LPCWSTR),
            ("lCustData", w.LPARAM),
            ("lpfnHook", ct.c_void_p),
            ("lpTemplateName", w.LPCWSTR),
            ("pvReserved", ct.c_void_p),
            ("dwReserved", w.DWORD),
            ("FlagsEx", w.DWORD),
        ]

    ensure(ct.sizeof(OpenFileName) == 152, "仅支持 x64 原生文件对话框")
    dialog = ct.WinDLL("comdlg32", winmode=0x800)
    select = dialog.GetOpenFileNameW
    select.argtypes = [ct.POINTER(OpenFileName)]
    select.restype = w.BOOL
    code = dialog.CommDlgExtendedError
    code.argtypes = []
    code.restype = w.DWORD
    buf = ct.create_unicode_buffer(32768)
    spec = OpenFileName()
    spec.lStructSize = ct.sizeof(OpenFileName)
    spec.lpstrTitle = title
    spec.lpstrInitialDir = str(initial)
    spec.lpstrFilter = f"{title} ({ext})\0{ext}\0\0"
    spec.nFilterIndex = 1
    spec.lpstrFile = ct.cast(buf, w.LPWSTR)
    spec.nMaxFile = len(buf)
    # Existing path + file, Explorer UI, no recent list or change to working directory.
    spec.Flags = 0x1000 | 0x800 | 0x80000 | 0x02000000 | 0x8 | 0x4
    if not select(ct.byref(spec)):
        error = code()
        ensure(error == 0, f"文件选择器错误 {error}")
        return None
    return Path(buf.value)


def local_cli():
    value = os.environ.get("JLCEDA_CLI")
    if value and Path(value).is_absolute() and Path(value).is_file():
        candidate = Path(value)
    else:
        candidate = choose(
            "请选择官方嘉立创 EDA 专业版程序", "lceda-pro.exe", Path(os.environ["ProgramFiles"])
        )
    if candidate is None:
        return None
    ensure(
        candidate.name.lower() == "lceda-pro.exe"
        and candidate.is_absolute()
        and candidate.is_file(),
        "请选择官方 lceda-pro.exe",
    )
    regular(candidate)
    print("  客户端", candidate)
    print("  原厂程序会使用本机已有的登录与联网设置，请确认工程允许在此环境打开。")
    return (
        str(candidate)
        if input("  确认这是可信的官方程序，并打开工程副本？ [y/N] ").strip().lower() == "y"
        else None
    )


def inspect_board(source, cli=None):
    from probesplit.desktop import Request
    from probesplit.survey import scan

    out = LOCAL / "reports"
    out.mkdir(exist_ok=True)
    regular(out, True)
    req = Request(source, out, cli)
    destination = req.destination()
    print("  新报告目录", destination, flush=True)
    result = scan(
        req.source,
        destination,
        cli=req.cli,
        scratch=destination / "work",
        verify=True,
        export_cam=req.native,
        progress=lambda text: print("  " + text, flush=True),
    )
    print(f"  完成　可分析 {result['passed']} 网　未判定 {result['unavailable']} 网")
    print("  报告含布局信息，请仅在有权限的范围内使用。")
    return destination / "index.html"


def project_contact(source, cli):
    from probesplit.bench import generate
    from probesplit.desktop import Request

    def ask(labels):
        print("  这些焊盘没有网名", "、".join(labels))
        print("  请对照原理图。选择 N 将停止生成，不确定时请直接回车。")
        return input("  确认以上焊盘都应各自独立？ [y/N] ").strip().lower() == "y"

    regular(source)
    out = LOCAL / "reports"
    out.mkdir(exist_ok=True)
    regular(out, True)
    dest = Request(source, out, cli).destination()
    page = dest / "contact.html"
    print("  正在打开工程副本、导出并核对制版数据，请稍候。", flush=True)
    receipt = generate(source, page, cli, dest / "work", confirm_unnamed=ask)
    print(f"  已核对 {receipt['counts']['pairs']} 对端点、{receipt['masks']} 处开窗")
    print("  仅做文件复算。页面含板图与网名，请勿公开。")
    return page


def compare_files(source, archive, *, isolate_unnamed=False, pitch_um=10):
    """Compare a saved design with a separate native manufacturing export."""
    from probesplit.audit import audit, summary
    from probesplit.audit_input import read_export
    from probesplit.audit_page import write_page
    from probesplit.board import load, save_json
    from probesplit.desktop import Request

    regular(source)
    regular(archive)
    ensure(
        source.suffix.lower() == ".json" and archive.suffix.lower() == ".zip",
        "请依次选择设计快照 JSON 和双层制版 ZIP",
    )
    board = load(source)
    art = read_export(archive, board)
    report = audit(board, art, fine_um=pitch_um, isolate_unnamed=isolate_unnamed)
    out = LOCAL / "reports"
    out.mkdir(exist_ok=True)
    regular(out, True)
    dest = Request(source, out).destination()
    dest.mkdir(exist_ok=False)
    regular(dest, True)
    save_json(dest / "audit.json", report)
    write_page(dest / "index.html", board, art, report)
    print("\n" + summary(report))
    print("  报告含板图与网名，只保存在本地。")
    return dest / "index.html"


def choose_comparison():
    source = choose("选择原设计的 ProbeSplit 快照", "*.json", ROOT / "examples")
    if source is None:
        return None
    archive = choose("选择待查的嘉立创双层制版 ZIP", "*.zip", source.parent)
    if archive is None:
        return None
    from probesplit.board import load

    unnamed = [p["label"] for p in load(source)["pads"] if not p["net"]]
    if unnamed:
        print("  未命名端点", "、".join(unnamed))
        if input("  确认每个未命名端点都应独立隔离？ [y/N] ").strip().lower() != "y":
            return None
    value = input("  栅格间距，回车 10 / 20 µm，输入 2 选较大板 20 / 30 µm   ").strip()
    ensure(value in ("", "1", "2"), "请输入 1、2 或回车")
    return compare_files(
        source, archive, isolate_unnamed=bool(unnamed), pitch_um=20 if value == "2" else 10
    )


def choose_access():
    from probesplit.motion import ACCESS

    mode = input("  板面　1 可跨面　2 每笔同面　3 仅顶面　4 仅底面　回车默认 1   ").strip() or "1"
    ensure(mode in ("1", "2", "3", "4"), "板面选项无效")
    return ACCESS[int(mode) - 1]


def choose_motion():
    """Build an offline workbench for a single net on a local snapshot."""
    source = choose("选择 ProbeSplit 板级快照 JSON", "*.json", ROOT / "examples")
    if source is None:
        return None
    from probesplit.board import load, save_json
    from probesplit.copper import Copper
    from probesplit.desktop import Request
    from probesplit.motion import Access
    from probesplit.motion_page import write_page
    from probesplit.motion_run import caption, case_for, plan_report
    from probesplit.session import study_for
    from probesplit.survey import named_nets

    regular(source)
    ensure(source.suffix.lower() == ".json", "请选择板级 JSON 快照")
    board = load(source)
    names = named_nets(board)
    ensure(names, "未找到可选网络")
    print("  可选网络", "　".join(f"{i} {n}" for i, n in enumerate(names, 1)))
    picked = input("  输入网络编号，回车取消   ").strip()
    if not picked:
        return None
    ensure(picked in {str(i) for i in range(1, len(names) + 1)}, "请输入列表中的编号")
    copper = Copper(board, names[int(picked) - 1])
    study = study_for(copper)
    mode = choose_access()
    case = case_for(board, copper, study)
    report = plan_report(case, Access(mode))
    out = LOCAL / "reports"
    out.mkdir(exist_ok=True)
    regular(out, True)
    dest = Request(source, out).destination()
    dest.mkdir(exist_ok=False)
    regular(dest, True)
    save_json(dest / "motion.json", report)
    write_page(dest / "index.html", board, case, report)
    print(caption(report))
    print("  本地报告含板图与网名。手动读数只留在页面，请另行导出保存。")
    return dest / "index.html"


def choose_netcheck():
    """Manual worksheet or CAM replay, using the CLI's exact table and report."""
    source = choose("选择原设计的 ProbeSplit 快照 JSON", "*.json", ROOT / "examples")
    if source is None:
        return None
    from probesplit.__main__ import parser
    from probesplit.board import load, save_json
    from probesplit.desktop import Request
    from probesplit.netcheck_cli import build_report, summary
    from probesplit.netcheck_page import write_page

    regular(source)
    ensure(source.suffix.lower() == ".json", "请选择板级 JSON 快照")
    board = load(source)
    options = ["netcheck", str(source.resolve())]
    unnamed = [p["label"] for p in board["pads"] if not p["net"]]
    if unnamed:
        print("  未命名端点", "、".join(unnamed))
        if input("  确认每个未命名端点都应独立隔离？ [y/N] ").strip().lower() != "y":
            return None
        options.append("--isolate-unnamed")
    print("  1 手动录入，读数准确　　　　2 手动录入，整表至多记反一笔")
    print("  3 用双层制版 ZIP 复算准确表　4 用双层制版 ZIP 复算容错表")
    mode = input("  选择 1–4，回车默认 1   ").strip() or "1"
    ensure(mode in ("1", "2", "3", "4"), "测量表选项无效")
    if mode in ("2", "4"):
        options.append("--one-error")
    if mode in ("3", "4"):
        archive = choose("选择待查的嘉立创双层制版 ZIP", "*.zip", source.parent)
        if archive is None:
            return None
        regular(archive)
        ensure(archive.suffix.lower() == ".zip", "请选择原厂双层制版 ZIP")
        options.extend(["--artwork", str(archive.resolve())])
    options.extend(["--access", choose_access()])
    report = build_report(board, parser().parse_args(options))
    out = LOCAL / "reports"
    out.mkdir(exist_ok=True)
    regular(out, True)
    dest = Request(source, out).destination()
    dest.mkdir(exist_ok=False)
    regular(dest, True)
    save_json(dest / "netcheck.json", report)
    write_page(dest / "index.html", board, report)
    print(summary(report))
    print("  报告含板图与网名。手动录入后请在关闭页面前导出记录。")
    return dest / "index.html"


def menu():
    print("""
  只使用可信的工程和官方客户端。原生文件须先在编辑器内保存、关闭。
  支持无源、未装件、无外接通路的双层裸板。仅做文件分析和模拟。

  1   复算三网样板              2   复算 555 全板快照
  3   选择自己的工程或快照       4   用官方客户端复查原生样板
  5   打开离线诊断台            6   打开十六区练习板
  7   打开九焊盘挑战            8   核对设计快照与制版 ZIP
  9   试试两支表笔的测法       10   用自己的快照规划测量
  11  九个焊盘最少测几笔       12   用自己的快照核对整板端点
  13  浏览器本机自查制版 ZIP     14   只测八对，换掉最近的一对？
  15  直接用制版 ZIP 查开路      16   落针余量 · 焊盘、阻焊与孔边
  17  从原生工程生成本机落针页    18   四种断法，六笔读数都一样
  19  核对 IPC 网表与制版 ZIP
  0   退出
""")
    while True:
        action = input("  请选择 0–19，回车默认 1   ").strip() or "1"
        if action == "0":
            return
        try:
            if action in ("5", "6", "7", "9", "11", "13", "14", "15", "16", "18", "19"):
                leaf = {
                    "5": "index.html",
                    "6": "practice.html",
                    "7": "check.html",
                    "9": "move.html",
                    "11": "netcheck.html",
                    "13": "inspect.html",
                    "14": "eight.html",
                    "15": "open.html",
                    "16": "contact.html",
                    "18": "blind.html",
                    "19": "ipc.html",
                }[action]
                os.startfile(ROOT / "docs" / leaf)
                continue
            if action in ("8", "10", "12"):
                path = {"8": choose_comparison, "10": choose_motion, "12": choose_netcheck}[
                    action
                ]()
                if path is None:
                    continue
            else:
                if action == "3":
                    source = choose(
                        "选择已保存的嘉立创工程或 ProbeSplit 快照",
                        "*.eprj3;*.json",
                        ROOT / "examples",
                    )
                elif action == "17":
                    source = choose("选择已保存并关闭的嘉立创工程", "*.eprj3", ROOT / "examples")
                    if source is not None and source.suffix.lower() != ".eprj3":
                        print("  本机落针页只接受 .eprj3 工程索引")
                        continue
                elif action in ("1", "2", "4"):
                    leaf = {
                        "1": "splitlab.json",
                        "2": "pulse.json",
                        "4": "SplitLab/SplitLab.eprj3",
                    }[action]
                    source = ROOT / "examples" / leaf
                else:
                    print("  请输入数字 0 到 19")
                    continue
                if source is None:
                    continue
                cli = None
                if source.suffix.lower() == ".eprj3":
                    cli = local_cli()
                    if not cli:
                        continue
                path = (
                    project_contact(source, cli) if action == "17" else inspect_board(source, cli)
                )
            print("  本地报告", path)
            if input("  回车打开报告，输入 N 留在菜单   ").strip().lower() != "n":
                os.startfile(path)
        except (ValueError, OSError) as exc:
            print("  未能完成　" + str(exc))


if __name__ == "__main__":
    try:
        prepare()
        menu()
    except (KeyboardInterrupt, EOFError):
        print("\n  已退出")
    except (ValueError, ImportError, OSError, zipfile.BadZipFile) as exc:
        print("  停止启动　" + str(exc), file=sys.stderr)
        sys.exit(1)
