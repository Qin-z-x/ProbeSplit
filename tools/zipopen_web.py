"""Render a reproducible, self-contained single-open workbench from public ZIP members."""

from __future__ import annotations

import argparse
import json
import subprocess
from pathlib import Path

from probesplit import __version__
from probesplit.board import require
from tools.fab_samples import ROOT, encode, examples
from tools.fab_web import CORE, STATIC, _csp
from tools.zipopen_score import replay

PAGE = ROOT / "docs/open.html"
LOGIC = [k for k in CORE if k not in ("fab-gap.js", "fab-facts.js")] + [
    "zipopen-geometry.js",
    "zipopen-session.js",
]
UI = ["zipopen-worker.js", "fab-map.js", "zipopen-map.js", "zipopen-view.js"]


def render():
    def asset(key):
        value = (STATIC / key).read_text("utf8")
        require(
            "</script" not in value.lower() and "</style" not in value.lower(), "意外的结束标记"
        )
        return value

    logic = "\n".join(map(asset, LOGIC))
    ui = {key: asset(key) for key in UI}
    css = asset("zipopen.css")
    values = {
        "zips": json.dumps(encode(examples()), separators=(",", ":")),
        "logic": logic,
        "scripts": " ".join(map(_csp, [logic, *ui.values()])),
        "styles": _csp(css),
        "zipopen.css": css,
        "version": __version__,
        **ui,
    }
    html = (STATIC / "zipopen.html").read_text("utf8")
    for name, value in values.items():
        needle = "<!--" + name + "-->"
        require(html.count(needle) == 1, "插槽数量不符 " + name)
        html = html.replace(needle, value)
    require("<!--" not in html, "有未填插槽")
    return html


def verify(*, with_node=True):
    require(render() == PAGE.read_text("utf8"), "开路台与独立重建不一致")
    if not with_node:
        return None
    report = replay()
    run = subprocess.run(
        ["node", "tools/check_zipopen.cjs", "--page"],
        cwd=ROOT,
        stdout=subprocess.PIPE,
        encoding="utf8",
        check=True,
        timeout=90,
    )
    public = json.loads(run.stdout)
    require(
        public
        == {
            "examples": len(examples()),
            "allowed": sum("nets" in v for v in report["cases"].values()),
            "models": report["one_version_per_case"]["nets"],
            **report["summary"]["controls"],
        },
        "开路台内嵌试题不匹配",
    )
    subprocess.run(
        ["node", "tools/check_open_worker.cjs"],
        cwd=ROOT,
        check=True,
        timeout=90,
        stdout=subprocess.PIPE,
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
