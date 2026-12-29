"""Independent spacing controls, including missing faces and false witnesses."""

import math
import unittest

from shapely import Point, box

from probesplit import ProbeError
from probesplit.board import read_json
from probesplit.cam_input import Artwork, Contact, Mark
from tools.gap_score import PROOF, check_distance, check_shapes, layers_by_net, pads_by_net, polygon


def flash(x, y, kind="C", w=2, h=2):
    return Mark((x, y), (x, y), w, h, kind)


class GapOracle(unittest.TestCase):
    def setUp(self):
        self.regions = {
            ("A", 1): box(0, 0, 1, 1),
            ("B", 1): box(3, 0, 4, 1),
            ("A", 2): box(0, 0, 1, 1),
            ("B", 2): box(4, 0, 5, 1),
        }
        self.item = {
            "layer": 1,
            "from_mm": [1, 0.5],
            "to_mm": [3, 0.5],
            "distance_mm": 2,
            "rounded_um": 2000,
        }

    def check(self, item):
        return check_distance(item, "A", "B", self.regions)

    def test_uses_shorter_of_two_layers(self):
        self.assertEqual(self.check(self.item), 2)
        with self.assertRaises(ProbeError):
            self.check(
                {**self.item, "layer": 2, "to_mm": [4, 0.5], "distance_mm": 3, "rounded_um": 3000}
            )

    def test_missing_layer_is_not_zero(self):
        del self.regions["A", 1], self.regions["B", 2]
        self.assertIsNone(self.check(None))
        with self.assertRaises(ProbeError):
            self.check({**self.item, "distance_mm": 0, "rounded_um": 0})

    def test_right_distance_at_wrong_positions_is_refused(self):
        for change in (
            {"layer": 2},
            {"from_mm": [0.5, 0.5], "to_mm": [2.5, 0.5]},
            {"from_mm": [1, 2], "to_mm": [3, 2]},
            {"from_mm": [3, 0.5], "to_mm": [1, 0.5]},
            {"rounded_um": 2001},
            {"distance_mm": math.nan},
            {"distance_mm": 1.999},
        ):
            with self.subTest(change=change), self.assertRaises(ProbeError):
                self.check(self.item | change)
        with self.assertRaises(ProbeError):
            self.check(None)

    def test_obround_axes_and_circular_sweeps(self):
        for k, expected in [
            (flash(0, 0, "O", 4, 2), (-2, -1, 2, 1)),
            (flash(0, 0, "O", 2, 4), (-1, -2, 1, 2)),
            (Mark((-1, 0), (2, 0), 2, 2, "line"), (-2, -1, 3, 1)),
            (flash(0, 0, "R", 4, 2), (-2, -1, 2, 1)),
        ]:
            self.assertEqual(polygon(k).bounds, expected)
        with self.assertRaises(ProbeError):
            polygon(flash(0, 0, "macro"))

    def test_drilled_void_remains_open_on_both_faces(self):
        art = Artwork(
            {1: [flash(0, 0)], 2: [flash(0, 0)]},
            [flash(0, 0, "hole", 0.5, 0.5)],
            {Contact("P", "G", (0, 0), 1, True)},
            {},
        )
        for sources in (layers_by_net(art, {"P": "G"}, {"P": (1, (0.7, 0))}), pads_by_net(art)):
            self.assertEqual(set(sources), {("G", 1), ("G", 2)})
            for geom in sources.values():
                self.assertFalse(geom.contains(Point(0, 0)))
                self.assertTrue(geom.contains(Point(0.4, 0)))
                self.assertEqual(len(geom.interiors), 1)

    def test_refuse_floating_and_conflicting_assignment(self):
        art = Artwork({1: [flash(0, 0)], 2: [flash(0, 0)]}, [], set(), {})
        with self.assertRaisesRegex(ProbeError, "孤立"):
            layers_by_net(art, {"A": "G"}, {"A": (1, (0, 0))})
        with self.assertRaisesRegex(ProbeError, "两个网"):
            layers_by_net(art, {"A": "G", "B": "V"}, {"A": (1, (0, 0)), "B": (1, (0.4, 0))})
        with self.assertRaises(ProbeError):
            layers_by_net(art, {"A": "G"}, {"A": (1, (1, 0))})

    def test_pad_comparison_excludes_tracks_and_refuses_duplicates(self):
        line = Mark((0, 0), (9, 0), 0.3, 0.3, "line")
        art = Artwork({1: [flash(0, 0), line]}, [], {Contact("P", "G", (0, 0), 1, False)}, {})
        self.assertEqual(pads_by_net(art)["G", 1].bounds, (-1, -1, 1, 1))
        art.layers[1].append(flash(0.001, 0))
        with self.assertRaisesRegex(ProbeError, "对齐"):
            pads_by_net(art)

    def test_primitive_false_positive_and_false_negative(self):
        s = {"a": [0, 0], "b": [0, 0], "shape": "C", "w": 2, "h": 2}
        t = s | {"a": [4, 0], "b": [4, 0]}
        reply = {"distance": 2, "p": [1, 0], "q": [3, 0]}
        self.assertEqual(check_shapes([[s, t]], [False], [reply]), 1)
        for overlaps, result in [
            (True, reply),
            (False, None),
            (False, reply | {"p": [0, 0], "q": [2, 0]}),
        ]:
            with self.assertRaises(ProbeError):
                check_shapes([[s, t]], [overlaps], [result])


