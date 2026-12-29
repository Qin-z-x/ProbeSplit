"""Counterexamples and correspondence for the eight-check challenge."""

import random
import unittest
from itertools import combinations
from math import comb

from probesplit import ProbeError
from probesplit.board import read_json
from tools.eight_score import FIXED, PROOF, RUNS, coverage, exact_bound, greedy_order, score
from tools.gap_score import PROOF as GAP_PROOF


class IsolationAlgorithms(unittest.TestCase):
    def test_greedy_supplies_a_lower_bound_and_can_lose(self):
        masks = [15, 19, 44]
        self.assertEqual(greedy_order(masks, 2), [0, 1])
        with self.assertRaisesRegex(ProbeError, "超过"):
            exact_bound(masks, 2, [0, 1])
        self.assertEqual(exact_bound(masks, 2, [1, 2])[0], 6)

    def test_missing_or_invalid_witness(self):
        for k, s in ((2, [0, 0]), (1, [0, 1]), (2, [7]), (2, [True]), (9, [0]), (-1, [])):
            with self.subTest(k=k, s=s), self.assertRaises(ProbeError):
                exact_bound([8, 9], k, s)
        with self.assertRaises(ProbeError):
            exact_bound([-2, 3], 2, [1])

    def test_independent_brute_force_with_ties_and_zero_columns(self):
        rng = random.Random(1117)
        cases = [[15, 15, 0, 0], [1 << 99, 1 << 98, 0], [0, 0, 0, 0, 0]]
        cases.extend(
            [[rng.getrandbits(17) for _ in range(n)] for n in range(2, 11) for _ in range(3)]
        )
        for masks in cases:
            for k in range(min(8, len(masks)) + 1):

                def observed(choice, masks=masks):
                    return len(
                        {
                            bit
                            for i in choice
                            for bit in range(masks[i].bit_length())
                            if masks[i] >> bit & 1
                        }
                    )

                best = max(combinations(range(len(masks)), k), key=observed)
                self.assertEqual(exact_bound(masks, k, list(best))[0], observed(best))
                if best and observed(best) > observed(best[:-1]):
                    with self.assertRaises(ProbeError):
                        exact_bound(masks, k, list(best[:-1]))

    def test_zero_signatures_are_not_a_diagnosis(self):
        records = [{0, 1}, None, {1}, {2}, {0}]
        self.assertEqual(coverage(records, 3), [17, 5, 8])
        result = score(records, [0, 2])
        self.assertEqual(
            result,
            {
                "signature": [1, None, 0, 2, 1],
                "patterns": 2,
                "unique": 1,
                "stable": 4,
                "detected": 3,
                "simple": 2,
            },
        )
        self.assertEqual(score(records, [])["signature"], [0, None, 0, 0, 0])
        self.assertEqual(score(records, [2, 0])["signature"], [2, None, 0, 1, 2])

    def test_repeated_selection_does_not_create_a_new_bit(self):
        with self.assertRaises(ProbeError):
            score([{0}], [0, 0])
        with self.assertRaises(ProbeError):
            coverage([{0, 2}], 2)
        self.assertEqual(greedy_order([1, 1, 1], 2), [0])


