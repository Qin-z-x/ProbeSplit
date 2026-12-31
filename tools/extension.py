"""Build a local EasyEDA extension. Work only from an explicit source allow-list."""

from __future__ import annotations

import argparse
import hashlib
import json
import re
import zipfile
from pathlib import Path

from probesplit import __version__
from probesplit.board import require
from probesplit.web_assets import pack

ROOT = Path(__file__).resolve().parents[1]
HERE = ROOT / "extension"
STATIC = ROOT / "probesplit/static"
TARGET = ROOT / "docs/ProbeSplit.eext"
MODES = {"probe": "从当前 PCB 选测点", "compare": "核对出图"}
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
    "zipopen-geometry.js",
    "contact-geometry.js",
    "contact-plan.js",
    "contact-review.js",
)
DISPLAY = ("fab-geometry.js", "fab-map.js", "contact-plot.js")
BLOCK = re.compile(
    r"\b(?:fetch|XMLHttpRequest|WebSocket|EventSource|sendBeacon|localStorage|sessionStorage|indexedDB|eval|importScripts)\b|https?://(?!www\.w3\.org/2000/svg)"
)


def script(*paths):
    text = "\n".join(p.read_text("utf8") for p in paths)
    require("</script" not in text.lower() and not BLOCK.search(text), "扩展脚本含非本地引用")
    return text


def render(kind):
    require(kind in MODES, "扩展模式错误")
    page = (HERE / "window.html").read_text("utf8")
    values = {
        "title": MODES[kind],
        "kind": kind,
        "version": __version__,
        "sheet": (HERE / "window.css").read_text("utf8"),
        "logic": script(*(STATIC / k for k in CORE), HERE / "core.js", HERE / "job.js"),
        "ui": script(*(STATIC / k for k in DISPLAY), HERE / "host.js", HERE / "ui.js"),
    }
    for key, value in values.items():
        marker = "<!--" + key + "-->"
        require(page.count(marker) == 1, "扩展模板插槽缺失 " + key)
        page = page.replace(marker, value)
    require(
        "<!--" not in page and "connect-src 'none'" in page and not BLOCK.search(page),
        "扩展窗口须在本地运行",
    )
    return page


def sources():
    manifest = (HERE / "extension.json").read_text("utf8")
    meta = json.loads(manifest)
    require(
        meta["version"] == __version__
        and set(meta["headerMenus"]) == {"pcb"}
        and not meta["activationEvents"]
        and not meta["dependentExtensions"],
        "扩展版本或启动方式不符",
    )
    require(
        meta["entry"] == "./dist/index" and re.fullmatch("[0-9a-z]{32}", meta["uuid"]),
        "扩展标识无效",
    )
    return {
        "extension.json": manifest.encode(),
        "LICENSE": (ROOT / "LICENSE").read_text("utf8").encode(),
        "images/logo.png": (HERE / "logo.png").read_bytes(),
        "dist/index.js": script(HERE / "entry.js").encode(),
        **{"iframe/" + kind + ".html": render(kind).encode() for kind in MODES},
    }


def verify(path=TARGET):
    expected = sources()
    with zipfile.ZipFile(path) as archive:
        require(
            sorted(archive.namelist()) == sorted(expected)
            and all(archive.read(k) == v for k, v in expected.items()),
            "扩展包与当前源码不同",
        )
    return hashlib.sha256(path.read_bytes()).hexdigest()


def build(output):
    require(output.suffix == ".eext", "请选择 .eext 文件")
    with output.open("xb") as f:
        f.write(pack(sources()))
    return verify(output)


if __name__ == "__main__":
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("output", type=Path)
    print(build(ap.parse_args().output))
