"""Build an offline location card and logbook from the preserved practice artwork."""

from __future__ import annotations

import argparse
import json
import subprocess
from collections import defaultdict
from pathlib import Path

from probesplit.board import canonical, fingerprint, read_json, require
from tools.check_practice import EVIDENCE, SAVED, SIZE, contact_id, read_sheet
from tools.omission_cam import ROOT
from tools.pair_score import variants
from tools.practice import ROWS, STRIDE

ASSETS = ROOT / "tools/sheet"
STATIC = ROOT / "probesplit/static"
KEYS = ("STAR", "LOOP", "LINK4", "LINK5")


def front(xy):
    return [round(xy[0], 5), round(SIZE[1] - xy[1], 5)]


def artwork(art, silk):
    """Emit only numbers derived from parsed geometry. The back is mirrored once in JS."""

    def pt(p):
        return " ".join(str(v) for v in front(p))

    def path(group):
        drawings = defaultdict(list)
        for m in group:
            if m.kind == "line":
                drawings[m.width].append(f"M{pt(m.a)}L{pt(m.b)}")
        return "".join(
            f'<path fill="none" stroke="currentColor" stroke-width="{w}" d="{"".join(rows)}"/>'
            for w, rows in drawings.items()
        )

    def disks(marks):
        out = []
        for m in marks:
            if m.kind in ("C", "hole"):
                x, y = front(m.a)
                out.append(f'<circle cx="{x}" cy="{y}" r="{m.width / 2:g}"/>')
        return "".join(out)

    parts = []
    for i in (1, 2):
        windows = art.masks[i]
        layers = {
            "copper": path(art.layers[i])
            + disks(art.layers[i])
            + f'<g class="drill">{disks(art.holes)}</g>',
            "labels": path(silk[i]),
            "mask": disks(windows),
        }
        for k, v in layers.items():
            parts.append(f'<g id="{k}{i}" stroke-linecap="round" stroke-linejoin="round">{v}</g>')
    return "".join(parts)


def payload():
    art, silk, checksums = read_sheet(SAVED)
    summary = read_json(EVIDENCE / "practice.json")
    require(checksums == summary["checksums"], "练习板文件与公开核对记录不同")
    _, studies = variants()
    models = {}
    slots = []
    answers = []
    stride = round(STRIDE * 0.0254, 5)
    for row, key in enumerate(KEYS):
        net, _, _, bottom, top = ROWS[row]
        matrix = studies[row == 3][net].summary()
        test_codes = [
            "".join("E" if label == "@PS1" else label[0] for label in pair)
            for pair in matrix["tests"]
        ]
        models[key] = {"matrix": matrix, "codes": test_codes}
        for col in range(4):
            i = row * 4 + col
            z = summary["zones"][i]
            require(test_codes == z["pairs"] and z["zone"] == i + 1, "测量顺序与计算结果不同")
            rect = [
                col * stride,
                SIZE[1] - (top + 20) * 0.0254,
                stride,
                (top - bottom + 40) * 0.0254,
            ]
            slots.append(
                {
                    "n": i + 1,
                    "key": key,
                    "rect": [round(v, 5) for v in rect],
                    "checks": z["check_pairs"],
                }
            )
            answers.append({"sample": z["reference"], "vector": z["vector"]})
    contacts = {contact_id(p): [p.face, *front(p.xy)] for p in art.pins}
    return {
        "size": list(SIZE),
        "models": models,
        "zones": slots,
        "references": answers,
        "points": contacts,
        "identity": fingerprint([summary, models]),
    }, artwork(art, silk)


def render(data, svgs):
    template = (ASSETS / "layout.html").read_text(encoding="utf-8")
    icons = (
        (STATIC / "index.html").read_text(encoding="utf-8").split("<defs>")[1].split("</defs>")[0]
    )
    assets = {
        "icons": icons,
        "vectors": svgs,
        "payload": canonical(data).replace("<", r"\u003c"),
        "engine.js": (STATIC / "engine.js").read_text(encoding="utf-8"),
        **{
            file: (ASSETS / file).read_text(encoding="utf-8")
            for file in ("sheet.css", "record.js", "view.js")
        },
    }
    for key, value in assets.items():
        token = f"<!--{key}-->"
        require(template.count(token) == 1, "练习页模板缺少占位符")
        template = template.replace(token, value)
    return template


def verify(with_node):
    data, svg = payload()
    page = render(data, svg)
    require(
        page == (ROOT / "docs/practice.html").read_text(encoding="utf-8"), "练习板记录页重建不同"
    )
    if not with_node:
        return None
    result = subprocess.run(
        ["node", "tools/sheet/check.cjs"],
        input=canonical(data).encode(),
        stdout=subprocess.PIPE,
        cwd=ROOT,
        timeout=60,
        check=True,
    )
    return json.loads(result.stdout)


if __name__ == "__main__":
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("out", type=Path)
    args = ap.parse_args()
    html = render(*payload())
    args.out.parent.mkdir(exist_ok=True, parents=True)
    with args.out.open("x", encoding="utf-8", newline="\n") as file:
        file.write(html)
    print("生成离线练习页", args.out)
