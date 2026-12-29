"""Self-contained private audit report. Only the public exercise adds links."""

from __future__ import annotations

from pathlib import Path

from . import __version__
from .audit import OUTCOMES
from .board import canonical, fingerprint, require
from .copper import pad_drill

STATIC = Path(__file__).with_name("static")


def base_payload(board):
    holes = [[*v["xy"], *v["xy"], v["drill"]] for v in board["vias"]]
    drawing = [[t["layer"], "line", *t["a"], *t["b"], t["width"]] for t in board["traces"]]
    for p in board["pads"]:
        if p["hole"]:
            a, b, d = pad_drill(p)
            holes.append([*a, *b, d])
        shape, w, h = p["shape"]
        kind = {"RECT": "R", "OVAL": "O", "ELLIPSE": "C"}[shape]
        drawing.append([p["layer"], kind, *p["xy"], w, h, p["angle"]])
    for v in board["vias"]:
        drawing.append([12, "C", *v["xy"], v["diameter"], v["diameter"], 0])
    return {
        "version": __version__,
        "public": False,
        "outline": board["outline"],
        "drawing": drawing,
        "holes": holes,
        "pads": [
            [p["label"], *p["xy"], p["layer"]]
            for p in sorted(board["pads"], key=lambda p: p["label"])
        ],
        "cases": {},
    }


def scene(board, art, report):
    require(
        report["board_sha256"] == fingerprint(board) and report["from_members"] == art.checksums,
        "报告与制造文件或设计快照不一致",
    )
    drawing = []
    for face, marks in art.layers.items():
        for mark in marks:
            if mark.kind == "line":
                drawing.append([face, "line", *mark.a, *mark.b, mark.width])
            else:
                drawing.append([face, mark.kind, *mark.a, mark.width, mark.height, 0])
    return {
        "report": report,
        "outcome": OUTCOMES[report["verdict"]],
        "drawing": drawing,
        "holes": [[*h.a, *h.b, h.width] for h in art.holes],
    }


def render(payload):
    require(payload.get("cases"), "报告缺少比较结果")
    data = (
        canonical({k: v for k, v in payload.items() if k != "links"})
        .replace("&", r"\u0026")
        .replace("<", r"\u003c")
        .replace(">", r"\u003e")
        .replace("\u2028", r"\u2028")
        .replace("\u2029", r"\u2029")
    )
    page = (STATIC / "audit.html").read_text("utf-8")
    if payload["public"]:
        head = (
            "<title>同样 10 对导通，接法一样吗？ · 断点罗盘 ProbeSplit</title>\n"
            '<meta name="description" content="在嘉立创 EDA 的八份双层板制版文件中找出开路、搭桥与隐蔽缺铜。点两个焊盘，自己核对。">\n'
            '<meta property="og:title" content="同样 10 对导通，接法一样吗？">\n'
            '<meta property="og:description" content="两支表笔，一张九焊盘小板。你会先测哪一对？">\n'
            '<meta property="og:image" content="https://qin-z-x.github.io/ProbeSplit/pair.jpg">\n'
            '<meta property="og:url" content="https://qin-z-x.github.io/ProbeSplit/check.html">'
        )
    else:
        head = '<title>铜图与端点核对 · 断点罗盘 ProbeSplit</title><meta name="robots" content="noindex">'
    assets = {
        name: (STATIC / name).read_text("utf-8")
        for name in ("audit.css", "audit-core.js", "audit-draw.js", "audit-view.js")
    }
    for name, value in {
        **assets,
        "head": head,
        "public": payload.get("links", ""),
        "data": data,
    }.items():
        token = "<!--" + name + "-->"
        require(page.count(token) == 1, f"核对页插槽错误 {name}")
        page = page.replace(token, value)
    return page


def write_page(path: Path, board, art, report):
    require(path.suffix.lower() == ".html", "请给离线报告使用 .html 后缀")
    payload = base_payload(board)
    payload["cases"]["LOCAL"] = scene(board, art, report)
    html = render(payload)
    path.parent.mkdir(exist_ok=True, parents=True)
    with path.open("x", encoding="utf-8", newline="\n") as stream:
        stream.write(html)
