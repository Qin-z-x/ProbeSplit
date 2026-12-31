"""Each short example needs its counterfactual, not just a final status."""

import unittest

from probesplit import ProbeError
from probesplit.board import load
from probesplit.copper import Copper
from probesplit.session import study_for
from tools import three


class ThreeExamples(unittest.TestCase):
    def test_star_changes_arm(self):
        self.assertEqual([s["remaining"] for s in three.star()], [["T01", "T03"], ["T03"], ["T01"]])

    def test_same_sites_new_observation(self):
        before, after, trunk, via = three.bat()
        self.assertEqual(before["readings"], after["readings"])
        self.assertEqual(before["remaining"], after["remaining"])
        self.assertNotEqual(before["state"], after["state"])
        self.assertEqual([trunk["remaining"], via["remaining"]], [["T"], ["V"]])

    def test_loop_rejects_unexplained_open(self):
        closed, opened = three.loop()
        self.assertIn("OK", closed["remaining"])
        self.assertEqual(opened["remaining"], [])
        self.assertEqual(opened["conflict"], [1])

    def test_false_expectation_fails(self):
        study = study_for(Copper(load(three.EX / "splitlab.json"), "LOOP"), None)
        with self.assertRaises(ProbeError):
            three.evaluate(study, [(three.LOOP, "closed")], "unique", ["OK"])
