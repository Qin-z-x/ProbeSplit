"""Check tolerating one flipped result without assuming where it happened."""

import json
import unittest
from functools import cache
from itertools import product
from pathlib import Path
from tempfile import TemporaryDirectory

from probesplit import ProbeError
from probesplit.board import load
from probesplit.copper import Copper
from probesplit.decision import Reading, Study
from probesplit.session import read_evidence, recheck_policy, save_evidence
from tests.shapes import loop, star

EX = Path(__file__).resolve().parents[1] / "examples"


def brute_depth(study, readings, forbidden):
    """Full individual-state search, no equivalent-class compression or bit operations."""
    tests = [p for p in study.columns if not set(p).intersection(forbidden)]
    signatures = [tuple(study.simulate(k, p) for p in tests) for k in study.keys]
    initial = tuple(
        min(2, sum(study.simulate(k, r.pair) != r.value for r in readings)) for k in study.keys
    )

    @cache
    def visit(costs):
        choices = []
        for j in range(len(tests)):
            if len({sig[j] for i, sig in enumerate(signatures) if costs[i] < 2}) <= 1:
                continue
            branches = []
            for word in ("open", "closed"):
                updated = tuple(
                    min(2, c + int(sig[j] != word))
                    for c, sig in zip(costs, signatures, strict=True)
                )
                branches.append(visit(updated))
            choices.append(1 + max(branches))
        return min(choices, default=0)

    return visit(initial)


class MisreadTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.board = star()
        cls.s = Study(Copper(cls.board, "N").build())

    def test_restore_the_truth_without_discarding_a_record(self):
        rows = [Reading(("B", "A"), "open"), Reading(("A", "C"), "closed")]
        ordinary = self.s.analyze(rows)
        self.assertEqual(len(ordinary["remaining"]), 1)
        self.assertNotIn("OK", ordinary["remaining"])
        self.assertEqual(ordinary["additional"], 2)
        revised = self.s.analyze(rows, allow_one_error=True)
        self.assertEqual(revised["exact"], ordinary["remaining"])
        self.assertEqual(revised["exceptions"][0], {"row": 1, "hypotheses": ["OK"]})
        self.assertEqual(revised["next"]["pair"], ("B", "C"))
        self.assertEqual(revised["next"]["worst"], 3)
        while revised["next"]:
            rows.append(Reading(revised["next"]["pair"], "closed"))
            revised = self.s.analyze(rows, allow_one_error=True)
        self.assertEqual(len(rows), 4)
        self.assertEqual(revised["remaining"], ["OK"])
        self.assertEqual(revised["exact"], [])
        self.assertEqual(revised["history"][0]["value"], "open")
        self.assertEqual(self.s.analyze(rows)["state"], "conflict")
        self.assertEqual(self.s.analyze(rows)["conflict"], [1, 4])

    def test_measurement_order_and_ignored_simulation_metadata(self):
        normal = [Reading(("A", "B"), "open"), Reading(("A", "C"), "closed")]
        tagged = [Reading(r.pair, r.value, "simulation", not i) for i, r in enumerate(normal)]
        for enabled in (True, False):
            self.assertEqual(
                self.s.analyze(normal, allow_one_error=enabled),
                self.s.analyze(tagged, allow_one_error=enabled),
            )
        rows = [Reading(("B", "C"), "skip"), *normal]
        restricted = self.s.analyze(rows, allow_one_error=True)
        self.assertNotEqual(restricted["next"]["pair"], ("B", "C"))
        self.assertEqual(restricted["exceptions"][0]["row"], 2)
        unavailable = self.s.analyze(rows, ["A"], allow_one_error=True)
        self.assertEqual(unavailable["state"], "blocked")
        self.assertEqual(unavailable["remaining"], restricted["remaining"])

    def test_contradiction_requires_more_than_one_wrong_answer(self):
        rows = [Reading(("C", "A"), "skip")] + [
            Reading(("A", "B"), x) for x in ("open", "closed", "open", "closed")
        ]
        r = self.s.analyze(rows, allow_one_error=True)
        self.assertEqual(r["state"], "conflict")
        self.assertEqual(r["conflict"], [2, 3, 4, 5])
        for i in r["conflict"]:
            self.assertTrue(
                self.s.analyze(rows[: i - 1] + rows[i:], allow_one_error=True)["remaining"]
            )

    def test_redundancy_does_not_become_unique(self):
        s = Study(Copper(loop(), "N").build())
        row = Reading(s.summary()["tests"][0], "open")
        one = s.analyze([row], allow_one_error=True)
        self.assertEqual(one["state"], "indistinguishable")
        self.assertEqual(one["remaining"], s.keys)
        self.assertEqual(s.analyze([row, row], allow_one_error=True)["conflict"], [1, 2])

    def test_every_small_history_against_direct_mismatch_count(self):
        events = [Reading(p, v) for p in self.s.columns for v in ("closed", "open", "skip")]
        for rows in product(events, repeat=3):
            r = self.s.analyze(rows, allow_one_error=True)
            valid = []
            for k in self.s.keys:
                if (
                    sum(
                        self.s.simulate(k, row.pair) != row.value
                        for row in rows
                        if row.value != "skip"
                    )
                    <= 1
                ):
                    valid.append(k)
            self.assertEqual(r["remaining"], valid)
            if step := r["next"]:
                for v in ("closed", "open"):
                    follow = self.s.analyze([*rows, Reading(step["pair"], v)], allow_one_error=True)
                    self.assertEqual(follow["remaining"], step[v])

    def test_reported_worst_is_attainable_and_optimal_even_with_merged_classes(self):
        s = Study(Copper(load(EX / "pulse.json"), "BAT").build())
        for net in (s, self.s):
            pairs = list(net.columns)
            for off in ([], [net.labels[0]]):
                for logs in (
                    [],
                    [Reading(pairs[0], "closed")],
                    [Reading(pairs[-1], "open"), Reading(pairs[0], "closed")],
                ):
                    expected = brute_depth(net, logs, off)
                    pick = net.analyze(logs, off, allow_one_error=True)["next"]
                    self.assertEqual(pick["worst"] if pick else 0, expected)

    def test_log_preserves_recheck_and_does_not_let_injection_change_the_result(self):
        row = Reading(("A", "B"), "closed", "simulation", True)
        record = save_evidence(self.board, self.s, [row], [], allow_one_error=True)
        with TemporaryDirectory() as d:
            dest = Path(d) / "example.json"
            dest.write_text(json.dumps(record), encoding="utf-8")
            copied = json.loads(dest.read_text(encoding="utf-8"))
        self.assertTrue(recheck_policy(copied))
        self.assertEqual(read_evidence(copied, self.board, self.s), ([row], []))
        for delta in (
            {"schema": "probesplit.log/1"},
            {"policy": True},
            {"readings": [dict(record["readings"][0], source="manual")]},
            {"readings": [dict(record["readings"][0], value="skip")]},
        ):
            with self.assertRaises(ProbeError):
                read_evidence({**record, **delta}, self.board, self.s)
