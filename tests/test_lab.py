import unittest

from probesplit import ProbeError
from tools.lab_data import build_lab, gap_detail


class LabTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.lab = build_lab()

    def test_measurement_input_is_separate_from_reveal(self):
        samples, answers = self.lab["samples"], self.lab["answers"]
        self.assertEqual(len(samples), 28)
        self.assertEqual(answers.keys(), samples.keys())
        self.assertEqual(len(self.lab["models"]), 5)
        for key, sample in samples.items():
            self.assertEqual(set(sample), {"model", "readings"})
            matrix = self.lab["models"][sample["model"]]["matrix"]
            self.assertEqual(len(matrix["tests"]), len(sample["readings"]))
            self.assertLessEqual(set(sample["readings"]), {"0", "1"})
            self.assertEqual(len(answers[key]["archive"]), 64)
        self.assertEqual(samples["M17"]["readings"], "000")
        self.assertEqual(len(answers["M17"]["marks"]), 2)

    def test_plot_caps_define_clearance_in_both_revisions(self):
        gaps = {
            key: m
            for key, answer in self.lab["answers"].items()
            for m in answer["marks"]
            if m["kind"] == "gap"
        }
        self.assertEqual(set(gaps), {"P02", "P04", "P06", "P08"})
        self.assertEqual(gaps["P02"], gaps["P06"])
        self.assertEqual(gaps["P04"], gaps["P08"])
        self.assertNotEqual(gaps["P02"], gaps["P04"])
        for m in gaps.values():
            self.assertEqual(m["clearance"], 0.508)
            self.assertEqual(m["width"], 0.3048)

    def test_crossing_or_missing_segment_fails_closed(self):
        source = self.lab["answers"]["P06"]
        xy = source["marks"][0]["xy"]
        with self.assertRaises(ProbeError):
            gap_detail([], xy)
        bridge = {"layer": 1, "a": [42, xy[1]], "b": [46, xy[1]], "width": 0.3048}
        with self.assertRaises(ProbeError):
            gap_detail([*source["traces"], bridge], xy)
