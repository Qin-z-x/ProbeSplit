"""One HTML file with static inputs and no network access for board data."""

from __future__ import annotations

import argparse
import json
import subprocess
from pathlib import Path

from probesplit import __version__
from probesplit.board import require
from probesplit.web_assets import csp
from tools import ipc_score
from tools.ipc_samples import ROOT, payload

STATIC = ROOT / "probesplit/static"
PAGE = ROOT / "docs/ipc.html"
CORE = (
    "engine.js",
    "fab-zip.js",
    "fab-parse.js",
    "fab-geometry.js",
    "fab-compare.js",
    "ipc-input.js",
    "ipc-register.js",
    "ipc-review.js",
    "ipc-check.js",
)
SCRIPTS = {
    "map": "fab-map.js",
    "game": "ipc-game.js",
    "probe": "ipc-probe.js",
    "findings": "ipc-findings.js",
    "view": "ipc-view.js",
}


def asset(name):
    data = (STATIC / name).read_text("utf8")
    require(
        "</script" not in data.lower() and "</style" not in data.lower(), "静态资源含意外的结束标志"
    )
    return data


def render():
    scripts = {
        "logic": "\n".join(asset(n) for n in CORE),
        **{k: asset(v) for k, v in SCRIPTS.items()},
    }
    css = asset("ipc.css")
    samples = json.dumps(payload(), separators=(",", ":"))
    require("<" not in samples, "样本不可嵌入")
    values = {
        **scripts,
        "scripts": " ".join(map(csp, scripts.values())),
        "css": css,
        "styles": csp(css),
        "version": __version__,
        "samples": samples,
        "worker": asset("ipc-worker.js"),
    }
    html = (STATIC / "ipc.html").read_text("utf8")
    for key, value in values.items():
        marker = "<!--" + key + "-->"
        require(html.count(marker) == 1, "占位符不唯一 " + key)
        html = html.replace(marker, value)
    require("<!--" not in html, "IPC 页面构建不完整")
    return html


def verify(*, with_node=True):
    require(PAGE.read_text("utf8") == render(), "独立网表页和重建结果不符")
    if not with_node:
        return None
    rows = json.loads(
        subprocess.check_output(["node", "tools/check_ipc.cjs", "--page"], cwd=ROOT, timeout=90)
    )
    summary = ipc_score.replay()["summary"]
    require(
        rows["comparisons"] == 10
        and rows["pairs"] == 4908
        and rows["via_pairs"] == 1699
        and rows["refused"] == summary["rejections"],
        "内嵌样例核对不完整",
    )
    return {"page": rows, "comparison": summary}


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--html", type=Path)
    args = parser.parse_args()
    if args.html:
        page = render()
        with args.html.open("x", encoding="utf-8", newline="\n") as f:
            f.write(page)
        print(len(page.encode("utf8")), "bytes")
    else:
        print(json.dumps(verify(), ensure_ascii=False))
