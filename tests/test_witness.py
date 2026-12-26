import unittest
from itertools import combinations, product

from probesplit.copper import Copper
from probesplit.decision import Reading, Study
from probesplit.session import report_text
from probesplit.witness import plan
from tests.shapes import loop, star


def vectors(n, groups):
    """All distinct pair signatures under arbitrary partitions, including >2 islands."""
    pairs = list(combinations(range(n), 2))
    return {
        sum(1 << i for i, (a, b) in enumerate(pairs) if assignment[a] == assignment[b])
        for assignment in product(range(groups), repeat=n)
    }


class WitnessTests(unittest.TestCase):
    def test_all_unrestricted_partitions_and_minimum_extension(self):
        # Independent exhaustive search over all 52 partitions of five pads.
        # A disconnection may come from any number of simultaneous breaks.
        n = 5
        pairs = list(combinations(range(n), 2))
        full = (1 << len(pairs)) - 1
        alternatives = vectors(n, n)
        self.assertEqual(len(alternatives), 52)
        for target in vectors(n, 2):
            predictions = {p: bool(target & (1 << i)) for i, p in enumerate(pairs)}
            rows = [
                {"pair": p, "value": "closed" if value else "open"}
                for p, value in predictions.items()
            ]
            cost = {}
            for mask in range(full, -1, -1):
                unknown = 0
                for alt in alternatives:
                    if not ((target ^ alt) & mask):
                        unknown |= target ^ alt
                missing = [1 << i for i in range(len(pairs)) if not mask & (1 << i)]
                cost[mask] = 1 + min(cost[mask | k] for k in missing) if unknown else 0
                history = [row for i, row in enumerate(rows) if mask & (1 << i)]
                w = plan(range(n), predictions, history, predictions)
                self.assertEqual(w["known"], len(pairs) - unknown.bit_count())
                self.assertEqual(w["needed"], cost[mask])
                self.assertEqual(w["unavailable"], 0)
                done = mask
                for row in w["checks"]:
                    self.assertIn(row, rows)
                    done |= 1 << pairs.index(row["pair"])
                self.assertEqual(done.bit_count() - mask.bit_count(), cost[mask])
                self.assertEqual(cost[done], 0)

    def test_unique_single_hypothesis_is_not_enough(self):
        s = Study(Copper(star(), "N").build())
        rows = [Reading(("B", "A"), "open"), Reading(("A", "C"), "open")]
        r = s.analyze(rows)
        self.assertEqual(r["state"], "unique")
        self.assertIsNone(r["next"])
        self.assertEqual(
            r["witness"],
            {
                "total": 3,
                "known": 2,
                "direct": 2,
                "needed": 1,
                "unavailable": 0,
                "checks": [{"pair": ("B", "C"), "value": "closed"}],
            },
        )
        self.assertIn("建议补测", report_text(s, r))
        conflict = s.analyze([*rows, Reading(("B", "C"), "open")])
        self.assertEqual(conflict["state"], "conflict")
        self.assertIsNone(conflict["witness"])
        done = s.analyze([*rows, Reading(("B", "C"), "closed")])
        self.assertEqual(done["witness"]["known"], 3)
        self.assertIn("通断表已核齐", report_text(s, done))
        self.assertIsNone(s.analyze(rows, allow_one_error=True)["witness"])

    def test_access_and_transitive_deductions(self):
        s = Study(Copper(star(), "N").build())
        pair = ("A", "B")
        rows = [Reading(pair, "open"), Reading(pair, "open"), Reading(("A", "C"), "open")]
        for r in (s.analyze(rows, blocked=["B"]), s.analyze([*rows, Reading(("C", "B"), "skip")])):
            w = r["witness"]
            self.assertEqual(
                (w["direct"], w["known"], w["unavailable"], w["checks"]), (2, 2, 1, [])
            )
        r = s.analyze([*rows[:2], Reading(("C", "A"), "closed")], blocked=["A", "B", "C"])
        self.assertEqual((r["witness"]["known"], r["witness"]["needed"]), (3, 0))
        self.assertIsNone(s.analyze([], blocked=["A", "B"])["witness"])
        self.assertIsNone(s.analyze()["witness"])

    def test_even_a_redundant_path_needs_one_actual_reading(self):
        s = Study(Copper(loop(), "N").build())
        self.assertEqual(s.analyze()["witness"]["needed"], 1)
        done = s.analyze([Reading(("A", "B"), "closed")])
        self.assertEqual(done["witness"]["needed"], 0)
        self.assertEqual(done["state"], "indistinguishable")
        self.assertEqual(len(done["remaining"]), 3)
