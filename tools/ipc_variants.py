"""Two editable controls for a netlist comparison. Use only new directories."""

from __future__ import annotations

import argparse
from dataclasses import replace
from pathlib import Path

from tools.make_coupon import ORIGINAL, Drawing, create


def exchanged() -> Drawing:
    """Exchange B1 and A2 in both documents without moving their two lands."""
    a = ORIGINAL
    swap = {"B1": "LINK", "A2": "STAR"}
    pads = [(ref, swap.get(ref, net), *xy) for ref, net, *xy in a.pads]
    schematic = a.schematic_xy.copy()
    schematic["B1"], schematic["A2"] = schematic["A2"], schematic["B1"]
    tracks = a.tracks.copy()
    tracks[0] = ("STAR", 1, [(180, 900), (560, 900), (660, 900), (810, 1050), (1330, 1050)])
    tracks[2] = ("LINK", 1, [(940, 900), (940, 800), (1090, 650), (1330, 650), (1330, 250)])
    return replace(a, name="SplitLabSwap", pads=pads, tracks=tracks, schematic_xy=schematic)


def renamed() -> Drawing:
    """Same conductors and endpoint partition, no shared net labels."""
    a = ORIGINAL
    names = {"STAR": "BUS3", "LINK": "BUS4", "LOOP": "PAIR"}
    return replace(
        a,
        name="SplitLabNames",
        nets=[names[n] for n in a.nets],
        pads=[(ref, names[n], *p) for ref, n, *p in a.pads],
        tracks=[(names[n], layer, path) for n, layer, path in a.tracks],
        vias=[(key, names[n], x, y) for key, n, x, y in a.vias],
    )


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("new_directory", type=Path)
    output = parser.parse_args().new_directory
    output.mkdir(parents=True, exist_ok=False)
    for control in (exchanged(), renamed()):
        print(create(output / control.name, control))
