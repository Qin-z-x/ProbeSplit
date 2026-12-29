"""Independent controls for geometry, reading order, out-of-model files and blind spots."""

import math
import unittest
from itertools import combinations

from shapely import STRtree, box

from probesplit.board import ProbeError, read_json
from tools.zipopen_geometry import check_losses, labels_for
from tools.zipopen_policy import allowed, baseline_cost, check_tree
from tools.zipopen_score import PROOF
from tools.zipopen_windows import canonical, intervals, merge


class GeometryControls(unittest.TestCase):
    def test_merging_does_not_swallow_a_single_grid_gap_or_distinct_lane(self):
        def stroke(x, y, side=1):
            return canonical(side, (x, x), (y, y), 0.3)

        merged = merge(
            [stroke(3, 6), stroke(5, 0), stroke(2, 4), stroke(6.00001, 7), stroke(2, 4, 2)]
        )
        self.assertEqual(merged, {stroke(0, 6): 3, stroke(6.00001, 7): 1, stroke(2, 4, 2): 1})
        self.assertEqual(
            len(merge([stroke(0, 1), canonical(1, (0, 0.00001), (1, 1.00001), 0.3)])), 2
        )

    def test_local_projection_can_split_a_single_trace(self):
        def solve(x, y):
            neighbour = box(x, -1, y, 1)
            return intervals(
                canonical(1, (0, 0), (10, 0), 0.3), {1: ([(None, neighbour)], STRtree([neighbour]))}
            )

        kind, runs = solve(4, 6)
        self.assertEqual((kind, len(runs)), ("", 2))
        for pair, want in zip(runs, [(0.065, 3.935), (6.065, 9.935)], strict=True):
            self.assertLess(math.dist(pair, want), 1e-12)
        self.assertEqual(solve(0.05, 9.95), ("near", []))

    def test_a_diagonal_cut_must_not_leave_a_rounding_sliver(self):
        from shapely import LineString

        a, b = (2.54, 2.54), (7.62, 7.62)
        face = LineString((a, b)).buffer(0.1524 - 0.005, quad_segs=256)
        axis = LineString((a, b))

        def point(delta):
            return axis.interpolate(axis.length / 2 + delta).coords[0]

        target = {
            "type": "track",
            "at": point(0),
            "a": a,
            "b": b,
            "left": point(-0.06),
            "right": point(0.06),
            "w": 0.3048,
            "face": 1,
            "run": [a, b],
        }
        args = ({1: face}, [(1, a), (1, b)], [])
        self.assertEqual(labels_for(*args, target, -0.005), "01")
        with self.assertRaises(ProbeError):
            labels_for(*args, {**target, "w": 0.34}, -0.005)

    def test_centreline_requires_a_correct_midpoint(self):
        model = {
            "candidates": [
                {"key": "T01", "type": "track", "face": 1, "at": [3, 0], "run": [[0, 0], [10, 0]]}
            ]
        }
        material = {(1, v): box(-1, -1, 4, 1).union(box(5, -1, 11, 1)) for v in (0, 0.005, -0.005)}
        segment = {"a": [4, 0], "b": [5, 0], "middle": [4.5, 0], "length": 1}
        item = {
            "key": "T01",
            "at": "present",
            **{k: [segment] for k in ("lost", "sure", "possible")},
        }
        audit = {"missing": [item]}
        self.assertEqual(check_losses(model, material, audit)[0]["mark_state"], "present")
        segment["middle"] = [3, 0]
        with self.assertRaises(ProbeError):
            check_losses(model, material, audit)


class PolicyControls(unittest.TestCase):
    def test_through_pin_can_be_paired_on_either_surface(self):
        layers = [12, 1, 2, 12]
        self.assertEqual(allowed(layers, "both"), list(range(6)))
        self.assertEqual(allowed(layers, "top"), [0, 2, 4])
        self.assertEqual(allowed(layers, "bottom"), [1, 2, 5])
        self.assertEqual(allowed(layers, "same"), [0, 1, 2, 4, 5])

    def test_fixed_order_stops_at_first_proof_and_skips_only_constants(self):
        v = {"a": "111", "b": "110", "c": "100", "d": "110"}
        self.assertEqual(baseline_cost(v, v, range(3), "d", ["b", "d"]), (3, 2))
        self.assertEqual(baseline_cost(v, v, range(3), "c", ["c"]), (2, 1))
        self.assertEqual(baseline_cost(v, v, [], "c", list(v)), (0, 0))

    def test_equal_signatures_are_not_a_unique_result(self):
        item = {
            "model": {"matrix": {"tests": list(combinations("ABC", 2))}},
            "paths": {"top": [{"remaining": ["a", "b"], "steps": [], "status": "blocked"}]},
        }
        sig = {"a": "111", "b": "001"}
        self.assertEqual(check_tree(item, sig, [2, 2, 1], "top")["totals"], [0, 0, 0])
        item["paths"]["top"][0]["status"] = "unique"
        with self.assertRaises(ProbeError):
            check_tree(item, sig, [2, 2, 1], "top")


class PublicFindings(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.data = read_json(PROOF)

    def test_electrical_success_can_miss_the_gap(self):
        trial = self.data["paired"]["148-K02"]["nets"]["LINK"]
        self.assertEqual(trial["matches"], ["T02"])
        self.assertEqual([v for _, v in trial["readings"]], ["open", "closed", "open"])
        (row,) = trial["copper_loss"]
        self.assertEqual(row["mark_state"], "present")
        self.assertAlmostEqual(math.dist(row["marked_mm"], row["first_gap_middle_mm"]), 0.2794)
        self.assertEqual(
            row["centreline_missing_mm"], {"lost": 0.508, "sure": 0.498, "possible": 0.518}
        )

    def test_current_can_bypass_a_removed_arm(self):
        trials = self.data["paired"]
        loop = trials["148-K05"]["nets"]["LOOP"]
        self.assertEqual(loop["signature"], "1")
        self.assertEqual(loop["readings"], [])
        self.assertEqual(len(loop["matches"]), 7)
        self.assertIn("OK", loop["matches"])
        self.assertEqual(loop["copper_loss"][0]["key"], "T03")
        self.assertEqual(trials["148-K04"], {"stop_shorted_pairs": 3})

    def test_adaptive_can_take_longer_on_individual_faults(self):
        pulse = self.data["cases"]["Pulse"]
        gnd = pulse["nets"]["GND"]["access"]["both"]
        self.assertEqual(gnd["higher_cost"]["T13"], [1, 1, 5])
        self.assertEqual(gnd["totals"], [509, 272, 164])
        self.assertEqual(gnd["adaptive_vs_skip"], [26, 7, 6])
        self.assertEqual(
            pulse["windows"], {"raw": 201, "merged": 191, "runs": 86, "short": 54, "near": 54}
        )
        self.assertEqual(self.data["one_version_per_case"]["hypotheses"], 299)
