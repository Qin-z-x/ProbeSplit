"""Build and check the standalone 44-board blind exercise, entirely offline."""

from __future__ import annotations

import argparse
import base64
import json
import subprocess
from pathlib import Path

from probesplit.board import read_json, require
from tools.blind_cam import DATA, KEYS, ROOT, sha
from tools.blind_score import replay
from tools.fab_web import STATIC, _csp

UI = ROOT / "tools/blind"
OUTPUT = ROOT / "docs/blind.html"
LIBS = ["engine.js", "fab-zip.js", "fab-parse.js", "fab-geometry.js", "contact-geometry.js"]
MODULES = ["bench.js", "strategy.js", "inspect.js", "plot.js"]


def records(folder):
    index = read_json(folder / "origin.json")
    require(set(index) == set(KEYS), "样板编号不全")
    rows = []
    for key in KEYS:
        entry = index[key]
        raw = (folder / (key + ".zip")).read_bytes()
        require(entry["subset_sha256"] == sha(raw), "打包样板摘要不一致")
        rows.append(
            [
                key,
                entry["layout"],
                entry["condition"],
                base64.b64encode(raw).decode("ascii"),
                sha(raw),
            ]
        )
    return rows


def render(folder=DATA):
    def asset(path):
        text = path.read_text("utf8")
        require("</script" not in text.lower() and "</style" not in text.lower(), "资源含结束标记")
        return text

    payload = json.dumps(records(folder), separators=(",", ":"), ensure_ascii=True)
    require("<" not in payload, "试验清单含意外字符")
    code = {
        "logic": "\n".join(
            [asset(STATIC / key) for key in LIBS] + [asset(UI / key) for key in MODULES]
        ),
        "samples": "const BlindSamples=" + payload + ";",
        "view": asset(UI / "view.js"),
    }
    css = asset(UI / "style.css")
    slots = {
        "styles": _csp(css),
        "scripts": " ".join(map(_csp, code.values())),
        "style": css,
        **code,
    }
    output = (UI / "page.html").read_text("utf8")
    for label, content in slots.items():
        marker = "<!--" + label + "-->"
        require(output.count(marker) == 1, "页面插槽数量不符 " + label)
        output = output.replace(marker, content)
    require("<!--" not in output, "盲测页存在未填充插槽")
    return output


def verify(page=OUTPUT, *, with_node=True):
    require(page.read_text("utf8") == render(), "网页与源文件或内置样本不符")
    if not with_node:
        return None
    result = subprocess.run(
        ["node", "tools/check_blind.cjs", str(page.resolve())],
        cwd=ROOT,
        check=False,
        capture_output=True,
        timeout=120,
    )
    require(result.returncode == 0, "网页复核失败 " + result.stderr.decode("utf8", "replace")[:200])
    return json.loads(result.stdout.decode("utf8"))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out", type=Path, help="重建为新 HTML，省略时核对仓库内页面")
    args = parser.parse_args()
    data = replay()
    print(data["counts"])
    if args.out:
        text = render()
        with args.out.open("x", encoding="utf8", newline="\n") as f:
            f.write(text)
    print(verify(args.out or OUTPUT))


if __name__ == "__main__":
    main()
