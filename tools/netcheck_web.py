"""Build the public sample from the exact same tables as the CLI."""

from __future__ import annotations

import argparse
import json
import subprocess
from pathlib import Path

from probesplit.board import load, read_json, require
from probesplit.motion import Access
from probesplit.netcheck import make_table
from probesplit.netcheck_page import packet, render
from tools.netcheck_score import PROOF, REFERENCE, ROOT, run

PAGE = ROOT / "docs/netcheck.html"


def public(proof: dict) -> dict:
    board = load(REFERENCE)
    items = []
    for errors, item in enumerate(proof["results"]):
        table = make_table(board, errors=errors)
        require(table == item["table"], "网页测量表与复算记录不同")
        items.append({"table": table, "files": item["exports"]})
    items.append({"table": make_table(board, access=Access("same")), "files": {}})
    return packet(board, items, public=True)


def verify(*, with_node=True):
    proof = run()
    require(proof == read_json(PROOF), "整板复验数据不符")
    require(PAGE.read_text("utf8") == render(public(proof)), "整板核对页与提交文件不同")
    summary = {
        "fixtures": len(proof["results"][0]["exports"]),
        "other_boards": list(proof["additional_boards"]),
        "tables": [
            {
                k: row["exhaustive"][k]
                for k in (
                    "partitions",
                    "minimum_distance_from_design",
                    "tested_records",
                    "single_flips",
                    "false_agreements",
                    "false_rejections",
                    "spurious_conflicts",
                )
            }
            | {"tests": len(row["table"]["tests"]), "omitted": len(row["exhaustive"]["deletions"])}
            for row in proof["results"]
        ],
    }
    if with_node:
        check = subprocess.run(
            ["node", "tools/check_netcheck.cjs", "--page"],
            cwd=ROOT,
            capture_output=True,
            text=True,
            encoding="utf8",
            timeout=150,
            check=False,
        )
        require(
            check.returncode == 0,
            "整板测量表网页互验失败，请运行 node tools/check_netcheck.cjs --page",
        )
        summary["web"] = json.loads(check.stdout)
    return summary


def main():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--html", type=Path, help="用已核对的样例另写公开单页")
    args = ap.parse_args()
    if args.html:
        data = public(read_json(PROOF))
        page = render(data)
        with args.html.open("x", encoding="utf8", newline="\n") as f:
            f.write(page)
        print(f"已生成整板核对页 {len(page.encode('utf8'))} bytes")
    else:
        print(json.dumps(verify(), ensure_ascii=False))


if __name__ == "__main__":
    main()
