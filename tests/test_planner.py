import unittest
from pathlib import Path

from probesplit import ProbeError
from probesplit.board import load, read_json
from probesplit.copper import Copper
from probesplit.planner import Candidate, Rules, design_menu, optimize, select
from probesplit.session import study_for
from tests.shapes import star

EX = Path(__file__).resolve().parents[1] / "examples"


class PlannerTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.board = load(EX / "pulse.json")
        cls.c = Copper(cls.board, "BAT")
        cls.study = study_for(cls.c, read_json(EX / "bat.sites.json"))

    def test_plan_distinguishes_T_and_V(self):
        report = optimize(self.c, self.study)
        self.assertEqual(report["predicted"]["distinguished"], 21)
        self.assertEqual(report["gain"], 1)
        self.assertEqual(sum(report["rejects"].values()) + report["feasible"], report["sampled"])
        (p,) = report["selected"]
        self.assertEqual(p["layer"], 1)
        self.assertEqual(p["resolves"], [["T", "V"]])
        self.assertTrue(15 < p["xy"][1] < 20.57)

    def test_forbidden_side_and_large_clearance(self):
        for config in (Rules(side="bottom"), Rules(clearance=5)):
            report = optimize(self.c, self.study, config)
            self.assertEqual(report["gain"], 0)
            self.assertEqual(report["selected"], [])

    def test_offline_choices_match_full_cli_plans(self):
        for copper, study in [(self.c, self.study), (g := Copper(self.board, "GND"), study_for(g))]:
            menu = design_menu(copper, study)
            self.assertEqual(set(menu), {"top", "bottom", "both"})
            for side, options in menu.items():
                self.assertEqual(len(options), 4)
                for k, preview in enumerate(options, 1):
                    full = optimize(copper, study, Rules(side=side, budget=k))
                    self.assertEqual({key: full[key] for key in preview}, preview)

    def test_already_separable_selects_nothing(self):
        c = Copper(star(), "N")
        result = optimize(c, study_for(c))
        self.assertGreater(result["feasible"], 0)
        self.assertEqual(result["selected"], [])

    def test_disallowed_rules(self):
        for rules in (Rules(diameter=-1), Rules(side="unknown"), Rules(budget=9), Rules(pitch=0)):
            with self.assertRaises(ProbeError):
                optimize(self.c, self.study, rules)

    def test_select_distinct_splits_and_spacing(self):
        def choice(x, mask):
            return Candidate(1, (x, 1), 0, 0, mask.bit_count(), mask)

        a, b, c, d = choice(1, 0b110), choice(4, 0b110), choice(5, 0b001), choice(1.2, 0b001)
        result, method = select([a, b, c, d], Rules(budget=2))
        self.assertEqual(method, "shortlist_exact")
        self.assertEqual(result, [a, c])

    def test_extra_sample_after_test_point_does_not_magically_separate(self):
        plan = read_json(EX / "bat.sites.json")
        plan["sites"].append({"key": "T2", "kind": "trace", "layer": 1, "xy": [11.402009, 19.8]})
        s = study_for(self.c, plan)
        self.assertIn(["T", "V", "T2"], s.summary()["equivalence"])
        proposal = optimize(self.c, s, Rules(budget=1))
        self.assertGreater(proposal["predicted"]["ambiguous"], 0)
