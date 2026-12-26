"""Pack a replay lab in the public demo only. Custom boards never import samples."""

from __future__ import annotations

from dataclasses import asdict

from shapely import LineString, Point

from probesplit.board import fingerprint, load, read_json, require
from probesplit.copper import Copper
from probesplit.session import study_for
from tools.native_cases import EX
from tools.omission_cam import ROOT, read_sample
from tools.omission_score import NETS
from tools.pair_score import variants


def model_for(board, study):
    return {
        "board": fingerprint(board),
        "net": study.topo.net,
        "matrix": study.summary(),
        "sites": [asdict(s) for s in study.topo.sites],
    }


def measured_lines(art, board, net):
    """Recover actual plotted endpoints, assigning a net only for display."""
    segments = [
        (t["layer"], LineString([t["a"], t["b"]])) for t in board["traces"] if t["net"] == net
    ]
    return [
        {"net": net, "a": mark.a, "b": mark.b, "width": mark.width, "layer": face}
        for face, marks in art.layers.items()
        for mark in marks
        if mark.kind == "line"
        and any(
            face == layer and max(line.distance(Point(p)) for p in (mark.a, mark.b)) < 0.00002
            for layer, line in segments
        )
    ]


def gap_detail(traces, center):
    """Measure the facing round caps on this coupon's horizontal top trace."""
    x, y = center
    runs = []
    for line in traces:
        a, b = line["a"], line["b"]
        if line["layer"] != 1 or a[1] != y or b[1] != y:
            continue
        width = line["width"]
        left, right = sorted((a[0], b[0]))
        runs.append((left - width / 2, right + width / 2, width))
    require(not any(a <= x <= b for a, b, _ in runs), "顶层走线跨过标注的断口")
    before = [r for r in runs if r[1] < x]
    after = [r for r in runs if x < r[0]]
    require(before and after, "断口两边缺少顶层走线")
    _, left, width = max(before, key=lambda r: r[1])
    right, _, other = min(after, key=lambda r: r[0])
    require(width == other and abs((left + right) / 2 - x) < 0.00001, "断口中心或线宽不符")
    return {"clearance": round(right - left, 6), "width": width}


def annotations(source, board, traces):
    """Rings and dashes are annotations, never used to compute readings."""
    marks = []
    removed = set(source.get("omitted", []))
    for t in board["traces"]:
        if t["id"] in removed:
            marks.append(
                {
                    "kind": "line",
                    "a": t["a"],
                    "b": t["b"],
                    "xy": [round((a + b) / 2, 6) for a, b in zip(t["a"], t["b"], strict=True)],
                }
            )
    for v in board["vias"]:
        if v["id"] in removed or source.get("condition") == "V01":
            marks.append({"kind": "via", "xy": v["xy"]})
    if gap := source.get("gap_center_mil"):
        center = [round(v * 0.0254, 6) for v in gap]
        marks.append({"kind": "gap", "xy": center, **gap_detail(traces, center)})
    return marks


def build_lab():
    boards, study_pair = variants()
    original = load(EX / "splitlab.json")
    models = {n: model_for(original, study_for(Copper(original, n))) for n in NETS}
    for revised, key in ((False, "LINK4"), (True, "LINK5")):
        models[key] = model_for(boards[revised], study_pair[revised]["LINK"])
    stimuli = {}
    answers = {}
    for paired in (False, True):
        prefix = "pair" if paired else "omission"
        folder = EX / (prefix + "s")
        observations = read_json(ROOT / f"evidence/{prefix}-readings.json")["bits"]
        score = read_json(ROOT / f"evidence/{prefix}s.json")["boards"]
        sources = read_json(folder / "origin.json")
        for ident, raw in observations.items():
            source = sources[ident]
            revised = source.get("revised", False)
            if paired:
                model = "LINK5" if revised else "LINK4"
                result = score[ident]["link"]
                truth = [source["condition"]]
            else:
                nets = score[ident]["nets"]
                model = next((n for n in NETS if nets[n]["omitted_sites"]), "LINK")
                result = nets[model]
                truth = result["omitted_sites"] or ["OK"]
            matrix = models[model]["matrix"]
            readings = "".join(str(raw["|".join(sorted(p))]) for p in matrix["tests"])
            require(readings == result["vector"], "实验台读数与离线重放不符")
            # Expose a table of measurements to the runner and keep provenance
            # and actual geometry in a separate object for deliberate reveal.
            stimuli[ident] = {"model": model, "readings": readings}
            board = boards[revised]
            art = read_sample(folder / ident)
            require(art.checksums == source["preserved"], "试验光绘文件摘要变化")
            traces = measured_lines(art, board, models[model]["net"])
            marks = annotations(source, board, traces)
            require(len(marks) == (0 if truth == ["OK"] else len(truth)), "标注与样本不对应")
            require(
                len(traces)
                == source["observed"]["lines"]
                - sum(t["net"] != models[model]["net"] for t in board["traces"]),
                "重绘的走线数不符",
            )
            answers[ident] = {
                "truth": truth,
                "marks": marks,
                "traces": traces,
                "via": bool(art.holes),
                "ratlines": source["observed"]["ratlines"],
                "archive": source["archive_sha256"],
            }
    return {"models": models, "samples": stimuli, "answers": answers}
