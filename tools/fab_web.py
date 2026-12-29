"""Single-file, no-upload ZIP inspector. Contains raw sample inputs, no answer tables."""

from __future__ import annotations

import argparse
import base64
import hashlib
import json
import subprocess
from pathlib import Path

from probesplit import __version__
from probesplit.board import require
from tools.fab_samples import ROOT, encode, examples
from tools.fab_score import replay

STATIC = ROOT / "probesplit/static"
PAGE = ROOT / "docs/inspect.html"
CORE = [
    "engine.js",
    "fab-zip.js",
    "fab-parse.js",
    "fab-geometry.js",
    "fab-compare.js",
    "fab-facts.js",
    "fab-gap.js",
]


def _csp(value: str):
    return "'sha256-" + base64.b64encode(hashlib.sha256(value.encode()).digest()).decode() + "'"


def render() -> str:
    def asset(name):
        text = (STATIC / name).read_text(encoding="utf8")
        require(
            "</script" not in text.lower() and "</style" not in text.lower(),
            "静态文件含意外结束标记",
        )
        return text

    logic = "\n".join(map(asset, CORE))
    ui = {
        file: asset(file)
        for file in (
            "fab-worker.js",
            "fab-map.js",
            "fab-gap-map.js",
            "fab-gap-view.js",
            "fab-view.js",
        )
    }
    css = asset("fab.css") + "\n" + asset("fab-gap.css")
    values = {
        "logic": logic,
        "fab.css": css,
        "version": __version__,
        "zips": json.dumps(encode(examples()), separators=(",", ":")),
        "scripts": " ".join(map(_csp, [logic, *ui.values()])),
        "styles": _csp(css),
        **ui,
    }
    html = (STATIC / "fab.html").read_text(encoding="utf8")
    for key, content in values.items():
        needle = "<!--" + key + "-->"
        require(html.count(needle) == 1, "模板中占位符不唯一 " + key)
        html = html.replace(needle, content)
    require("<!--" not in html, "制版包自查页未完成")
    return html


def verify(*, with_node=True):
    require(render() == PAGE.read_text(encoding="utf8"), "制版包自查页和重建结果不一致")
    if not with_node:
        return None
    summary = replay()["summary"]
    run = subprocess.run(
        ["node", "tools/check_fab.cjs", "--page"],
        cwd=ROOT,
        stdout=subprocess.PIPE,
        text=True,
        encoding="utf8",
        timeout=90,
        check=True,
    )
    counts = json.loads(run.stdout)
    require(
        counts["examples"] == 11
        and counts["pairs"] == 4944
        and counts["refused"] == summary["negative_checks"],
        "页面样例覆盖不完整",
    )
    return {"embedded": counts, "python_comparison": summary}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--html", type=Path, help="在新路径创建制版包核对页")
    args = parser.parse_args()
    if args.html:
        html = render()
        with args.html.open("x", encoding="utf8", newline="\n") as f:
            f.write(html)
        print("制版包自查页", len(html.encode("utf8")), "bytes")
    else:
        print(json.dumps(verify(), ensure_ascii=False))


if __name__ == "__main__":
    main()
