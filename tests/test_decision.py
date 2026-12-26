import random
import unittest
from itertools import combinations
from pathlib import Path

from probesplit import ProbeError
from probesplit.benchmark import assess
from probesplit.board import load, read_json
from probesplit.copper import Copper, Site, Topology
from probesplit.decision import Reading, Study, bridge_masks, recommend
from probesplit.reference import by_deletion
from tests.shapes import fixture, loop, star

EXAMPLES = Path(__file__).resolve().parents[1] / "examples"


def make(board):
    return Study(Copper(board, "N").build())


class DecisionTests(unittest.TestCase):
    def test_star_readings(self):
        s = make(star())
        self.assertEqual(len(s.keys), 4)
        self.assertEqual(s.analyze()["next"]["worst"], 2)
        r = s.analyze([Reading(("B", "A"), "open"), Reading(("A", "C"), "closed")])
        self.assertEqual(r["state"], "unique")
        self.assertEqual(s.simulate(r["remaining"][0], ("B", "C")), "open")
        self.assertEqual(s.summary()["metrics"]["distinguished"], 6)
        self.assertEqual(assess(s, star())["false_unique"], 0)

    def test_transitive_conflict_undo_and_duplicate(self):
        s = make(star())
        hist = [
            Reading(("A", "B"), "closed"),
            Reading(("B", "C"), "closed"),
            Reading(("A", "C"), "open"),
        ]
        result = s.analyze(hist)
        self.assertEqual((result["state"], result["conflict"]), ("conflict", [1, 2, 3]))
        self.assertEqual(s.analyze(hist[:-1])["remaining"], ["OK"])
        self.assertEqual(s.analyze([*hist[:1], Reading(("B", "A"), "open")])["conflict"], [1, 2])
        self.assertEqual(
            s.analyze([*hist[:1], hist[0]])["remaining"], s.analyze(hist[:1])["remaining"]
        )

    def test_constraints_do_not_invent_evidence(self):
        s = make(star())
        skipped = s.analyze([Reading(("A", "B"), "skip")])
        self.assertEqual(skipped["remaining"], s.keys)
        self.assertNotEqual(skipped["next"]["pair"], ("A", "B"))
        done = s.analyze([Reading(("A", "B"), "open")], blocked={"B", "C"})
        self.assertEqual(done["state"], "blocked")
        self.assertEqual(len(done["remaining"]), 2)
        with self.assertRaises(ProbeError):
            s.analyze([Reading(("A", "A"), "open")])
        with self.assertRaises(ProbeError):
            s.analyze(blocked={"unknown"})

    def test_loop_hidden_faults(self):
        s = make(loop())
        self.assertEqual(s.summary()["signature"], {"OK": "1", "T01": "1", "T02": "1"})
        self.assertEqual(s.analyze()["state"], "indistinguishable")
        self.assertEqual(s.analyze([Reading(("A", "B"), "open")])["state"], "conflict")
        self.assertEqual(assess(s, loop())["steps"]["adaptive"]["worst"], 0)

    def test_split_overlap_and_pad_interior(self):
        b = star()
        extra = [
            ((2, 10), (6, 10)),
            ((6, 10), (18, 10)),
            ((18, 10), (17.9, 10)),
            ((18, 10), (2, 10)),
        ]
        b["traces"].extend(
            {**b["traces"][0], "a": a, "b": z, "id": f"extra{i}"} for i, (a, z) in enumerate(extra)
        )
        self.assertEqual(make(b).summary()["signature"], make(star()).summary()["signature"])

    def test_cross_different_layers_needs_via(self):
        pts = {"A": (2, 10, 1), "B": (18, 10, 1), "C": (10, 2, 2), "D": (10, 18, 2)}
        lines = [(1, (2, 10), (18, 10)), (2, (10, 2), (10, 18))]
        with self.assertRaisesRegex(ProbeError, "基线已有断开"):
            make(fixture(pts, lines))
        cross = fixture(pts, lines, vias=[(10, 10)])
        s = make(cross)
        self.assertEqual(len(s.keys), 6)
        self.assertEqual(s.simulate("V01", ("A", "B")), "closed")
        self.assertEqual(s.simulate("V01", ("A", "C")), "open")
        self.assertTrue(assess(s, cross)["copper_match"])

    def test_masked_pad_and_short(self):
        b = star()
        b["pads"][0]["mask"]["topSolderMask"] = -0.6
        self.assertNotIn("A", make(b).labels)
        b["traces"].append({**b["traces"][0], "id": "other", "net": "Q"})
        with self.assertRaisesRegex(ProbeError, "异网铜"):
            make(b)

    def test_fixed_plan_rejects_pad_or_duplicate_site(self):
        c = Copper(star(), "N")
        plan = c.build().freeze()
        plan["sites"].append(plan["sites"][0])
        with self.assertRaisesRegex(ProbeError, "重复"):
            c.build(plan)
        plan["sites"].pop()
        plan["sites"][0]["xy"] = [2, 10]
        with self.assertRaisesRegex(ProbeError, "裸露走线"):
            c.build(plan)

    def test_predeclared_bat_vector_and_replay(self):
        board = load(EXAMPLES / "pulse.json")
        c = Copper(board, "BAT")
        plan = read_json(EXAMPLES / "bat.sites.json")
        s = Study(c.build(plan), plan["order"])
        self.assertEqual(
            s.summary()["signature"],
            {
                "OK": "111111",
                "A": "000111",
                "B": "011001",
                "C": "101010",
                "D": "110100",
                "T": "100001",
                "V": "100001",
            },
        )
        self.assertEqual(s.analyze()["next"]["worst"], 3)
        result = assess(s, board)
        self.assertTrue(result["copper_match"])
        self.assertEqual(result["truth_retained"], result["observations"])
        self.assertEqual(len(result["minimum_fixed_subset"]), 3)
        self.assertLess(result["steps"]["adaptive"]["mean"], result["steps"]["fixed"]["mean"])

    def test_practice_board_full_net_sweep(self):
        board = load(EXAMPLES / "pulse.json")
        nets = sorted({t["net"] for t in board["traces"]})
        self.assertEqual(len(nets), 14)
        for name in nets:
            if name == "GND":
                with self.assertRaisesRegex(ProbeError, "槽孔"):
                    Copper(board, name)
                continue
            with self.subTest(net=name):
                model = Study(Copper(board, name).build())
                result = assess(model, board)
                self.assertEqual(result["false_unique"], 0)
                self.assertTrue(result["copper_match"])


