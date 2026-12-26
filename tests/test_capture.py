import json
import unittest
from pathlib import Path

from probesplit import ProbeError
from probesplit.board import load, validate
from probesplit.capture import match_route, unique_pads

PULSE = Path(__file__).parents[1] / "examples" / "pulse.json"


class CaptureTests(unittest.TestCase):
    def test_real_snapshot(self):
        b = load(PULSE)
        self.assertEqual([len(b[k]) for k in ("pins", "pads", "traces", "vias")], [57, 60, 201, 17])
        self.assertEqual(
            len({p["label"] for p in b["pads"] if p["ref"] == "J1" and p["pin"] == "7"}), 4
        )
        self.assertEqual(b["checks"]["route_segments"], 224)
        self.assertEqual(b["checks"]["route_pads"], 60)
        self.assertLess(b["checks"]["sampled_hausdorff_mm"], 0.0001)

    def test_inconsistent_sources_rejected(self):
        for key, field, val in (
            ("pins", "net", "WRONG"),
            ("pads", "net", "WRONG"),
            ("vias", "kind", 1),
            ("traces", "width", 0),
        ):
            with self.subTest(key=key):
                b = load(PULSE)
                b[key][0][field] = val
                with self.assertRaises(ProbeError):
                    validate(b)
        for k in ("drc", "schDrc", "ratlines"):
            b = load(PULSE)
            b["checks"][k] = 1
            with self.assertRaisesRegex(ProbeError, k):
                validate(b)

    def test_reject_pour_or_extra_layer(self):
        b = json.loads(PULSE.read_text(encoding="utf8"))
        for key, val in (("unsupported", ["pour P1"]), ("layers", [1, 2, 3])):
            with self.assertRaises(ProbeError):
                validate({**b, key: val})

    def test_duplicate_observations(self):
        pad = {
            "mask": {"topSolderMask": 2},
            "id": "X",
            "ref": "U1",
            "pin": "1",
            "net": "BUS",
            "layer": 1,
            "xy": [0, 0],
            "shape": ["RECT", 40, 20, 0],
            "angle": -90.00000000000001,
            "offset": [0, 0],
            "plated": False,
            "hole": None,
            "kind": 0,
        }
        free = {**pad, "ref": "", "angle": -90}
        self.assertEqual(len(unique_pads([free, pad])), 1)
        self.assertEqual(unique_pads([pad, free])[0]["label"], "U1.1")
        with self.assertRaisesRegex(ProbeError, "两次读数"):
            unique_pads([pad, {**free, "net": "bad"}])

    def test_route_matches_geometry_not_counts(self):
        trace = {"net": "BUS", "layer": 1, "width": 0.254, "a": [0, 0], "b": [10, 0]}
        route = {
            "components": {},
            "vias": [],
            "layers": {"route": [1, 2]},
            "tracks": [
                {"net": "BUS", "layer": 1, "width": 0.254, "path": [[0, 0], [3, 0], [10, 0]]}
            ],
        }
        self.assertEqual(match_route([], [trace], [], route)["route_segments"], 2)
        route["tracks"][0]["path"][1][1] = 0.1
        with self.assertRaisesRegex(ProbeError, "位置不符"):
            match_route([], [trace], [], route)

    def test_route_gap_and_extra_copper(self):
        trace = {"net": "BUS", "layer": 1, "width": 0.254, "a": [0, 0], "b": [10, 0]}

        def path(a, b):
            return {"net": "BUS", "layer": 1, "width": 0.254, "path": [[a, 0], [b, 0]]}

        for tracks in ([path(0, 4), path(6, 10)], [path(0, 11)]):
            route = {"components": {}, "vias": [], "layers": {"route": [1, 2]}, "tracks": tracks}
            with self.assertRaisesRegex(ProbeError, "位置不符"):
                match_route([], [trace], [], route)
