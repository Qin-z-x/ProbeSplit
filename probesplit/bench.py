"""A project-bound contact worksheet. Only a direct isolated editor capture may create one."""

from __future__ import annotations

import base64
import hashlib
import math
import re
import tempfile
import zipfile
import zlib
from datetime import datetime
from pathlib import Path

from . import ProbeError
from .audit import audit
from .audit_input import VIA, read_export
from .board import require
from .bridge import digest
from .cam import Grid
from .cam_input import MASK_NAMES, NAMES, parse_layer, parse_mask, read_members
from .capture import capture
from .contact_html import render
from .web_assets import pack

FRAME = "Gerber_BoardOutlineLayer.GKO"
LAYERS = {
    "top": (NAMES[0], ("TOP", "TopLayer")),
    "bottom": (NAMES[1], ("BOTTOM", "BottomLayer")),
    "outline": (FRAME, ("OUTLINE", "BoardOutlineLayer")),
    "topMask": (MASK_NAMES[0], ("TOP_SOLDER_MASK", "TopSolderMaskLayer")),
    "bottomMask": (MASK_NAMES[1], ("BOT_SOLDER_MASK", "BottomSolderMaskLayer")),
}
REG_MM = 0.003
MAX_PACKET = 8 * 1024 * 1024


def _sha(raw):
    return hashlib.sha256(raw).hexdigest()


def _check_frame(raw, intended):
    edges = parse_layer(raw)
    corners = {e.a for e in edges}
    require(
        len(edges) == len(corners) == 4
        and all(e.kind == "line" and e.b == edges[(i + 1) % 4].a for i, e in enumerate(edges))
        and all(e.a[0] == e.b[0] or e.a[1] == e.b[1] for e in edges)
        and len({p[0] for p in corners}) == len({p[1] for p in corners}) == 2
        and raw.count("G04 Rect Start*") == raw.count("G04 Rect End*") == 1,
        "仅能直出具有单一矩形板框的工程",
    )
    require(
        len(intended) in (4, 5)
        and (len(intended) == 4 or intended[0] == intended[-1])
        and all(sum(math.dist(p, q) <= REG_MM for q in intended[:4]) == 1 for p in corners),
        "工程与制造板框未对齐",
    )


def _headers(members, version):
    """Keep exact per-layer native timestamps. Never rewrite the archive to make clocks agree."""
    clocks = {}
    same = set()
    for role, (name, labels) in LAYERS.items():
        lines = members[name].decode("utf-8-sig").splitlines()
        require(
            len(lines) >= 11
            and lines[0] in {f"G04 Layer: {s}*" for s in labels}
            and lines[2] == "G04 Gerber Generator version 0.3*"
            and lines[4] == "G04 Dimensions in millimeters*"
            and lines[5]
            == "G04 Leading zeros omitted, absolute positions, 4 integers and 5 decimals*"
            and lines[10] == "%FSLAX45Y45*%",
            "制造层、版本或格式不在直出范围内",
        )
        same.add(tuple(lines[2:10]))
        pattern = "G04 EasyEDA Pro v" + version + ", %Y-%m-%d %H:%M:%S*"
        try:
            moment = datetime.strptime(lines[1], pattern)
        except ValueError as exc:
            raise ProbeError("制造层与客户端版本不一致或缺少完整导出时间") from exc
        require(moment.strftime(pattern) == lines[1], "制造层时间格式不符")
        clocks[role] = moment.isoformat(" ", timespec="seconds")
    require(len(same) == 1, "顶底铜、板框和阻焊的导出配置不同")
    return clocks


def _check_masks(art, members):
    """Every opening must map to one pad on this face. A tented pad may have none."""
    count = 0
    for face, name in enumerate(MASK_NAMES, 1):
        windows = parse_mask(members[name].decode("utf-8-sig"))
        pins = [p.xy for p in art.pins if p.face == face or p.through]
        seen = set()
        require(len(windows) <= len(pins), "多余阻焊开窗，不能逐点配准")
        for mark in windows:
            hits = [p for p in pins if math.dist(p, mark.a) <= REG_MM]
            require(len(hits) == 1 and hits[0] not in seen, "有错位、重复或无法对应焊盘的阻焊开窗")
            seen.add(hits[0])
        count += len(windows)
    require(count > 0, "两面都未找到焊盘开窗")
    return count


