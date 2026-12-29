"""Create a standalone contact planner, including only selected public board members."""

from __future__ import annotations

import argparse
import json
import subprocess
from pathlib import Path

from probesplit.board import require
from probesplit.contact_html import LOGIC, STATIC, UI
from probesplit.contact_html import render as render_contact
from tools.contact_samples import examples
from tools.contact_score import replay
from tools.fab_samples import ROOT, encode

__all__ = ["LOGIC", "PAGE", "ROOT", "STATIC", "UI", "render", "verify"]
PAGE = ROOT / "docs/contact.html"


def render():
    return render_contact(encode(examples()))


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
