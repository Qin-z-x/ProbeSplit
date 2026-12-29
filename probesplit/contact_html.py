"""Assemble the shared browser contact planner from wheel resources."""

from __future__ import annotations

import json
from pathlib import Path

from . import __version__
from .board import require
from .web_assets import csp

STATIC = Path(__file__).resolve().with_name("static")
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


def render(payload):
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
        "zips": json.dumps(payload, separators=(",", ":")),
        "logic": logic,
        "scripts": " ".join(map(csp, [logic, *ui.values()])),
        "styles": csp(css),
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
