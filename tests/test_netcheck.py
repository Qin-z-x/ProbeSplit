"""Independent checks of fixed binary tables, conflicts, and omission witnesses."""

import copy
import itertools
import json
import unittest
from pathlib import Path

from probesplit import ProbeError
from probesplit.board import load
from probesplit.motion import Access
from probesplit.netcheck import alternative, make_table
from probesplit.netcheck_review import manual_log, read_manual, reconcile, review
from tests.shapes import fixture, loop, star

EX = Path(__file__).resolve().parents[1] / "examples"


def design(types, layers=None):
    """A terminal-only fixture. Its geometry is not used to score the partition."""
    if layers is None:
        layers = [1] * len(types)
    xyz = {f"P{i:02}": (2 + 2 * (i % 8), 2 + 2 * (i // 8), f) for i, f in enumerate(layers)}
    b = fixture(xyz, [(1, (2, 2), (4, 2))])
    for p, q, name in zip(b["pins"], b["pads"], types, strict=True):
        p["net"] = q["net"] = name
    return b


def groups_on(edges, values):
    return tuple(values[i] == values[j] for i, j in edges)


def expected(t):
    return ["closed" if x else "open" for x in t["expected"]]


def flip(words, i):
    out = list(words)
    out[i] = "closed" if out[i] == "open" else "open"
    return out


class FixedTables(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.board = load(EX / "splitlab.json")

    def test_known_counts(self):
        for e, inside, between, total, distinct in [(0, 6, 3, 9, 9), (1, 14, 9, 23, 19)]:
            t = make_table(self.board, errors=e)
            self.assertEqual(
                t["bound"],
                {
                    "within": inside,
                    "between": between,
                    "total": total,
                    "repeat_baseline": 9 * (2 * e + 1),
                },
            )
            self.assertEqual(t["all_pairs"], 36)
            self.assertEqual(len(set(map(tuple, t["tests"]))), distinct)
            self.assertEqual(sum(t["expected"]), inside)
            self.assertIsNone(t["blocked"])
            self.assertEqual(review(t, expected(t))["status"], "match")

    def test_every_small_single_net_cut_even_and_odd(self):
        for size in range(2, 12):
            b = design("A" * size)
            for errors in (0, 1):
                table = make_table(b, errors=errors)
                n = (size * 3 + 1) // 2 if errors else size - 1
                self.assertEqual(len(table["tests"]), n)
                d = min(
                    sum(not z for z in groups_on(table["tests"], (0, *vals)))
                    for vals in itertools.product((0, 1), repeat=size - 1)
                    if any(vals)
                )
                self.assertEqual(d, 1 + 2 * errors)
                for i in range(1, n + 1):
                    self.check_witness(table, i)

    def check_witness(self, t, i):
        d = alternative(t, i)
        a = expected(t)
        b = ["closed" if x else "open" for x in groups_on(t["tests"], d["other"])]
        self.assertNotEqual(a, b)
        for j in d["flip_design"]:
            a = flip(a, j - 1)
        for j in d["flip_other"]:
            b = flip(b, j - 1)
        self.assertEqual(a[: i - 1] + a[i:], b[: i - 1] + b[i:])
        self.assertNotEqual(a[i - 1], b[i - 1])
        self.assertLessEqual(max(len(d["flip_design"]), len(d["flip_other"])), t["errors"])

    def test_every_row_can_be_challenged(self):
        for b in [self.board, design("AB"), design("ABCCDEFFF"), loop()]:
            for e in (0, 1):
                t = make_table(b, errors=e)
                for i in range(1, len(t["tests"]) + 1):
                    self.check_witness(t, i)
                for bad in (-1, 0, True, 1.0, len(t["tests"]) + 1):
                    with self.assertRaises(ProbeError):
                        alternative(t, bad)

    def test_all_singletons_and_repeat_policy(self):
        for e in (0, 1):
            t = make_table(design("ABCDEFG"), errors=e)
            self.assertFalse(any(t["expected"]))
            self.assertEqual(len(t["tests"]), 21 * (2 * e + 1))
            self.assertEqual(t["tests"][:21], list(map(list, itertools.combinations(range(7), 2))))
        t = make_table(design("AABB"), errors=1)
        between = [tuple(x) for i, x in enumerate(t["tests"]) if not t["expected"][i]]
        self.assertEqual(len(set(between)), 3)

    def test_bound_under_held_probe(self):
        for e in (0, 1):
            b = design("AAAAB")
            t = make_table(b, errors=e, access=Access(hold=("P02", 1)))
            self.assertEqual(len(t["tests"]), 4 * (2 * e + 1))
            for i, edge in enumerate(t["tests"], 1):
                self.assertIn(2, edge)
                self.check_witness(t, i)
            blocked = make_table(design("ABC"), access=Access(hold=("P00", 1)))
            self.assertEqual(blocked["blocked"], {"kind": "merge", "nets": [1, 2]})

    def test_same_face_never_assumes_a_barrel(self):
        bridge = design("AAA", [1, 12, 2])
        same = make_table(bridge, access=Access("same"))
        self.assertEqual(review(same, [])["status"], "blocked")
        self.assertEqual(same["tests"], [])
        self.assertIsNone(same["bound"])
        self.assertIsNone(make_table(bridge)["blocked"])
        for face in (1, 2):
            with_through = design("AAB", [face, 12, 12])
            good = make_table(with_through, access=Access("same"))
            self.assertIsNone(good["blocked"])
            self.assertEqual([p["face"] for p in good["points"]], [face] * 3)

    def test_inaccessible_alternative_obeys_every_possible_measurement(self):
        for access in (
            Access("top"),
            Access("bottom"),
            Access("same"),
            Access(blocked=("A1.1",)),
            Access(min_diameter=2),
            Access(hold=("C1.1", 1)),
            Access(hold=("D2.1", 2)),
        ):
            t = make_table(self.board, access=access)
            self.assertIsNotNone(t["blocked"])
            other = alternative(t)["other"]
            original = [p["group"] for p in t["points"]]
            all_pairs = list(itertools.combinations(range(len(other)), 2))
            self.assertNotEqual(groups_on(all_pairs, original), groups_on(all_pairs, other))
            for i, j in all_pairs:
                a, b = [t["points"][k] for k in (i, j)]
                if not a["face"] or not b["face"]:
                    continue
                if access.hold and access.hold[0] not in (a["label"], b["label"]):
                    continue
                if access.mode == "same" and a["face"] != b["face"]:
                    continue
                self.assertEqual(other[i] == other[j], original[i] == original[j])

    def test_agreement_needs_the_whole_table(self):
        for e in (0, 1):
            table = make_table(self.board, errors=e)
            words = expected(table)
            for i in range(len(words)):
                self.assertEqual(review(table, words[:i])["status"], "partial")
            if e:
                for i in range(len(words)):
                    raw = flip(words, i)
                    before = raw.copy()
                    self.assertEqual(review(table, raw)["status"], "match")
                    self.assertEqual(raw, before)
                    self.assertEqual(review(table, raw)["disagreements"], [i + 1])

    def test_source_guard_and_record_binding(self):
        t = make_table(self.board)
        other = make_table(self.board, errors=1)
        data = manual_log(t, ["open", "closed"])
        self.assertEqual(t, json.loads(json.dumps(t)))
        self.assertEqual(t, make_table(self.board, access=Access(min_diameter=0.0)))
        frozen = make_table(star(), access=Access(hold=("B", 1)))
        self.assertEqual(frozen, json.loads(json.dumps(frozen)))
        self.assertEqual(read_manual(t, data), ["open", "closed"])
        for log in (
            {"source": "artwork"},
            {"other": "x"},
            {"table": other["id"]},
            {"readings": "open"},
            {"readings": [True]},
            {"readings": ["open"] * 10},
        ):
            with self.assertRaises(ProbeError):
                read_manual(t, {**data, **log})

    def test_reject_masks_overlap_and_invalid_configuration(self):
        b = star()
        for e in (True, 2, "1", 1.0, -1):
            with self.assertRaises(ProbeError):
                make_table(b, errors=e)
        for acc in (
            Access("outside"),
            Access(hold=("A", 2)),
            Access(blocked=("missing",)),
            Access(min_diameter=-1),
        ):
            with self.assertRaises(ProbeError):
                make_table(b, access=acc)
        for field, value in (("xy", b["pads"][1]["xy"]), ("kind", 2), ("mask", {})):
            bad = copy.deepcopy(b)
            bad["pads"][0][field] = value
            with self.assertRaises(ProbeError):
                make_table(bad)

    def test_unnamed_need_consent_and_do_not_coalesce(self):
        b = design(["", "", "board"])
        with self.assertRaises(ProbeError):
            make_table(b)
        t = make_table(b, isolate_unnamed=True)
        self.assertEqual(len(t["sets"]), 3)
        self.assertEqual(t["isolated"], ["P00", "P01"])
        self.assertFalse(any(t["expected"]))

    def test_two_bad_records_can_mask_a_real_break(self):
        t = make_table(loop(), errors=1)
        self.assertEqual(review(t, ["open", "open", "closed"])["status"], "different")
        # True open, *two* wrong observations. The stated guarantee no longer applies.
        self.assertEqual(review(t, ["open", "closed", "closed"])["status"], "match")

    def test_cycle_identifies_a_conflict_not_an_automatic_rewrite(self):
        edges = [[0, 1], [1, 2], [0, 2]] * 2
        noisy = [True, True, False, True, True, False]
        reason = reconcile(3, edges, noisy, 1)
        self.assertIsNone(reason["example"])
        self.assertEqual(set(reason["cycle"]), {1, 2, 3})
        ok = reconcile(3, edges[:3], noisy[:3], 1)
        self.assertIn(ok["example_flip"], (1, 2, 3))

    def test_every_binary_log_on_four_terminals_vs_direct_enumeration(self):
        # Three distinct reference nets are not required for this independent
        # feasibility test. Include repeated, conflicting readings on one pair.
        edges = [*itertools.combinations(range(4), 2), (0, 1), (1, 2)]
        truths = {groups_on(edges, labels) for labels in itertools.product(range(4), repeat=4)}
        self.assertEqual(len(truths), 15)
        for rec in itertools.product((False, True), repeat=len(edges)):
            distance = min(
                sum(x != y for x, y in zip(copy_code, rec, strict=True)) for copy_code in truths
            )
            for budget in (0, 1):
                result = reconcile(4, edges, list(rec), budget)
                self.assertEqual(result["example"] is None, distance > budget)
                if distance <= budget:
                    supplied = groups_on(edges, result["example"])
                    self.assertEqual(
                        sum(x != y for x, y in zip(supplied, rec, strict=True)), distance
                    )
                    self.assertEqual(result["example_flip"] is not None, distance == 1)
