"""Small exhaustive checks with no optimizer internals or pruning."""

import copy
import unittest
from itertools import combinations, product
from unittest.mock import patch

from probesplit import ProbeError
from probesplit.motion import ACCESS, STRATEGIES, Access, Problem
from tools.motion_reference import check_costs


def fixture(rows=("111", "001", "010", "100", "000"), sides=("12", "1", "2")):
    labels = list("ABCDEFG"[: len(sides)])
    pairs = list(combinations(labels, 2))
    sig = {f"H{i}": row for i, row in enumerate(rows)}
    return {"terminals": labels, "tests": pairs, "hypotheses": list(sig), "signature": sig}, {
        label: {side: {"radius": 0.3 if side == "1" else 0.15, "xy": [0, 0]} for side in offered}
        for label, offered in zip(labels, sides, strict=True)
    }


def all_costs(m, contacts, config):
    """All possible costs of all informative trees, including non-optimal children."""
    options = []
    for index, (a, b) in enumerate(m["tests"]):
        for i, j in product(contacts[a], contacts[b]):
            pose = {(a, int(i)), (b, int(j))}
            if config.hold and config.hold not in pose:
                continue
            if config.mode == "same" and i != j:
                continue
            if config.mode == "top" and i + j != "11" or config.mode == "bottom" and i + j != "22":
                continue
            if any(
                label in config.blocked
                or contacts[label][str(face)]["radius"] * 2 < config.min_diameter
                for label, face in pose
            ):
                continue
            options.append((index, pose, int(i != j)))

    def visit(truths, old):
        values = set()
        for index, pose, mixed in options:
            conducting = [s for s in truths if s[index] == "1"]
            absent = [s for s in truths if s[index] == "0"]
            if not conducting or not absent:
                continue
            for a, b in product(visit(conducting, pose), visit(absent, pose)):
                values.add(
                    (
                        1 + max(a[0], b[0]),
                        len(truths) + a[1] + b[1],
                        len(truths) * len(pose - old) + a[2] + b[2],
                        len(truths) * mixed + a[3] + b[3],
                    )
                )
        return values or {(0, 0, 0, 0)}

    return visit(list(m["signature"].values()), set())


