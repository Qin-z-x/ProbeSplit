"""One connector has four different plated, oblong pads sharing pin number 7."""

import unittest
from dataclasses import replace
from pathlib import Path

from shapely import LineString

from probesplit import ProbeError
from probesplit.board import load, read_json
from probesplit.cam import contacts, validate_registration
from probesplit.cam_input import read_artwork
from probesplit.copper import Copper, access_reason, annulus, outline, pad_drill
from probesplit.eco import verify_revision
from probesplit.planner import Rules, optimize
from probesplit.session import study_for

EX = Path(__file__).resolve().parents[1] / "examples"


class SlotTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.board = load(EX / "pulse.json")
        cls.copper = Copper(cls.board, "GND")
        cls.study = study_for(cls.copper)
        cls.slots = [p for p in cls.copper.pads if p["hole"] and p["hole"][0] == "SLOT"]

    def test_four_shields_same_pin_distinct_coordinates(self):
        cam = read_artwork(EX / "cam" / "pulse")
        validate_registration(cam, self.board)
        self.assertEqual(len(self.slots), 4)
        self.assertEqual({p["pin"] for p in self.slots}, {"7"})
        tips = contacts(cam, self.board, self.study)
        self.assertEqual(len({tips[p["label"]] for p in self.slots}), 4)
        self.assertEqual(len(tips), 20)
        self.assertEqual(len(self.study.columns), 190)
        self.assertEqual(len(self.study.keys), 32)
        self.assertEqual(len(self.study.groups), 22)
        self.assertEqual(len(self.study.topo.notes), 4)
        self.assertEqual(self.study.analyze()["next"]["policy"], "balanced")

    def test_reverse_g85_ok_but_mismatch_rejected(self):
        cam = read_artwork(EX / "cam" / "pulse")
        i = next(i for i, q in enumerate(cam.holes) if q.a != q.b)
        h = cam.holes[i]
        cam.holes[i] = replace(h, a=h.b, b=h.a)
        self.assertEqual(len(contacts(cam, self.board, self.study)), 20)
        for broken in (
            replace(h, b=h.a),
            replace(h, width=h.width + 0.02),
            replace(h, b=(h.b[0] + 0.015, h.b[1])),
        ):
            cam.holes[i] = broken
            with self.subTest(broken=broken), self.assertRaisesRegex(ProbeError, "槽孔"):
                contacts(cam, self.board, self.study)

    def test_ring_margin_vs_explicit_void(self):
        for pad in self.slots:
            for axis in (0, 1):
                p = dict(pad)
                if axis:
                    p["shape"] = ["OVAL", *p["shape"][:0:-1]]
                    p["hole"] = ["SLOT", *p["hole"][:0:-1]]
                a, b, d = pad_drill(p)
                drilled = LineString([a, b]).buffer(d / 2, quad_segs=96)
                self.assertTrue(outline(p).contains(drilled))
                self.assertAlmostEqual(
                    annulus(p), outline(p).exterior.distance(drilled), delta=0.0001
                )
                self.assertGreater(annulus(p), 0.24)
                self.assertEqual(access_reason(p), "")
                shrink = {"topSolderMask": -0.16, "bottomSolderMask": -0.16}
                self.assertIn("开窗", access_reason({**p, "mask": shrink}))
                self.assertIn("数据不全", access_reason({**p, "mask": {}}))

    def test_unsupported_hole_geometry(self):
        slot = self.slots[0]
        for change in (
            {"offset": [0.004, 0]},
            {"angle": 90},
            {"shape": ["RECT", 1, 1.7]},
            {"hole": ["SLOT", 0.50, 0.50]},
        ):
            with self.subTest(change=change), self.assertRaisesRegex(ProbeError, "槽孔"):
                pad_drill({**slot, **change})
        narrow = {**slot, "shape": ["OVAL", 0.60, 1.30]}
        self.assertIn("焊环", access_reason(narrow))

    def test_real_three_point_eco_and_second_readonly_capture(self):
        after = load(EX / "pulse-ground.json")
        result = verify_revision(self.board, after, "GND", None, Rules(budget=4))
        self.assertEqual(result["gain"], 10)
        self.assertEqual(result["original_columns_preserved"], 190)
        self.assertEqual(result["new_terminals"], ["@PS1", "@PS2", "@PS3"])
        self.assertEqual(result["after"]["ambiguous"], 13)
        self.assertIn(["T25"], result["after_groups"])
        self.assertIn(["T15", "V05"], result["after_groups"])
        e = EX.parent / "evidence"
        saved = read_json(e / "pulse-ground-verified.json")
        audit = read_json(e / "pulse-ground-readonly.json")
        for proof in [saved, audit]:
            self.assertEqual(result, {k: proof[k] for k in result})
            self.assertEqual(proof["source_preserved"], self.board["source"]["project_sha256"])
        self.assertEqual(saved["gerber_flash_check"], audit["gerber_flash_check"])
        self.assertEqual(audit["revision_preserved"], after["source"]["project_sha256"])
        self.assertEqual(audit["operation"], "read_only_recheck")

    def test_bottom_flying_probe_label_and_type_must_match(self):
        after = load(EX / "pulse-ground.json")
        spec = read_json(EX.parent / "evidence/pulse-ground-verified.json")["fixed_sites"]
        study = study_for(Copper(after, "GND"), spec)
        cam = read_artwork(EX / "cam/pulse-ground")
        self.assertEqual(len(contacts(cam, after, study)), 23)
        target = next(q for q in cam.pins if q.name == "TPJLC2_PS1")
        cam.pins.remove(target)
        for diff in [{"face": 1}, {"test": False}, {"name": "TPJLC_PS1"}, {"net": "BAT"}]:
            altered = replace(target, **diff)
            cam.pins.add(altered)
            with self.subTest(diff=diff), self.assertRaisesRegex(ProbeError, "飞针表"):
                contacts(cam, after, study)
            cam.pins.remove(altered)

    def test_multi_probe_gains_are_a_union(self):
        seq = [optimize(self.copper, self.study, Rules(budget=i)) for i in range(1, 5)]
        self.assertEqual([r["gain"] for r in seq], [6, 8, 10, 10])
        self.assertEqual([len(r["selected"]) for r in seq], [1, 2, 3, 3])
        p = seq[-1]["selected"]
        self.assertEqual([s["layer"] for s in p], [2, 2, 2])
        self.assertEqual(sum(s["single_gain"] for s in p), 14)
        self.assertEqual(len({tuple(t) for s in p for t in s["resolves"]}), 10)
        self.assertEqual(optimize(self.copper, self.study, Rules(side="top", budget=4))["gain"], 0)
