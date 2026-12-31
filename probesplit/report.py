"""Package verified, network-specific response matrices in a portable HTML bench."""

from __future__ import annotations

from dataclasses import asdict
from pathlib import Path

from . import __version__
from .benchmark import assess
from .board import canonical, fingerprint, require
from .copper import Copper
from .decision import EXACT_CLASSES
from .planner import design_menu
from .session import session_id, study_for

STATIC = Path(__file__).with_name("static")


class Bundle:
    def __init__(self):
        self.boards = {}
        self.cases = []
        self.inventory = []
        self.initial = "bench"
        self.lab = None

    def add(
        self,
        board,
        net,
        *,
        spec=None,
        title=None,
        truth=None,
        compare=None,
        verify=False,
        artwork=None,
        guide="",
        aliases=None,
    ):
        copper = Copper(board, net)
        study = study_for(copper, spec)
        require(
            len(study.columns) * len(study.keys) <= 200000,
            "报告的指纹矩阵过大，请选择更小的网络或使用 CLI",
        )
        key = fingerprint(board)
        self.boards[key] = board
        measure = study.summary()
        layouts = design_menu(copper, study)
        trial = None
        if verify:
            result = assess(study, board)
            trial = {k: v for k, v in result.items() if k != "runs"}
        manufacturing = None
        if artwork is not None:
            from .cam import compare_cam

            pitches = [20, 10]
            for pitch in pitches:
                check = compare_cam(artwork, board, study, pitch)
            manufacturing = {"pitches_um": pitches, "bits_per_pitch": check["checked_bits"]}
        item = {
            "board": key,
            "net": net,
            "title": title or f"{board['name']} · {net}",
            "model": session_id(board, study),
            "matrix": measure,
            "contacts": copper.contacts,
            "sites": [asdict(s) for s in study.topo.sites],
            "plan": layouts["both"][0],
            "layouts": layouts,
            "trial": trial,
            "manufacturing": manufacturing,
            "truth": truth or study.keys[1 if len(study.keys) > 1 else 0],
            "guide": guide,
            "aliases": aliases or {},
            "compare": compare,
        }
        require(item["truth"] in study.keys, "模拟位置未找到")
        self.cases.append(item)
        return item

    def data(self):
        return {
            "schema": "probesplit.bench/1",
            "version": __version__,
            "exact": EXACT_CLASSES,
            "boards": self.boards,
            "cases": self.cases,
            "inventory": self.inventory,
            "initial": self.initial,
            **({"lab": self.lab} if self.lab is not None else {}),
        }


def render(bundle: Bundle) -> str:
    require(bundle.cases, "报告至少需要一个网络")
    page = (STATIC / "index.html").read_text(encoding="utf8")
    for asset in ("style.css", "engine.js", "tips.js", "board.js", "insights.js", "bench.js"):
        token = "<!--" + asset + "-->"
        require(page.count(token) == 1, f"模板插槽错误 {asset}")
        page = page.replace(token, (STATIC / asset).read_text(encoding="utf8"))
    # Keep external navigation out of private reports.
    page = page.replace(
        "<!--cross-link-->",
        '<div class="more-tools" role="group" aria-label="公开样例与制版工具">'
        '<a class="cross-link" href="blind.html" target="_blank" rel="noreferrer">裸板盲测 ↗</a>'
        '<a class="cross-link" href="open.html" target="_blank" rel="noreferrer">用 ZIP 查开路 ↗</a>'
        '<a class="cross-link" href="contact.html" target="_blank" rel="noreferrer">落针余量 ↗</a>'
        '<a class="cross-link" href="ipc.html" target="_blank" rel="noreferrer">网表认版 ↗</a>'
        '<a class="cross-link" href="inspect.html" target="_blank" rel="noreferrer">查制版 ZIP ↗</a>'
        '<a class="cross-link" href="eight.html" target="_blank" rel="noreferrer">八对挑战 ↗</a>'
        '<a class="cross-link" href="check.html" target="_blank" rel="noreferrer">九焊盘挑战 ↗</a>'
        '<a class="cross-link" href="netcheck.html" target="_blank" rel="noreferrer">整板测量表 ↗</a>'
        '<a class="cross-link" href="move.html" target="_blank" rel="noreferrer">工位测量 ↗</a>'
        "</div>"
        if bundle.lab is not None
        else "",
    )
    # Only the public sample links to other pages and knows our sample names.
    page = page.replace(
        "<!--home-link-->",
        '<a class="back-to-trial" href="#bat">← 试量样板</a>' if bundle.lab is not None else "",
    )
    page = page.replace(
        "<!--workspace.html-->",
        (STATIC / "workspace.html").read_text("utf8") if bundle.lab is not None else "",
    )
    for name, tag in (
        ("lab.js", "script"),
        ("lab.css", "style"),
        ("workspace.css", "style"),
        ("trials.js", "script"),
        ("workspace.js", "script"),
    ):
        token = "<!--" + name + "-->"
        require(page.count(token) == 1, f"模板插槽错误 {name}")
        value = ""
        if bundle.lab is not None:
            value = f"<{tag}>" + (STATIC / name).read_text(encoding="utf8") + f"</{tag}>"
        page = page.replace(token, value)
    # Payload is data, never JS syntax. Literal tag openers cannot end the JSON script.
    encoded = (
        canonical(bundle.data())
        .replace("<", r"\u003c")
        .replace(">", r"\u003e")
        .replace("&", r"\u0026")
    )
    return page.replace("<!--payload-->", encoded)


def write_report(dest: Path, bundle: Bundle):
    require(dest.suffix.lower() == ".html", "报告文件请使用 .html 后缀")
    html = render(bundle)
    dest.parent.mkdir(parents=True, exist_ok=True)
    with dest.open("x", encoding="utf8", newline="\n") as f:
        f.write(html)
