"""Render an offline-only table. Public links are absent from private reports."""

from __future__ import annotations

from pathlib import Path

from .audit_page import base_payload
from .board import canonical, fingerprint, require

STATIC = Path(__file__).with_name("static")
TUTORIAL = """<section class="more" aria-labelledby="method">
<div>
<h2 id="method">为什么是 9 笔？</h2>
<p>九个点分三组。每组先用最少的边连成一棵树，共 6 笔。三组两两之间各测一次，再加 3 笔。漏一条树边，可能藏住断路。漏一对网络，可能藏住短接。</p>
<p>如果整张表允许记反一笔，任何错误分组的正确读数必须与设计至少相差 3 笔。做到这点需要 23 笔，其中 4 笔复测。逐对读三遍需要 27 笔。</p>
<p>九点的 21,147 种分组已全部枚举。23 笔表检查了 507,528 份记录，包含一笔都不错和每处各错一次。这里的数量都是软件输入，未做实物电测。</p>
</div>
<div class="follow">
<h2>换块板试试</h2>
<p>在 K04 看到第 3 笔和第 7 笔后，换到 K05。即使 36 对全测完，仍可能漏掉一段缺铜。</p>
<a href="check.html#K05">翻开 K05 的铜层图 ↗</a>
<a href="#K02-9-9-r3">把 K02 的 A2–B2 记反，看九笔表漏掉开路 ↑</a>
<a href="#K02-23-23-r4">同一对仍记反，换用 23 笔表 ↑</a>
<a href="https://github.com/Qin-z-x/ProbeSplit/blob/main/plan/netcheck.md" rel="noreferrer">笔数推导与复算方法 ↗</a>
<a href="netcheck.html" download>保存离线单页 ↓</a>
<a href="https://qin-z-x.github.io/ProbeSplit/watch.html" rel="noreferrer">两支表笔的 35 秒演示 ↗</a>
<button id="share" type="button">复制这轮演练</button>
<textarea id="copied" aria-label="可手动复制的演练文字" rows="5" readonly hidden></textarea>
<span id="copyState" role="status"></span>
<a href="https://github.com/Qin-z-x/ProbeSplit/issues/new?template=netcheck.md" rel="noreferrer" target="_blank">自愿反馈这轮试用 ↗</a>
</div>
</section>"""


def packet(board: dict, entries: list, *, public=False, first=None):
    key = fingerprint(board)
    require(
        entries and all(item["table"]["board_sha256"] == key for item in entries), "表与设计不一致"
    )
    require(len(board["traces"]) <= 12000, "走线过多，请改用 JSON 报告")
    base = base_payload(board)
    del base["cases"]

    # The drawn copper and drills stay centred on the original footprint.
    # The cursor belongs on the chosen accessible metal, never in a slot.
    def markers(table):
        chosen = {p["label"]: p for p in table["points"]}
        require(set(chosen) == {r[0] for r in base["pads"]}, "落点与设计端点不符")
        result = []
        for pad in base["pads"]:
            spot = chosen[pad[0]]
            result.append([pad[0], *spot["xy"], spot["face"]] if spot["xy"] else pad)
        return result

    pins = markers(entries[0]["table"])
    require(all(markers(e["table"]) == pins for e in entries[1:]), "同页各表的落点不一致")
    base["pads"] = pins
    return {
        **base,
        "schema": "probesplit.netcheck-page/1",
        "public": public,
        "share": "https://qin-z-x.github.io/ProbeSplit/netcheck.html" if public else None,
        "entries": entries,
        "initial": first or {},
    }


def local(board: dict, report: dict):
    table = report["table"]
    entry = {"table": table, "files": {}}
    first = {}
    if report["source"] == "artwork":
        entry["files"]["CAM"] = {
            "values": report["readings"],
            "verdict": report["audit"]["verdict"],
        }
        first["filled"] = True
    elif report["source"] == "counterexample":
        first["omit"] = report["omission"]["omitted"]
    elif report["source"] == "manual":
        first["manual"] = report["readings"]
    return packet(board, [entry], first=first)


def render(data: dict) -> str:
    public = data["public"]
    payload = (
        canonical(data)
        .replace("&", r"\u0026")
        .replace("<", r"\u003c")
        .replace(">", r"\u003e")
        .replace("\u2028", r"\u2028")
        .replace("\u2029", r"\u2029")
    )
    head = (
        "<title>九个焊盘，最少测几笔？ · 断点罗盘 ProbeSplit</title>"
        '<meta name="description" content="删除任意一次测量，看看哪种开路或短接能躲过去。从嘉立创 EDA 双层板的八份制版文件复算，比较 9 笔和 23 笔。">'
        '<meta property="og:title" content="九个焊盘，最少测几笔？">'
        '<meta property="og:image" content="https://qin-z-x.github.io/ProbeSplit/pair.jpg">'
        '<meta property="og:url" content="https://qin-z-x.github.io/ProbeSplit/netcheck.html">'
        if public
        else '<title>整板端点核对 · 断点罗盘</title><meta name="robots" content="noindex">'
    )
    page = (STATIC / "netcheck.html").read_text("utf8")
    files = {
        name: (STATIC / name).read_text("utf8")
        for name in (
            "netcheck.css",
            "engine.js",
            "audit-draw.js",
            "netcheck-core.js",
            "netcheck-view.js",
        )
    }
    for slot, value in {
        **files,
        "head": head,
        "data": payload,
        "links": (
            '<a href="check.html#K04">看铜图</a><a href="index.html">诊断台</a>'
            if public
            else "<span>本地报告 · 请勿公开</span>"
        ),
        "more": TUTORIAL if public else "",
        "title": "九个焊盘，最少测几笔？" if public else "整板端点核对",
        "stamp": "示例 · 由制版文件复算" if public else "本地文件 · 不上传",
    }.items():
        mark = "<!--" + slot + "-->"
        require(page.count(mark) == 1, f"缺少页面插槽 {slot}")
        page = page.replace(mark, value)
    return page


def write_page(path: Path, board: dict, result: dict):
    require(path.suffix.lower() == ".html", "整板核对页请使用 .html 后缀")
    html = render(local(board, result))
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("x", encoding="utf8", newline="\n") as f:
        f.write(html)