class IsolationEvidence(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.doc = read_json(PROOF)
        cls.labels = cls.doc["net_pairs"]
        cls.presets = cls.doc["preset_indices"]
        cls.runs = cls.doc["runs"]
        cls.sequence = cls.doc["event_pair_indices"]

    def test_public_origin_is_not_physical_measurement(self):
        self.assertFalse(self.doc["physical_test"])
        self.assertEqual(self.doc["training"], "base")
        self.assertEqual(len(self.labels), 105)
        self.assertEqual(15, len({p for pair in self.labels for p in pair}))
        self.assertEqual(sorted(self.sequence), list(range(105)))
        self.assertEqual(self.doc["summary"]["combinations"], comb(105, 8))

    def test_already_released_gap_evidence_is_preserved(self):
        gap = read_json(GAP_PROOF)
        baseline = gap["synthetic_pulse"]
        for i, item in enumerate(baseline):
            self.assertEqual(item["pair"], self.labels[self.sequence[i]])
            changed = self.runs["base"]["changed_indices"][i]
            if item["status"] == "uncertain":
                self.assertIsNone(changed)
                continue
            vertices = set(item["pair"] + item["additional_nets"])
            self.assertEqual(
                changed, [j for j, pair in enumerate(self.labels) if set(pair) <= vertices]
            )
            for k, field in [("all", "triggered_at_200"), ("pads", "triggered_pads_500")]:
                bits = self.runs["base"]["scores"][k]["signature"][i]
                self.assertEqual(bits.bit_count(), item[field])

    def test_budget_curve_has_a_feasible_witness_at_every_point(self):
        chosen = self.presets["fixed"]
        self.assertEqual(tuple("/".join(self.labels[i]) for i in chosen), FIXED)
        self.assertEqual(
            [r["maximum"] for r in self.doc["curve"]], [0, 34, 48, 53, 58, 62, 65, 68, 71]
        )
        matrix = self.runs["base"]["changed_indices"]
        for r in self.doc["curve"]:
            k = r["checks"]
            covered, visited = exact_bound(coverage(matrix, 105), k, chosen[:k])
            self.assertEqual((r["maximum"], r["python_nodes"]), (covered, visited))

    def test_same_plan_on_all_conditions(self):
        self.assertEqual(set(self.runs), set(RUNS))
        for name, (kind, w) in RUNS.items():
            data = self.runs[name]
            self.assertEqual([data["nearest"], data["line_mm"]], [kind, w])
            records = data["changed_indices"]
            self.assertEqual(data["stable"] + len(data["uncertain_ranks"]), 105)
            self.assertEqual(
                data["uncertain_ranks"], [i + 1 for i, t in enumerate(records) if t is None]
            )
            for label, chosen in self.presets.items():
                self.assertEqual(len(chosen), 8)
                self.assertEqual(score(records, chosen), data["scores"][label])

    def test_delta_is_not_the_number_of_newly_seen_faults(self):
        row = self.doc["first_exchange"]
        self.assertEqual(row["gained"], [9, 42, 48, 63, 67, 69, 80, 81, 87])
        self.assertEqual(row["lost"], [1])
        self.assertEqual(row["score"]["detected"], 58)
        self.assertEqual(row["indices"], [self.sequence[8], *self.sequence[1:8]])
        self.assertEqual(self.labels[row["indices"][0]], ["BAT", "GND"])

    def test_exactly_two_merged_nets_can_only_reveal_eight(self):
        for i, r in enumerate(self.runs["ideal"]["changed_indices"]):
            self.assertEqual(r, [self.sequence[i]])
        for data in self.runs["ideal"]["scores"].values():
            self.assertEqual((data["stable"], data["detected"], data["unique"]), (105, 8, 8))

    def test_pattern_counts_are_separate_from_detection(self):
        result = self.runs["base"]["scores"]
        self.assertEqual([result[k]["patterns"] for k in ("all", "pads", "fixed")], [26, 25, 32])
        self.assertEqual([result[k]["detected"] for k in ("all", "pads", "fixed")], [50, 59, 71])
        self.assertEqual(result["fixed"]["unique"], 15)
        self.assertEqual(self.doc["summary"]["controls"]["changes"], 3 * 5 * 8 * (105 - 8))

    def test_followup_separates_the_nine_matching_signatures_without_changing_score(self):
        one = self.doc["first_exchange"]
        bits = one["score"]["signature"]
        ix = self.labels.index(["GND", "RAMP"])
        cases = self.runs["base"]["changed_indices"]
        same = [j for j, b in enumerate(bits) if b == bits[8]]
        self.assertEqual([j + 1 for j in same if ix in cases[j]], [48, 63, 67, 80])
        self.assertEqual([j + 1 for j in same if ix not in cases[j]], [9, 42, 69, 81, 87])
        self.assertEqual(bits.count(0) + 1, 45)  # Include the unchanged board.
        self.assertNotIn(ix, one["indices"])
        self.assertEqual(
            self.doc["summary"]["controls"]["followups"], 4 * sum(self.doc["summary"]["stable"])
        )