def _review(board, archive, *, isolate_unnamed=False):
    """Called on a single unmodified export in a fresh temporary directory."""
    source = board["source"]
    version = source["version"]
    require(
        source["tool"] == "lceda-pro"
        and re.fullmatch(r"4\.1\.[0-9]{1,5}", version)
        and all(
            re.fullmatch(r"[a-f0-9]{64}", source[key]) for key in ("project_sha256", "route_sha256")
        )
        and all(board["checks"][field] == 0 for field in ("drc", "schDrc", "ratlines")),
        "仅接受已核对的专业版工程及整洁的原版设计",
    )
    require(archive.is_file() and archive.stat().st_size <= 64 * 1024 * 1024, "原生制造包过大")
    original = _sha(archive.read_bytes())
    art = read_export(archive, board)
    # Select by dimensions only, before assessing connectivity. Never retry
    # a failed electrical comparison with a more convenient pitch.
    pitch = next(
        (n for n in (10, 15, 20) if Grid.bounds(art, n) and Grid.bounds(art, n + 10)), None
    )
    require(pitch is not None, "制造图超出两档栅格的复算上限")
    report = audit(board, art, fine_um=pitch, isolate_unnamed=isolate_unnamed)
    require(
        report["verdict"] == "no_difference_found",
        "设计与制版铜图不一致，不能作完好原版。请先单独运行 audit 核查",
    )
    keys = sorted({*art.checksums, *MASK_NAMES, FRAME})
    files = read_members(archive, keys)
    require(
        set(files) <= {*NAMES, *MASK_NAMES, VIA, FRAME}
        and all(_sha(files[name]) == sig for name, sig in art.checksums.items())
        and _sha(archive.read_bytes()) == original,
        "复核期间制造数据发生变化",
    )
    times = _headers(files, version)
    _check_frame(files[FRAME].decode("utf-8-sig"), board["outline"])
    windows = _check_masks(art, files)
    payload = pack(files)
    require(len(payload) <= MAX_PACKET, "内置数据超过 8 MiB，请改用 scan")
    receipt = {
        "schema": "probesplit.project-contact/1",
        "editor": version,
        "project": source["project_sha256"],
        "route": source["route_sha256"],
        "archive": original,
        "packet": _sha(payload),
        "times": times,
        "counts": report["counts"],
        "grid_um": report["grid_um"],
        "isolated": len(report["isolated_by_request"]),
        "masks": windows,
        "physical_test": False,
    }
    return receipt, payload


def _page(receipt, payload):
    require(receipt["packet"] == _sha(payload), "本机复算包与核对记录不一致")
    return render({"capture": receipt, "packet": base64.b64encode(payload).decode("ascii")})


def generate(
    project: Path,
    output: Path,
    cli=None,
    scratch: Path | None = None,
    *,
    isolate_unnamed=False,
    confirm_unnamed=None,
):
    """Read an isolated saved project and write only one new, self-contained page."""
    project = project.absolute()
    output = output.absolute()
    require(
        output.suffix.lower() == ".html"
        and not output.exists()
        and not output.is_symlink()
        and not output.resolve().is_relative_to(project.parent.resolve()),
        "请指定原工程外尚不存在的 .html 文件",
    )
    require(project.suffix.lower() == ".eprj3", "直出入口只接受受信任的 .eprj3 工程索引")
    before = digest(project)
    if scratch is None:
        scratch = Path(tempfile.gettempdir())
    require(
        not scratch.resolve().is_relative_to(project.parent.resolve()),
        "临时目录不能位于原工程内",
    )
    scratch.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=scratch, prefix="probe-views-") as tmp:
        archive = Path(tmp) / "capture.zip"
        board = capture(project, cli, scratch, output_cam=archive)
        require(board["source"]["project_sha256"] == before, "采集到的工程与原件不匹配")
        unnamed = [p["label"] for p in board["pads"] if not p["net"]]
        if unnamed and not isolate_unnamed and confirm_unnamed is not None:
            require(confirm_unnamed(unnamed) is True, "未确认未命名焊盘的独立性，停止直出")
            isolate_unnamed = True
        try:
            receipt, payload = _review(board, archive, isolate_unnamed=isolate_unnamed)
        except UnicodeError as exc:
            raise ProbeError("不能按 UTF-8 读取制版图") from exc
        except (zipfile.BadZipFile, zlib.error, EOFError, NotImplementedError) as exc:
            raise ProbeError("不能完整读出制版图，请核对导出结果") from exc
        text = _page(receipt, payload)
    require(digest(project) == before, "读取期间原始工程改变，放弃输出")
    output.parent.mkdir(parents=True, exist_ok=True)
    with output.open("x", encoding="utf-8", newline="\n") as stream:
        stream.write(text)
    return receipt
