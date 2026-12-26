"""Small synthetic counterexamples in mm. Never described as EDA exports."""


def fixture(points, lines, *, vias=()):
    pads = []
    pins = []
    for label, (x, y, layer) in points.items():
        pads.append(
            {
                "id": "P" + label,
                "label": label,
                "ref": label,
                "pin": "1",
                "net": "N",
                "layer": layer,
                "xy": [x, y],
                "shape": ["ELLIPSE", 1, 1],
                "angle": 0,
                "plated": True,
                "hole": ["ROUND", 0.45] if layer == 12 else None,
                "kind": 0,
                "offset": [0, 0],
                "mask": {"topSolderMask": 0.05, "bottomSolderMask": 0.05},
            }
        )
        pins.append({"ref": label, "pin": "1", "net": "N"})
    return {
        "name": "Synthetic",
        "schema": "probesplit.board/1",
        "pcb": "Coupon",
        "unit": "mm",
        "layers": [1, 2],
        "outline": [[0, 0], [20, 0], [20, 20], [0, 20]],
        "pins": pins,
        "pads": pads,
        "traces": [
            {"id": f"L{i}", "layer": l, "net": "N", "a": a, "b": b, "width": 0.2}
            for i, (l, a, b) in enumerate(lines)
        ],
        "vias": [
            {"id": f"V{i}", "xy": where, "net": "N", "diameter": 0.6, "drill": 0.3, "kind": 0}
            for i, where in enumerate(vias)
        ],
        "unsupported": [],
        "checks": {"drc": 0, "schDrc": 0, "ratlines": 0},
        "source": {"tool": "synthetic"},
    }


def star():
    return fixture(
        {"A": (2, 10, 1), "B": (18, 10, 1), "C": (10, 18, 1)},
        [(1, (2, 10), (18, 10)), (1, (10, 10), (10, 18))],
    )


def loop():
    return fixture(
        {"A": (2, 10, 1), "B": (18, 10, 1)},
        [(1, (2, 10), (10, y)) for y in (5, 15)] + [(1, (10, y), (18, 10)) for y in (5, 15)],
    )
