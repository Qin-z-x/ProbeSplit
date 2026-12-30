"""Counterexamples for persistent contact loss, recomputation and indistinguishable pairs."""

import shutil
import subprocess
import unittest
from collections import Counter
from copy import deepcopy

from probesplit import ProbeError
from probesplit.board import read_json
from tools.touch_score import (
    BOARDS,
    PROOF,
    ROOT,
    Trial,
    by_readings,
    depth_after,
    losses,
    members,
    minimum,
    possibilities,
    value,
)


def double():
    return [
        {
            "name": name,
            "faces": [
                {
                    "face": side,
                    "low": 300000,
                    "high": 300000,
                    "point": [4.0 * i, 0.0],
                    "pad": {"a": [4.0 * i, 0.0], "w": 1.0, "h": 1.0},
                }
                for side in (1, 2)
            ],
        }
        for i, name in enumerate(("A", "B"))
    ]


class ContactReviewTests(unittest.TestCase):
    def setUp(self):
        self.mx = {"tests": [["A", "B"]], "signature": {"OK": "1", "T": "0"}}
        self.pads = double()
        self.physical = possibilities(self.pads, "both", 200)

    def test_terminal_and_face_differ_only_after_flipping(self):
        self.assertEqual(set(losses(self.pads)), {(k, s) for k in "AB" for s in (1, 2, None)})
        for p in self.physical:
            self.assertTrue(value("OK", p, self.mx))
            self.assertFalse(value("T", p, self.mx))
            self.assertFalse(value(("A", None), p, self.mx))
            self.assertEqual(value(("A", 1), p, self.mx), p[1] != 1)
            self.assertEqual(value(("B", 2), p, self.mx), p[2] != 2)

    def test_only_list_real_faces(self):
        self.pads[0]["faces"].pop()
        self.assertEqual(losses(self.pads), (("A", None), ("B", None), ("B", 1), ("B", 2)))
        self.assertEqual(list(possibilities(self.pads, "bottom", 200)), [])

    def test_restricted_board_sides_and_nm_floor(self):
        self.assertEqual(set(possibilities(self.pads, "same", 200)), {(0, 1, 1), (0, 2, 2)})
        self.assertEqual(set(possibilities(self.pads, "top", 200)), {(0, 1, 1)})
        self.pads[1]["faces"][1]["low"] = 155000
        self.assertEqual(len(possibilities(self.pads, "both", 200)), 4)
        self.pads[1]["faces"][1]["low"] -= 1
        self.assertEqual(set(possibilities(self.pads, "both", 200)), {(0, 1, 1), (0, 2, 1)})

    def test_indistinguishable_whole_contact_and_track(self):
        actual = {
            k: {p: value(k, p, self.mx) for p in self.physical}
            for k in ("T", ("A", None), ("A", 1), ("B", None), ("B", 1))
        }
        groups = by_readings(actual, self.physical)
        self.assertIn(frozenset(["T", ("A", None), ("B", None)]), groups)
        self.assertEqual(len(groups), 3)
        self.assertEqual(minimum(tuple(v.values()) for v in actual.values()), 2)
        self.assertEqual(depth_after(actual, (0, 1, 2), self.physical), 2)

    def test_height_search_does_not_assume_balanced_splits(self):
        self.assertEqual(minimum(["11", "11"]), 0)
        self.assertEqual(minimum(["00", "01", "10", "11"]), 2)
        self.assertEqual(minimum(["1000", "0100", "0010", "0001"]), 3)
        self.assertEqual(minimum(["1000", "0100", "0010", "0001", "0000"]), 4)
        with self.assertRaises(ProbeError):
            minimum(["0", "11"])
        with self.assertRaises(ProbeError):
            minimum([str(j) for j in range(6)])

    def test_reject_missing_or_duplicate_loss_indices(self):
        for ids in ([0, 0], [1], [-1], [True]):
            with self.assertRaises(ProbeError):
                members({"board": False, "loss": ids}, ["T"], [("A", None)])

    def test_reject_an_unsupported_diagnosis_on_a_single_face(self):
        # Both sites are one-sided, so the alternate explanations are inseparable.
        pose = (0, 1, 1)
        actual = {"T": {pose: False}, ("A", None): {pose: False}, ("B", None): {pose: False}}
        view = {
            "pending": False,
            "limit": False,
            "skipped": 0,
            "board": ["T"],
            "contacts": [{"terminal": k, "face": None} for k in "AB"],
            "pairs": 1,
            "poses": 1,
            "groups": [{"board": True, "loss": [0, 1]}],
            "depth": 0,
            "next": None,
        }

        def audit(a):
            return Trial(self.mx, {pose: 300000}, Counter()).walk(
                {"board": ["T"], "review": a}, actual, observed=(pose,), has_open=True
            )

        self.assertEqual(audit(view), set(actual))
        for field, bad in [
            ("board", []),
            ("contacts", view["contacts"][:1]),
            ("depth", 1),
            ("groups", [{"board": True, "loss": [0]}]),
            ("poses", 2),
        ]:
            with self.subTest(field=field), self.assertRaises(ProbeError):
                audit({**deepcopy(view), field: bad})

    def test_census_counts_paths_not_probabilities(self):
        doc = read_json(PROOF)
        self.assertEqual(
            doc["inputs"], {"exports": 18, "rejected": 10, "deduplicated": list(BOARDS)}
        )
        self.assertEqual(set(doc["cases"]), set(BOARDS))
        summary = doc["summary"]
        self.assertEqual(summary["trees"], 50 * 4 * 5)
        self.assertEqual(summary["copper_scenarios"], 299 * 20)
        self.assertEqual(summary["contact_scenarios"], 178 * 20)
        self.assertEqual(summary["states"], summary["note_replays"])
        self.assertEqual(summary["states"], summary["leaves"] * 2 - 1_000)
        self.assertEqual(
            summary["contact_tied_scenarios"]
            + summary["contact_only_scenarios"]
            + summary["silent_contact_scenarios"],
            summary["contact_scenarios"],
        )
        self.assertEqual(summary["unique_open_leaves"], 1002)
        self.assertEqual(summary["unique_with_contact"], 901)
        self.assertEqual(summary["unique_persistent_tie"], 886)
        self.assertEqual(summary["unique_separable"], 15)
        for key in BOARDS:
            for entries in doc["cases"][key].values():
                self.assertEqual(set(entries), {"both", "same", "top", "bottom"})
                for table in entries.values():
                    self.assertEqual([row[0] for row in table], [100, 200, 300, 400, 600])
                    for _, _, unique, overlap, tied, _ in table:
                        self.assertTrue(unique >= overlap >= tied >= 0)

    @unittest.skipUnless(shutil.which("node"), "needs Node.js")
    def test_real_logic_includes_two_step_synthetic_recheck(self):
        result = subprocess.run(
            ["node", "tools/check_touch_edges.cjs"],
            cwd=ROOT,
            check=True,
            capture_output=True,
            timeout=45,
        )
        self.assertIn("two-step followup", result.stdout.decode())