def slow_depth(rows):
    if len(rows) == 1:
        return 0
    depths = []
    for idx in range(len(next(iter(rows)))):
        group = {r for r in rows if r[idx] == "1"}
        if group and rows - group:
            depths.append(1 + max(slow_depth(group), slow_depth(rows - group)))
    return min(depths)


class GraphProperties(unittest.TestCase):
    def test_parallel_edge_and_loop(self):
        self.assertEqual(bridge_masks(3, [(0, 1), (0, 1), (1, 1), (1, 2)]), [0, 0, 16])

    def test_connected_multigraphs(self):
        rng = random.Random(460516)
        for repeat in range(400):
            n = rng.randint(2, 10)
            edges = [(v, rng.randrange(v)) for v in range(1, n)]
            edges.extend((rng.randrange(n), rng.randrange(n)) for _ in range(rng.randrange(6)))
            rng.shuffle(edges)
            contacts = {str(i): i for i in rng.sample(range(n), rng.randint(2, min(5, n)))}
            sites = [Site(f"k{k}", "trace", 1, (0, 0)) for k in range(len(edges))]
            g = Topology("N", sites, n, edges, contacts, {}, {}, [])
            study = Study(g)
            slow = by_deletion(g, study.labels)
            self.assertEqual(study.summary()["signature"], slow, repeat)
            if repeat < 80 and len(contacts) <= 4:
                choice = recommend(study.all, study.columns)
                self.assertEqual(choice.worst if choice else 0, slow_depth(set(slow.values())))

    def test_greedy_fallback(self):
        cols = {p: 1 << i for i, p in enumerate(combinations("ABCDEFG", 2))}
        self.assertEqual(recommend((1 << 21) - 1, cols).policy, "balanced")
