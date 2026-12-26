import unittest
from copy import deepcopy
from io import BytesIO
from pathlib import Path
from zipfile import ZipFile

from probesplit import ProbeError
from probesplit.benchmark import assess
from probesplit.board import load, read_json
from probesplit.copper import Copper
from probesplit.eco import verify_revision
from probesplit.gerber import verify_flashes
from probesplit.planner import Rules
from probesplit.session import study_for

EX = Path(__file__).resolve().parents[1] / "examples"


class EcoTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.before = load(EX / "pulse.json")
        cls.after = load(EX / "pulse-ps1.json")
        cls.spec = read_json(EX / "bat.sites.json")

    def test_reopened_native_revision(self):
        v = verify_revision(self.before, self.after, "BAT", self.spec, Rules())
        self.assertEqual(v["original_pads_preserved"], 60)
        self.assertEqual(v["original_columns_preserved"], 6)
        self.assertEqual(v["new_terminals"], ["@PS1"])
        self.assertEqual(v["after"]["distinguished"], 21)
        model = study_for(Copper(self.after, "BAT"), self.spec)
        self.assertEqual(model.simulate("T", ("C2.1", "@PS1")), "open")
        self.assertEqual(model.simulate("V", ("C2.1", "@PS1")), "closed")
        self.assertTrue(assess(model, self.after)["copper_match"])

    def test_near_via_crack_still_ambiguous(self):
        spec = deepcopy(self.spec)
        spec["sites"].append({"key": "T2", "kind": "trace", "layer": 1, "xy": [11.402009, 19.8]})
        study = study_for(Copper(self.after, "BAT"), spec)
        self.assertIn(["V", "T2"], study.summary()["equivalence"])
        self.assertEqual(assess(study, self.after)["metrics"]["distinguished"], 27)

    def test_reject_unrelated_changes_or_deleted_traces(self):
        for key in ("pads", "traces", "pins", "vias", "outline"):
            other = deepcopy(self.after)
            other[key].pop(0)
            with self.subTest(removed=key), self.assertRaises(ProbeError):
                verify_revision(self.before, other, "BAT", self.spec, Rules())

    def test_reject_wrong_mask_and_test_flag(self):
        for key, value in (("kind", 0), ("mask", {"topSolderMask": 0.05, "topPasteMask": 0})):
            other = deepcopy(self.after)
            p = next(p for p in other["pads"] if p["label"] == "@PS1")
            p[key] = value
            with self.assertRaises(ProbeError):
                verify_revision(self.before, other, "BAT", self.spec, Rules())


class FlashTests(unittest.TestCase):
    def test_zero_size_paste_flash_is_still_a_flash(self):
        def layer(d):
            return f"%FSLAX45Y45*%\n%MOMM*%\n%ADD15C,{d}*%\nG54D15*\nG01X100000Y220000D03*\nM02*"

        for paste in (None, "blank", 0, 0.1):
            buffer = BytesIO()
            with ZipFile(buffer, "w") as z:
                z.writestr("top.GTL", layer(0.8))
                z.writestr("mask.GTS", layer(0.9))
                if paste == "blank":
                    z.writestr("paste.GTP", "%FSLAX45Y45*%\n%MOMM*%\nG75*\nM02*")
                elif paste is not None:
                    z.writestr("paste.GTP", layer(paste))
            args = (buffer.getvalue(), [{"xy": [1, 2.2], "layer": 1, "pin": "PS1"}], 0.8)
            if paste == "blank":
                self.assertEqual(verify_flashes(*args)[0]["paste_flashes"], 0)
            elif paste is None:
                with self.assertRaisesRegex(ProbeError, "找不到唯一的 GTP"):
                    verify_flashes(*args)
            else:
                with self.assertRaisesRegex(ProbeError, "锡膏闪绘"):
                    verify_flashes(*args)
