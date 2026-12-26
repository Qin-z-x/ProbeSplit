"""Rank new test lands by fault-pair separation, with geometric vetoes."""

from __future__ import annotations

import math
from collections import Counter
from dataclasses import asdict, dataclass, replace
from itertools import combinations, islice

from shapely import LineString, Point, Polygon, get_parts, union_all

from .board import number, require
from .copper import LAYERS, Copper, faces, land, outline, stroke
from .decision import Study, indices, separability, split_groups
from .session import session_id


@dataclass(frozen=True)
class Rules:
    diameter: float = 0.8
    clearance: float = 0.25
    edge: float = 0.5
    pitch: float = 0.5
    side: str = "both"
    budget: int = 1

    def check(self):
        for name, value, low, high in (
            ("测试点直径", self.diameter, 0.4, 3.0),
            ("净距", self.clearance, 0.12, 5.0),
            ("板边净距", self.edge, 0.2, 10.0),
            ("采样间距", self.pitch, 0.1, 10.0),
        ):
            require(number(value) and low <= value <= high, f"{name} 必须在 {low}–{high} mm 内")
        require(self.side in ("top", "bottom", "both"), "探针面无效")
        require(type(self.budget) is int and 1 <= self.budget <= 4, "增点预算须在 1 至 4 内")


@dataclass(frozen=True)
class Candidate:
    layer: int
    xy: tuple[float, float]
    node: int
    margin: float
    gain: int
    splits: int


def samples(copper: Copper, rules: Rules):
    sides = {"both": LAYERS, "top": (1,), "bottom": (2,)}[rules.side]
    seen = set()
    for l in sides:
        for coords in copper.paths(l):
            path = LineString(coords)
            count = max(1, math.ceil(path.length / rules.pitch))
            require(count <= 20000, "采样点过多，请增大间隔")
            for i in range(count):
                p = path.interpolate((i + 0.5) / count, normalized=True)
                key = (l, (round(p.x, 6), round(p.y, 6)))
                if key not in seen:
                    seen.add(key)
                    require(len(seen) <= 20000, "单网络超过两万个采样点，请增大间隔")
                    yield key


class Clearance:
    """Geometry filter. Does not replace the EDA or a fixture design review."""

    def __init__(self, copper: Copper, study: Study, rules: Rules):
        self.copper = copper
        self.study = study
        self.rules = rules
        board = copper.board
        self.boundary = Polygon(board["outline"])
        self.obstacles = {}
        for l in LAYERS:
            objects = [outline(p) for p in board["pads"] if l in faces(p)]
            objects.extend(land(v) for v in board["vias"])
            objects.extend(
                stroke(t) for t in board["traces"] if t["net"] != copper.net and t["layer"] == l
            )
            self.obstacles[l] = union_all(objects)
        self.cuts = {l: [Point(s.xy) for s in study.topo.sites if s.layer == l] for l in LAYERS}

    def screen(self, l: int, xy: tuple[float, float]):
        rules = self.rules
        radius = rules.diameter / 2
        p = Point(xy)
        edge_distance = p.distance(self.boundary.boundary) - radius
        if not self.boundary.contains(p) or edge_distance < rules.edge:
            return "board_edge"
        obs = self.obstacles[l]
        nearest = p.distance(obs) - radius if not obs.is_empty else math.inf
        if nearest < rules.clearance:
            return "clearance"
        if self.copper.cross_section(l, xy) is None:
            return "junction"
        cut_distance = min((p.distance(q) for q in self.cuts[l]), default=math.inf) - radius
        if cut_distance < 0.05:
            return "fault_overlap"
        # A disk must touch just one original region and never bridge adjacent
        # parallel traces, even ones already joined elsewhere on the same net.
        nearby = [(g, i) for g, i in self.study.topo.regions[l] if p.distance(g) < radius + 0.02]
        if len(nearby) != 1 or not nearby[0][0].covers(p):
            return "multiple_regions"
        patch = p.buffer(radius + 0.02, quad_segs=32).intersection(self.copper.metals[l])
        if len(get_parts(patch)) != 1:
            return "parallel_trace"
        margin = min(edge_distance - rules.edge, nearest - rules.clearance, cut_distance - 0.05)
        return nearby[0][1], round(margin, 5)


def separation_bits(study: Study):
    """One bit per previously indistinguishable pair. Combining gains is set union."""
    pairs = [pair for g in study.groups for pair in combinations(indices(g), 2)]
    anchor = study.mask(study.labels[0])
    masks = {}
    for node, v in enumerate(study.masks):
        col = v ^ anchor
        masks[node] = sum(1 << i for i, (a, b) in enumerate(pairs) if ((col >> a) ^ (col >> b)) & 1)
    return pairs, masks