class MotionTests(unittest.TestCase):
    def check_all(self, m, c, access):
        costs = all_costs(m, c, access)
        p = Problem(m, c, access).plan()
        self.assertTrue(p["exact"])
        self.assertGreater(check_costs(m, c, p), 0)
        for kind in STRATEGIES:
            plan = p["plans"][kind]
            s = plan["totals"]
            row = (plan["worst"], s["readings"], s["landings"], s["mixed"])
            self.assertIn(row, costs)
            if kind == "readings":
                self.assertEqual(row, min(costs))
            elif kind == "landings":
                self.assertEqual(row, min(costs, key=lambda t: (t[0], t[2], t[1], t[3])))

    def test_all_subsets_of_three_pin_partitions(self):
        # Bell(3) = 5, including the three-island counterexample. Every
        # nonempty subset, each tested with six independent constraints.
        rows = tuple(fixture()[0]["signature"].values())
        for size in range(1, 6):
            for subset in combinations(rows, size):
                for setting in [
                    *(Access(m) for m in ACCESS),
                    Access(hold=("A", 2)),
                    Access(blocked=("B",)),
                ]:
                    with self.subTest(subset=subset, access=setting):
                        self.check_all(*fixture(subset), setting)

    def test_weighted_duplicates_and_slack_for_a_child(self):
        m, c = fixture(
            ("111111", "111111", "000111", "000111", "000111", "100001", "110100"),
            ("1", "2", "12", "1"),
        )
        self.check_all(m, c, Access())
        self.check_all(m, c, Access("same"))
        self.check_all(m, c, Access(min_diameter=0.30))
        self.check_all(m, c, Access(min_diameter=0.31))

    def test_anchor_proves_two_islands_but_can_hide_a_third(self):
        m, c = fixture(("111", "001", "010", "100"))
        ok = Problem(m, c, Access(hold=("A", 1))).plan()
        self.assertEqual(ok["after"]["classes"], 4)
        self.assertEqual(ok["lost"], 0)
        for plan in ok["plans"].values():
            for reads, landings, _ in plan["costs"].values():
                self.assertEqual(landings, reads + 1)
        m, c = fixture()
        loss = Problem(m, c, Access(hold=("A", 1))).plan()
        self.assertEqual(loss["lost"], 1)
        self.assertIn(["H1", "H4"], loss["groups"])

    def test_same_face_flip_does_not_keep_a_through_contact(self):
        m, c = fixture(("111", "001", "010", "100"))
        p = Problem(m, c, Access("same")).plan()
        self.assertEqual(p["available_pairs"], 2)
        for plan in p["plans"].values():
            self.assertTrue(all(cost == [2, 4, 0] for cost in plan["costs"].values()))

    def test_nothing_reachable_is_never_a_unique_diagnosis(self):
        m, c = fixture()
        for access in (
            Access(min_diameter=1),
            Access("bottom", blocked=("C",)),
            Access("same", hold=("A", 1), blocked=("B",)),
        ):
            p = Problem(m, c, access).plan()
            self.assertEqual(p["available_poses"], 0)
            self.assertEqual(p["lost"], 10)
            for plan in p["plans"].values():
                self.assertEqual(plan["tree"]["remaining"], m["hypotheses"])
                self.assertEqual(plan["worst"], 0)
                self.assertTrue(all(v == 0 for v in plan["totals"].values()))

    def test_stops_with_original_on_resource_limit(self):
        m, c = fixture()
        expected = Problem(m, c).plan()["plans"]["original"]
        for limit in ("MAX_TRANSITIONS", "MAX_DEPTH", "MAX_STATES"):
            with patch("probesplit.motion." + limit, 0):
                result = Problem(m, c).plan()
                self.assertFalse(result["exact"])
                self.assertEqual(result["plans"], {"original": expected})

    def test_replay_rejects_fabricated_group_or_faces(self):
        solver = Problem(*fixture())
        tree = solver.plan()["plans"]["landings"]["tree"]
        for key, value in (
            ("faces", [1, 3]),
            ("faces", [True, 1]),
            ("faces", [1]),
            ("test", -1),
            ("test", True),
            ("closed", {"remaining": []}),
        ):
            with self.assertRaises(ProbeError):
                solver.replay({**tree, key: value})

    def test_reject_invalid_contact_settings(self):
        m, c = fixture()
        for access in (
            Access("front"),
            Access(min_diameter=True),
            Access(min_diameter=-1),
            Access(min_diameter=float("nan")),
            Access(hold=("A", True)),
            Access(hold=("A",)),
            Access(hold=("D", 1)),
            Access(hold=("B", 2)),
            Access("bottom", hold=("A", 1)),
            Access(hold=("A", 1), blocked=("A",)),
            Access(blocked=("D",)),
        ):
            with self.assertRaises(ProbeError):
                Problem(m, c, access)
        for invalid in (
            {},
            {"1": {"radius": 0}},
            {"2": {"radius": True}},
            {2: {"radius": 1}},
            {"3": {"radius": 1}},
        ):
            with self.assertRaises(ProbeError):
                Problem(m, {**c, "A": invalid})

    def test_reject_malformed_or_oversize_matrix(self):
        m, c = fixture()
        for key, value in (
            ("terminals", []),
            ("tests", [1]),
            ("tests", m["tests"][::-1]),
            ("hypotheses", ["X", "X"]),
            ("hypotheses", [{}]),
            ("signature", {}),
        ):
            with self.assertRaises(ProbeError):
                Problem({**m, key: value}, c)
        other = copy.deepcopy(m)
        other["signature"]["H0"] = "0X0"
        with self.assertRaises(ProbeError):
            Problem(other, c)
        with self.assertRaises(ProbeError):
            Problem(*fixture([f"{i:06b}" for i in range(33)], ("1",) * 4)).plan()
