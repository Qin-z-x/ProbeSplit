"""Create a standalone contact planner, including only selected public board members."""

from __future__ import annotations

import argparse
import json
import subprocess
from pathlib import Path

from probesplit import __version__
from probesplit.board import require
from tools.contact_samples import examples
from tools.contact_score import replay
from tools.fab_samples import ROOT, encode
from tools.fab_web import STATIC, _csp

PAGE = ROOT / "docs/contact.html"
LOGIC = [
    "engine.js",
    "fab-zip.js",
    "fab-parse.js",
    "fab-geometry.js",
    "zipopen-geometry.js",
    "contact-geometry.js",
    "contact-plan.js",
]
UI = ["contact-worker.js", "fab-map.js", "contact-plot.js", "contact-view.js"]


def render():
    def asset(key):
        value = (STATIC / key).read_text("utf8")
        require(
            "</script" not in value.lower() and "</style" not in value.lower(), "意外的结束标记"
        )
        return value

    logic = "\n".join(map(asset, LOGIC))
    ui = {key: asset(key) for key in UI}
    css = asset("contact.css")
    values = {
        "zips": json.dumps(encode(examples()), separators=(",", ":")),
        "logic": logic,
        "scripts": " ".join(map(_csp, [logic, *ui.values()])),
        "styles": _csp(css),
        "contact.css": css,
        "version": __version__,
        **ui,
    }
    html = (STATIC / "contact.html").read_text("utf8")
    for key, data in values.items():
        slot = "<!--" + key + "-->"
        require(html.count(slot) == 1, "落针页资源不符 " + key)
        html = html.replace(slot, data)
    require("<!--" not in html, "落针页还有未填的插槽")
    return html


def verify(*, with_node=True):
    require(PAGE.read_text("utf8") == render(), "接触余量网页与源码不一致")
    if not with_node:
        return None
    data = replay()
    for script in ("check_contact_worker.cjs", "check_contact_edges.cjs"):
        subprocess.run(
            ["node", "tools/" + script],
            check=True,
            cwd=ROOT,
            timeout=60,
            stdout=subprocess.PIPE,
        )
    return data["summary"]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--html", type=Path, help="新建落针余量单页，保留已有文件")
    args = parser.parse_args()
    if args.html:
        value = render()
        with args.html.open("x", encoding="utf8", newline="\n") as f:
            f.write(value)
        print("bytes", len(value.encode()))
    else:
        print(json.dumps(verify(), ensure_ascii=False))


if __name__ == "__main__":
    main()
