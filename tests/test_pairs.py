import copy
import tempfile
import unittest
from pathlib import Path

from probesplit import ProbeError
from probesplit.board import read_json
from probesplit.bridge import digest
from tools.native_cases import MASTER
from tools.native_pairs import SETTINGS, fracture, prepare_pair, routes
from tools.omission_cam import ROOT, observe, read_sample
from tools.pair_score import DATA, variants, verify_gap


class PairedTests(unittest.TestCase):
    def test_rebuilt_pair_inputs(self):
        info = read_json(DATA / "origin.json")
        before = digest(MASTER)
        with tempfile.TemporaryDirectory() as tmp:
            for ident in SETTINGS:
                m, settings, lines, vias = prepare_pair(ident, Path(tmp) / ident / "SplitLab")
                source = info[ident]
                self.assertEqual(digest(m), source["input_sha256"])
                self.assertEqual(settings["condition"], source["condition"])
                self.assertEqual(lines, source["observed"]["lines"])
                self.assertEqual(vias, source["observed"]["vias"])
        self.assertEqual(before, digest(MASTER))
        with self.assertRaises(ProbeError):
            fracture(routes(True), 1910)

    def test_same_readings_before_but_only_two_after(self):
        old = read_json(ROOT / "evidence/pair-readings.json")["bits"]
        for baseline in ["P01", "P02", "P03", "P04"]:
            revision = f"P{int(baseline[1:]) + 4:02d}"
            self.assertEqual(len(old[baseline]), 36)
            self.assertEqual(len(old[revision]), 45)
            self.assertLessEqual(old[baseline].items(), old[revision].items())
        self.assertEqual(old["P02"], old["P03"])
        self.assertEqual(old["P03"], old["P04"])
        self.assertNotEqual(old["P06"], old["P07"])
        self.assertEqual(old["P07"], old["P08"])
        for ident in ("P06", "P07", "P08"):
            self.assertEqual(observe(read_sample(DATA / ident)), old[ident])

    def test_distinguish_geometry_even_when_identical_electrically(self):
        boards, _ = variants()
        art = read_sample(DATA / "P04")
        verify_gap(art, boards[False], "T06")
        with self.assertRaisesRegex(ProbeError, "走线"):
            verify_gap(art, boards[False], "T03")
        # Do not silently count a displaced test point as the same revision.
        fake = copy.deepcopy(boards[True])
        next(p for p in fake["pads"] if p["label"] == "@PS1")["xy"][0] += 0.1
        with self.assertRaisesRegex(ProbeError, "飞针"):
            verify_gap(read_sample(DATA / "P06"), fake, "T03")
