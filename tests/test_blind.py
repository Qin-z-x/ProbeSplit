"""Adversarial and counterexample tests for the 44-board supplemental experiment.

Run with python -m unittest tests.test_blind. No editor or network access.
"""

from __future__ import annotations

import json
import tempfile
import unittest
from collections import Counter
from itertools import combinations
from pathlib import Path
from random import Random

from probesplit import ProbeError
from probesplit.board import load
from tools.blind_cam import (
    DATA,
    DRILL,
    MASK_NAMES,
    PASTE,
    PROBE,
    TOP,
    VIA,
    artwork,
    clocks,
    measure,
    members,
    readings,
)
from tools.blind_crosscheck import independent_cover, permitted, replay
from tools.blind_evidence import EX, geometry, verify_pairs
from tools.blind_policy import MODES, compare
from tools.fab_samples import pack


class Inputs(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.complete = members(DATA / "B36.zip")
        cls.board = load(EX / "splitlab.json")

    def test_missing_drills_do_not_look_like_removed_via(self):
        for missing in ((DRILL,), (VIA,), (DRILL, VIA)):
            with self.subTest(missing=missing), self.assertRaises(ProbeError):
                artwork({k: v for k, v in self.complete.items() if k not in missing})
        self.assertEqual(artwork(members(DATA / "B40.zip")).holes, [])

    def test_contradictory_via_table(self):
        bad = {**self.complete, VIA: self.complete[VIA].replace(b"X54.102", b"X54.202")}
        with self.assertRaises(ProbeError):
            artwork(bad)

    def test_moved_window(self):
        top = MASK_NAMES[0]
        bad = {**self.complete, top: self.complete[top].replace(b"X4852448", b"X4853448")}
        with self.assertRaises(ProbeError):
            artwork(bad)

    def test_single_native_export_crossed_a_second(self):
        times = clocks(members(DATA / "B41.zip"))
        self.assertEqual(times[TOP], "2026-12-30 02:50:05")
        self.assertEqual(times[MASK_NAMES[0]], "2026-12-30 02:50:06")
        self.assertEqual(len(set(times.values())), 2)

    def test_wrong_pad_diameter(self):
        raw = self.complete[TOP]
        self.assertIn(b"C,0.8", raw)
        with self.assertRaises(ProbeError):
            artwork({**self.complete, TOP: raw.replace(b"C,0.8", b"C,0.9")})

    def test_paste_regression(self):
        with self.assertRaises(ProbeError):
            artwork({**self.complete, PASTE[0]: self.complete[MASK_NAMES[0]]})

    def test_extra_member_rejected_without_extraction(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "case.zip"
            path.write_bytes(pack({**self.complete, "hidden/extra.GTL": b"extra"}))
            with self.assertRaises(ProbeError):
                members(path)
            self.assertEqual(list(Path(tmp).iterdir()), [path])

    def test_probe_row_duplicate(self):
        probes = json.loads(self.complete[PROBE])
        probes["pins"]["rows"].append(probes["pins"]["rows"][-1])
        with self.assertRaises(ProbeError):
            artwork({**self.complete, PROBE: json.dumps(probes).encode()})

    def test_label_does_not_drive_copper(self):
        bad = {**self.complete, PROBE: self.complete[PROBE].replace(b'"LINK"', b'"STAR"')}
        self.assertEqual(measure(bad), measure(self.complete))
        with self.assertRaises(ProbeError):
            geometry(artwork(bad), self.board, "EFG", "OK")

    def test_moved_gap_can_preserve_all_bits(self):
        files = members(DATA / "B39.zip")
        raw = files[TOP]
        # Move both caps 10 µm along the trace, preserving the width of the gap.
        moved = raw.replace(b"X5298440", b"X5299440").replace(b"X5379720", b"X5380720")
        self.assertNotEqual(moved, raw)
        bad = artwork({**files, TOP: moved})
        self.assertEqual(readings(bad), readings(artwork(files)))
        with self.assertRaises(ProbeError):
            geometry(bad, self.board, "EFG", "R")

    def test_drc_is_not_a_measurement(self):
        art = artwork(self.complete)
        with self.assertRaises(ProbeError):
            verify_pairs(
                art, readings(art), {"ratlines": 1, "nets": ["LINK"], "drc": []}, "EFG", "OK"
            )

    def test_reading_flip(self):
        art = artwork(self.complete)
        bits = readings(art)
        bits["A2_1|C2_1"] ^= 1
        with self.assertRaises(ProbeError):
            verify_pairs(art, bits, {"ratlines": 0, "nets": [], "drc": []}, "EFG", "OK")

    def test_right_via_spur_top_only(self):
        ok, right, via, spur = [
            readings(artwork(members(DATA / f"B{n}.zip"))) for n in (36, 39, 40, 44)
        ]

        def side(bits):
            return {p: b for p, b in bits.items() if not any(x in p for x in ("C2_1", "D2_1"))}

        self.assertEqual(side(ok), side(via))
        self.assertEqual(side(right), side(spur))
        self.assertNotEqual(ok, via)
        self.assertNotEqual(right, spur)
        self.assertEqual(spur, {p: (0 if "TPJLC_PS3" in p else b) for p, b in ok.items()})


class Policy(unittest.TestCase):
    def test_too_few_pairs_for_redundancy(self):
        row = compare({"x": {"AC": 0}, "y": {"AC": 1}}, "both")
        self.assertIsNone(row["correct_one"])
        self.assertIsNone(row["detect_one"])
        self.assertEqual(row["fixed"], ["AC"])

    def test_same_forbids_opposite_faces(self):
        example = {"x": {"AC": 0, "AB": 1, "CD": 1}, "y": {"AC": 1, "AB": 1, "CD": 1}}
        row = compare(example, "same")
        self.assertEqual(row["groups"], [["x", "y"]])
        self.assertEqual(row["tree"]["worst"], 0)

    def test_arbitrary_binary_tables(self):
        rng = Random(92835)
        labels = ["".join(pair) for pair in combinations("ABCDE", 2)]
        for _ in range(80):
            pairs = rng.sample(labels, rng.randint(1, 9))
            rows = {str(i): {k: rng.randrange(2) for k in pairs} for i in range(rng.randint(2, 6))}
            for mode in MODES:
                possible = permitted(pairs, mode)
                solution = compare(rows, mode)
                groups = solution["groups"]
                self.assertEqual(
                    independent_cover(rows, possible, groups, Counter()),
                    [solution[k] for k in ("fixed", "detect_one", "correct_one")],
                )
                replay(rows, possible, groups, solution["tree"], Counter())


if __name__ == "__main__":
    unittest.main()
