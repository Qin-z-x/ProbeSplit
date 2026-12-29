"""One-file desk simulator. Never add public navigation to local reports."""

from __future__ import annotations

from pathlib import Path

from . import __version__
from .board import canonical, require

STATIC = Path(__file__).parent / "static"

PUBLIC = """<section id="community" class="community" aria-label="复现与反馈">
 <div><p class="eyebrow">把题带回工位</p>
 <h2>你会把哪一支留在原位？</h2>
 <p>切到「我来选点」，用相同的假设再走一遍。欢迎分享实际尝试的顺序、看不懂的一步，或一个更省事的方案。</p>
 <div class="links"><button id="copy" type="button">复制本轮试用记录</button>
 <a href="https://github.com/Qin-z-x/ProbeSplit/issues/new?template=motion.md" target="_blank" rel="noreferrer">反馈试用结果 ↗</a></div>
 <p class="fine">只复制本站样例的测量顺序和计数。不会自动发送。请勿上传自己的板图、姓名或联系方式。</p>
 <textarea id="clip" aria-label="可手动复制的记录" rows="5" readonly hidden></textarea>
 <span role="status" id="copied"></span></div>
 <div class="resources"><a href="move.html" download>离线保存本页 <b>↓</b></a>
 <a href="https://github.com/Qin-z-x/ProbeSplit/blob/main/plan/motion.md" rel="noreferrer" target="_blank">算法与完整数据 <b>↗</b></a>
 <a href="check.html#K04">九焊盘挑战 <b>→</b></a>
 <a href="netcheck.html">整张表允许记反一笔 <b>→</b></a>
 <a href="index.html">打开诊断台 <b>→</b></a>
 </div></section>"""


def board_view(board):
    """Only the shapes and identifiers needed for the drawing, no project metadata."""
    result = {"outline": board["outline"], "name": board["name"]}
    for kind, keys in (
        ("pads", "label net xy angle shape layer hole offset"),
        ("traces", "a b width net layer"),
        ("vias", "xy diameter drill net"),
    ):
        result[kind] = [{k: item[k] for k in keys.split()} for item in board[kind]]
    return result


def render(boards, cases, summary=None, *, initial=None):
    public = summary is not None
    require(
        cases and all(c.get("profiles") and c["board"] in boards for c in cases),
        "工位页缺少网络或板图",
    )
    payload = {
        "schema": "probesplit.move_page/1",
        "public": public,
        "version": __version__,
        "boards": {k: board_view(v) for k, v in boards.items()},
        "cases": cases,
        "summary": summary,
        "initial": initial,
    }
    data = (
        canonical(payload)
        .replace("&", r"\u0026")
        .replace("<", r"\u003c")
        .replace(">", r"\u003e")
        .replace("\u2028", r"\u2028")
        .replace("\u2029", r"\u2029")
    )
    page = (STATIC / "motion.html").read_text("utf8")
    head = (
        "<title>第二笔，哪支表笔不用挪？ · 断点罗盘 ProbeSplit</title>"
        '<meta name="description" content="在嘉立创 EDA 双层板实例上，模拟同一断点。点四次看完整过程，换个测法比较读数、落针和板面。">'
        '<meta property="og:title" content="第二笔，哪支表笔不用挪？">'
        '<meta property="og:description" content="同一块板，同一处断点。用两支表笔试出自己的测量顺序。">'
        '<meta property="og:url" content="https://qin-z-x.github.io/ProbeSplit/move.html">'
        if public
        else '<title>工位测量规划 · 断点罗盘 ProbeSplit</title><meta name="robots" content="noindex">'
    )
    values = {
        name: (STATIC / name).read_text("utf8")
        for name in ("motion.css", "motion-core.js", "motion-map.js", "motion-view.js")
    }
    for name, value in {
        **values,
        "head": head,
        "home": '<a href="index.html">诊断台 ↗</a>'
        if public
        else "<span>本地报告 · 请勿公开</span>",
        "public": PUBLIC if public else "",
        "data": data,
    }.items():
        token = "<!--" + name + "-->"
        require(page.count(token) == 1, f"工位页面插槽错误 {name}")
        page = page.replace(token, value)
    return page


def write_page(path: Path, board, case, payload):
    require(path.suffix.lower() == ".html", "请给工位报告使用 .html 后缀")
    profile = payload["profile"]
    run = payload["run"]
    local = {**case, "tips_checked": False, "profiles": {profile["mode"]: profile}}
    state = {
        "strategy": payload["strategy"],
        "truth": run["simulated_truth"],
        "steps": run["steps"],
    }
    html = render({case["board"]: board}, [local], initial=state)
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("x", encoding="utf-8", newline="\n") as stream:
        stream.write(html)
