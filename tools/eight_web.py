"""Build a self-contained 555 isolation challenge from the public input, never stored answers."""

from __future__ import annotations

import argparse
import json
import subprocess
from pathlib import Path

from probesplit import __version__
from probesplit.board import require
from tools.eight_score import replay
from tools.fab_samples import ROOT, encode, examples
from tools.fab_web import CORE, STATIC, _csp

PAGE = ROOT / "docs/eight.html"
LOGIC = [key for key in CORE if key != "fab-facts.js"] + ["eight-core.js"]
UI = ["eight-worker.js", "fab-map.js", "fab-gap-map.js", "eight-view.js"]


def render():
    def asset(key):
        value = (STATIC / key).read_text("utf8")
        require(
            "</script" not in value.lower() and "</style" not in value.lower(), "意外的结束标记"
        )
        return value

    logic = "\n".join(map(asset, LOGIC))
    ui = {key: asset(key) for key in UI}
    css = asset("eight.css")
    values = {
        "zip": json.dumps(encode({"Pulse": examples()["Pulse"]})["Pulse"]),
        "logic": logic,
        "scripts": " ".join(map(_csp, [logic, *ui.values()])),
        "styles": _csp(css),
        "eight.css": css,
        "version": __version__,
        **ui,
    }
    html = (STATIC / "eight.html").read_text("utf8")
    for name, value in values.items():
        needle = "<!--" + name + "-->"
        require(html.count(needle) == 1, "插槽数量不符 " + name)
        html = html.replace(needle, value)
    require("<!--" not in html, "有未填插槽")
    return html


def verify(*, with_node=True):
    require(render() == PAGE.read_text("utf8"), "八对挑战页与重建结果不一致")
    if not with_node:
        return None
    report = replay()
    run = subprocess.run(
        ["node", "tools/check_eight.cjs", "--page"],
        cwd=ROOT,
        stdout=subprocess.PIPE,
        encoding="utf8",
        check=True,
        timeout=90,
    )
    public = json.loads(run.stdout)
    require(
        public == {k: report["summary"][k] for k in ("controls", "maximum", "stable")},
        "内嵌输入与离线验证不符",
    )
    return report["summary"]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--html", type=Path, help="在新路径生成离线页")
    args = parser.parse_args()
    if args.html:
        html = render()
        with args.html.open("x", encoding="utf8", newline="\n") as out:
            out.write(html)
        print(len(html.encode("utf8")), "bytes")
    else:
        print(json.dumps(verify(), ensure_ascii=False))


if __name__ == "__main__":
    main()