def select(candidates: list[Candidate], rules: Rules):
    """Exact budgeted search on small deduplicated shortlists, greedy otherwise."""

    def compatible(a, b):
        return a.layer != b.layer or math.dist(a.xy, b.xy) >= rules.diameter + rules.clearance

    if len(candidates) <= 24 or rules.budget == 1:
        best = []
        best_gain = 0
        for n in range(1, min(rules.budget, len(candidates)) + 1):
            for items in combinations(candidates, n):
                if not all(compatible(a, b) for a, b in combinations(items, 2)):
                    continue
                union = 0
                for item in items:
                    union |= item.splits
                if union.bit_count() > best_gain:
                    best_gain = union.bit_count()
                    best = list(items)
        return best, "shortlist_exact"
    chosen = []
    covered = 0
    for _ in range(rules.budget):
        options = [
            p
            for p in candidates
            if p.splits & ~covered and all(compatible(p, other) for other in chosen)
        ]
        if not options:
            break
        winner = max(options, key=lambda p: (p.splits & ~covered).bit_count())
        chosen.append(winner)
        covered |= winner.splits
    return chosen, "shortlist_greedy"


def screen_candidates(copper: Copper, study: Study, rules: Rules):
    """Screen a position once. Side and budget may restrict it further, never relax it."""
    rules.check()
    check = Clearance(copper, study, rules)
    pairs, masks = separation_bits(study)
    rejects = {layer: Counter() for layer in LAYERS}
    valid = []
    for l, xy in samples(copper, rules):
        result = check.screen(l, xy)
        if isinstance(result, str):
            rejects[l][result] += 1
            continue
        node, margin = result
        delta = masks[node]
        valid.append(Candidate(l, xy, node, margin, delta.bit_count(), delta))
    valid.sort(key=lambda p: (-p.gain, -p.margin, p.layer, p.xy))
    return pairs, valid, rejects


def _rank(study, rules, screened, model, *, preview=False):
    pairs, points, exclusions = screened
    sides = {"both": LAYERS, "top": (1,), "bottom": (2,)}[rules.side]
    valid = [p for p in points if p.layer in sides]
    rejects = sum((exclusions[l] for l in sides), Counter())
    sampled = len(valid) + sum(rejects.values())
    # One high-clearance representative for each distinct information gain.
    unique = {}
    for p in valid:
        if p.gain:
            unique.setdefault(p.splits, p)
    selected, method = select(list(unique.values()), rules)

    def export(candidate):
        bits = indices(candidate.splits)
        if preview:
            bits = islice(bits, 12)
        return {
            "layer": candidate.layer,
            "xy": list(candidate.xy),
            "margin_mm": candidate.margin,
            "single_gain": candidate.gain,
            "resolves": [[study.keys[i], study.keys[j]] for i, j in (pairs[k] for k in bits)],
        }

    anchor = study.mask(study.labels[0])
    extra = [study.masks[p.node] ^ anchor for p in selected]
    result_groups = [part for group in study.groups for part in split_groups(group, extra)]
    result_groups.sort(key=lambda g: g & -g)
    before = separability(study.groups)
    after = separability(result_groups)
    answer = {
        "rules": asdict(rules),
        "sampled": sampled,
        "feasible": len(valid),
        "positive": sum(p.gain > 0 for p in valid),
        "rejects": dict(sorted(rejects.items())),
        "method": method,
        "shortlist": len(unique),
        "selected": [export(p) for p in selected],
        "before": before,
        "predicted": after,
        "gain": after["distinguished"] - before["distinguished"],
    }
    if not preview:
        answer.update(
            schema="probesplit.plan/1",
            net=study.topo.net,
            model=model,
            ranked=[export(p) for p in valid[:12]],
            predicted_groups=[study.names(g) for g in result_groups],
        )
    return answer


def optimize(copper: Copper, study: Study, rules: Rules = Rules()):
    screened = screen_candidates(copper, study, rules)
    return _rank(study, rules, screened, session_id(copper.board, study))


def design_menu(copper: Copper, study: Study):
    """Twelve reproducible, bounded previews for a self-contained HTML file.

    All gains use complete split sets. Only the list of example pairs per
    land is shortened in the view. CLI and ECO retain the full witness.
    """
    defaults = Rules()
    screened = screen_candidates(copper, study, defaults)
    return {
        side: [
            _rank(study, replace(defaults, side=side, budget=n), screened, None, preview=True)
            for n in range(1, 5)
        ]
        for side in ("both", "top", "bottom")
    }