class GapEvidence(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.data = read_json(PROOF)
        cls.rows = {row["capture"]: row for row in cls.data["compared"]}
        cls.trials = cls.data["synthetic_pulse"]

    def test_native_repeats_not_called_independent_boards(self):
        self.assertFalse(self.data["physical_test"])
        self.assertEqual(len(self.rows), 8)
        self.assertEqual(len(self.data["skipped"]), 10)
        self.assertEqual(sum(r["pairs"] for r in self.rows.values()), 474)
        for label in ("K01", "K05", "K07"):
            a, b = (self.rows[v + "-" + label] for v in ("140", "148"))
            self.assertEqual(a | {"capture": b["capture"]}, b)

    def test_reference_change_was_last_in_distance_order(self):
        pairs = self.data["original_K03_in_K01_order"]
        self.assertEqual([p["short"] for p in pairs], [False, False, True])
        self.assertEqual(pairs[-1]["nets"], ["LINK", "STAR"])

    def test_ranking_is_not_an_insulation_guarantee(self):
        p = self.rows["Pulse"]
        self.assertEqual([p["nets"], p["pairs"], p["first_five_shared"]], [15, 105, 0])
        self.assertEqual(p["all"]["windows"], [8, 10, 17, 29])
        self.assertEqual(p["pads"]["windows"], [0, 0, 8, 23])
        self.assertEqual(p["top_five"]["all"][0], ["GND", "RED", 169])
        self.assertEqual(p["top_five"]["pads"][0], ["CC1", "CC2", 300])

    def test_excluded_and_no_common_layer_are_not_double_counted(self):
        r = self.rows["Practice"]
        self.assertEqual(r["pairs"], 351)
        for kind, missing in [("all", 38), ("pads", 95)]:
            self.assertEqual(r[kind]["without_common_face"], missing)
            self.assertEqual(r[kind]["same_face"] + missing, r["pairs"])

    def test_missed_and_extra_network_examples(self):
        ninth, twentieth = self.trials[8], self.trials[19]
        self.assertEqual(
            [ninth["pair"], ninth["um"], ninth["changed_pairs"]], [["BAT", "GND"], 222, 80]
        )
        self.assertEqual([ninth["triggered_at_200"], ninth["triggered_at_250"]], [0, 1])
        self.assertEqual(twentieth["pair"], ["CC1", "GND"])
        self.assertEqual(twentieth["additional_nets"], ["VBUS"])
        self.assertEqual([twentieth["changed_pairs"], twentieth["triggered_at_200"]], [150, 2])

    def test_no_success_rate_on_uncertain_injections(self):
        self.assertEqual(len(self.trials), 105)
        self.assertEqual(len({tuple(r["pair"]) for r in self.trials}), 105)
        self.assertEqual([r["rank"] for r in self.trials], list(range(1, 106)))
        self.assertEqual(
            [r["rank"] for r in self.trials if r["status"] == "uncertain"], [75, 88, 101]
        )
        for row in self.trials:
            if row["status"] == "uncertain":
                self.assertNotIn("changed_pairs", row)
                self.assertNotEqual(row["inner"], row["outer"])
            else:
                self.assertLessEqual(row["triggered_at_200"], row["triggered_at_250"])
                self.assertEqual(bool(row["additional_nets"]), row["status"] == "additional")

    def test_paired_filter_counts_use_the_same_eight_slots_and_stable_trials(self):
        data = self.data["equal_budget"]
        self.assertTrue(data["post_hoc"])
        self.assertEqual(data["candidates_each"], 8)
        self.assertEqual(
            data["pairing"], {"both": 40, "all_only": 10, "pads_only": 19, "neither": 33}
        )
        self.assertEqual(data["with_visible_change"], {"all": 50, "pads": 59})
        self.assertEqual(data["distinct_nonzero_patterns"], {"all": 26, "pads": 25})
        self.assertEqual(sum(data["pairing"].values()), data["stable"])
        for record in self.trials:
            if "minimum_um" in record:
                for k, t, field in (
                    ("all", 200, "triggered_at_200"),
                    ("pads", 500, "triggered_pads_500"),
                ):
                    self.assertEqual(record["minimum_um"][k] <= t, record[field] > 0)
