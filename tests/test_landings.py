"""Probe guidance needs exposed copper, not a via or a hollow pad centre."""

import io
import math
import tempfile
import unittest
from contextlib import redirect_stdout
from copy import deepcopy
from dataclasses import replace
from pathlib import Path
from zipfile import ZipFile

from shapely import LineString, Point

from probesplit import ProbeError
from probesplit.__main__ import main
from probesplit.board import load, read_json
from probesplit.cam_input import MASK_NAMES, NAMES, ROUND_RECT, Mark, parse_mask, read_artwork
from probesplit.copper import Copper, contact_map, outline, pad_drill, probe_locations
from probesplit.landings import check_landings, margin

ROOT = Path(__file__).resolve().parents[1]
EX = ROOT / "examples"
PULSE = EX / "cam" / "pulse"


class ProbeDiskTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.board = load(EX / "pulse.json")
        cls.pads = {p["label"]: p for p in cls.board["pads"]}
        cls.art = read_artwork(PULSE, masks=True)
        cls.bat = Copper(cls.board, "BAT")

    def test_round_and_both_slot_orientations_clear_holes(self):
        slot = self.pads["J1.7~1"]
        cross = dict(
            slot, shape=["OVAL", *slot["shape"][:0:-1]], hole=["SLOT", *slot["hole"][:0:-1]]
        )
        for pad in [self.pads["J2.1"], slot, cross]:
            a, b, d = pad_drill(pad)
            bore = (Point(a) if a == b else LineString([a, b])).buffer(d / 2, quad_segs=128)
            options = probe_locations(pad)
            self.assertEqual(set(options), {"1", "2"})
            for loc in options.values():
                disk = Point(loc["xy"]).buffer(loc["radius"], quad_segs=128)
                self.assertTrue(outline(pad).contains(disk))
                self.assertGreater(bore.distance(disk), 0.0049)
                self.assertFalse(disk.covers(Point(pad["xy"])))

    def test_openings_per_side_and_conservative_ring(self):
        pad = self.pads["J2.1"]
        p = dict(pad, mask={"topSolderMask": -0.15, "bottomSolderMask": 0.8})
        smaller, larger = probe_locations(p).values()
        self.assertLess(smaller["xy"][0], larger["xy"][0])
        self.assertLess(smaller["radius"], larger["radius"])
        self.assertEqual(larger, probe_locations(pad)["1"])
        p["mask"]["topSolderMask"] = -0.28
        self.assertEqual(list(probe_locations(p)), ["2"])
        self.assertFalse(probe_locations(dict(p, kind=2)))
        self.assertFalse(probe_locations(dict(p, mask={})))

    def test_oversize_window_does_not_enlarge_copper(self):
        p = dict(self.pads["C2.1"], shape=["RECT", 0.20, 0.7], mask={"topSolderMask": 0.9})
        self.assertFalse(probe_locations(p))
        p["shape"][1] = 0.26
        self.assertAlmostEqual(probe_locations(p)["1"]["radius"], 0.125)
        self.assertFalse(probe_locations(dict(p, mask={"topSolderMask": -0.01})))

    def test_same_net_via_blocks_or_reduces_disk(self):
        p = self.pads["C2.1"]
        via = {"id": "extra-hole", "drill": 0.25, "xy": p["xy"]}
        self.assertFalse(contact_map([p], [via]))
        via["xy"] = [p["xy"][0] + 0.3, p["xy"][1]]
        got = contact_map([p], [via])["C2.1"]["1"]
        self.assertAlmostEqual(got["radius"], 0.17, delta=0.000002)

    def test_round_rect_corner_is_not_an_enclosing_box(self):
        f = Mark((0, 0), (0, 0), 1.2, 1.4, "RoundRect", 0.1)
        self.assertAlmostEqual(margin(f, [0, 0]), 0.6)
        self.assertAlmostEqual(margin(f, [0.5, 0.6]), 0.1)
        self.assertAlmostEqual(margin(f, [0.6, 0.7]), (1 - math.sqrt(2)) * 0.1)
        self.assertLess(margin(f, [0.59, 0.69]), 0)

    def test_unknown_macro_polarity_rotation_and_stroke_rejected(self):
        raw = (PULSE / MASK_NAMES[0]).read_text(encoding="utf8")
        self.assertEqual(len(parse_mask(raw)), 60)
        for bad in [
            raw.replace(ROUND_RECT, ROUND_RECT.replace("1,1,", "1,0,", 1)),
            raw.replace(ROUND_RECT, ""),
            raw.replace(ROUND_RECT, ROUND_RECT + "\n" + ROUND_RECT),
            raw.replace("0.1016X-0.4X0.45X0.4X0.45", "0.1016X-0.4X0.45X0.4X0.44", 1),
            raw.replace("G75*", "%LPC*%"),
            raw.replace("D03*", "D01*", 1),
            raw.replace("M02*", ""),
        ]:
            self.assertNotEqual(raw, bad)
            with self.assertRaises(ProbeError):
                parse_mask(bad)

    def test_whole_disk_must_fit_even_when_centre_is_open(self):
        art = deepcopy(self.art)
        xy = self.pads["C2.1"]["xy"]
        i = next(i for i, m in enumerate(art.masks[1]) if math.dist(xy, m.a) < 0.003)
        art.masks[1][i] = replace(art.masks[1][i], kind="C", width=0.5, height=0.5, corner=0)
        self.assertGreater(margin(art.masks[1][i], xy), 0.2)
        with self.assertRaisesRegex(ProbeError, "开窗"):
            check_landings(art, self.board, self.bat.contacts)

    def test_hole_center_and_missing_bottom_fail(self):
        bad = deepcopy(self.bat.contacts)
        bad["J2.1"]["2"]["xy"] = self.pads["J2.1"]["xy"]
        with self.assertRaisesRegex(ProbeError, "碰到钻孔"):
            check_landings(self.art, self.board, bad)
        art = deepcopy(self.art)
        art.masks[2] = []
        with self.assertRaisesRegex(ProbeError, "阻焊闪绘"):
            check_landings(art, self.board, self.bat.contacts)
        with self.assertRaisesRegex(ProbeError, "阻焊层"):
            check_landings(read_artwork(PULSE), self.board, self.bat.contacts)

    def test_actual_zip_and_cli(self):
        with tempfile.TemporaryDirectory() as d:
            zfile = Path(d) / "cam.zip"
            out = Path(d) / "tips.json"
            with ZipFile(zfile, "w") as z:
                for name in (*NAMES, *MASK_NAMES):
                    z.write(PULSE / name, name)
            with redirect_stdout(io.StringIO()) as stdout:
                self.assertEqual(
                    main(
                        [
                            "tips",
                            str(EX / "pulse.json"),
                            "-n",
                            "BAT",
                            "--artwork",
                            str(zfile),
                            "-o",
                            str(out),
                        ]
                    ),
                    0,
                )
            self.assertIn("6 个落针区", stdout.getvalue())
            data = read_json(out)
            self.assertEqual(len(data["from_members"]), 6)
            self.assertEqual(data["contacts"], self.bat.contacts)
            self.assertEqual(len(data["checks"]), 6)
            self.assertFalse(data["physical_test"])

    def test_only_named_routed_endpoints(self):
        rows = read_json(ROOT / "evidence/landings.json")
        self.assertEqual(rows["summary"], {"versions": 5, "pads": 200, "faces": 224, "excluded": 3})
        for name, entry in rows["boards"].items():
            self.assertEqual(entry["excluded"], ["U2.7"] if name.startswith("pulse") else [])
            self.assertEqual(
                entry["checked_faces"], len({(r["label"], r["layer"]) for r in entry["checks"]})
            )
            for row in entry["checks"]:
                self.assertGreaterEqual(
                    min(v for v in row["limits_mm"].values() if v is not None), row["radius"]
                )
