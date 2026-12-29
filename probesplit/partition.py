"""Compare equivalence classes, never their names or just their sizes."""

from __future__ import annotations

import math
from collections import defaultdict
from collections.abc import Hashable, Mapping
from itertools import product

from .board import XY, require

MAX_PADS = 512


def groups(labels: Mapping[str, Hashable]) -> list[list[str]]:
    """Canonical partition. IDs from a drawing, raster or graph need not agree."""
    blocks = defaultdict(list)
    for key in sorted(labels):
        blocks[labels[key]].append(key)
    return sorted(blocks.values())


def pairs(n):
    return n * (n - 1) // 2


def _differences(kind, partition, opposite, spots):
    """One spanning star per split or merge. Endpoints are illustrative only."""
    findings = []
    for name, labels in sorted(partition.items()):
        by_other = defaultdict(list)
        for label in labels:
            by_other[opposite[label]].append(label)
        if len(by_other) == 1:
            continue
        # Start with the largest block. Prefer a pair on one side and then
        # the shortest projected distance. Do not imply physical reachability.
        parts = sorted(by_other.values(), key=lambda xs: (-len(xs), xs))

        def rank(pair):
            a, b = pair
            s, x = spots[a]
            t, y = spots[b]
            return (s != t, round(math.dist(x, y), 6), a, b)

        witnesses = []
        for other in parts[1:]:
            a, b = min(product(parts[0], other), key=rank)
            witnesses.append(sorted((a, b)))
        findings.append(
            {
                "kind": kind,
                "group": name,
                "parts": parts,
                "affected": pairs(len(labels)) - sum(pairs(len(part)) for part in parts),
                "witnesses": witnesses,
            }
        )
    return findings


def compare_partitions(
    reference: Mapping[str, str],
    observed: Mapping[str, Hashable],
    spots: Mapping[str, tuple[int, XY]],
):
    """Count unordered disagreements via the intersections of the two partitions.

    The result stays linear in the number of contacts. Witness selection may
    compare a quadratic number of candidates but never stores a square matrix.
    """
    require(
        2 <= len(reference) <= MAX_PADS and reference.keys() == observed.keys() == spots.keys(),
        f"设计、铜层和定位必须对应同一组 2–{MAX_PADS} 个端点",
    )
    targets = defaultdict(list)
    for label in sorted(reference):
        targets[reference[label]].append(label)
    found = {f"C{i:03d}": block for i, block in enumerate(groups(observed), 1)}
    membership = {label: name for name, block in found.items() for label in block}
    opens = _differences("open", targets, membership, spots)
    shorts = _differences("short", found, reference, spots)
    total = pairs(len(reference))
    expected_on = sum(pairs(len(v)) for v in targets.values())
    actual_on = sum(pairs(len(v)) for v in found.values())
    lost = sum(item["affected"] for item in opens)
    gained = sum(item["affected"] for item in shorts)
    shared = expected_on - lost
    require(shared == actual_on - gained >= 0, "两种统计的共有导通对数不同")
    return {
        "status": "different" if opens or shorts else "same_partition",
        "counts": {
            "terminals": len(reference),
            "networks": len(targets),
            "components": len(found),
            "pairs": total,
            "design_connected": expected_on,
            "artwork_connected": actual_on,
            "open": lost,
            "short": gained,
            "both_connected": shared,
            "both_separate": total - shared - lost - gained,
        },
        "design": dict(sorted(targets.items())),
        "artwork": found,
        "findings": opens + shorts,
    }
