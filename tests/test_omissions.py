import shutil
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from probesplit import ProbeError
from probesplit.board import load, read_json
from probesplit.bridge import digest
from probesplit.cam import Grid
from probesplit.copper import Copper
from probesplit.session import study_for
from tools.native_cases import EX, MASTER, omit_set
from tools.native_sweep import SAMPLES, prepare_omission
from tools.omission_cam import DATA, DRILL, observe, read_sample
from tools.omission_score import NETS, check_native, describe_changes, solve, validate_metal


class OmissionTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.board = load(EX / "splitlab.json")
        cls.models = {n: study_for(Copper(cls.board, n)) for n in NETS}

    def test_edit_one_of_every_primitive_and_preserve_inputs(self):
        entries = describe_changes(self.board, self.models)
        source = digest(MASTER)
        manifest = read_json(DATA / "origin.json")
        single = []
        with tempfile.TemporaryDirectory() as tmp:
            for ident in SAMPLES:
                path, change, lines, vias = prepare_omission(ident, Path(tmp) / ident / "SplitLab")
                self.assertEqual(digest(path), manifest[ident]["input_sha256"])
                omitted = change["omitted"]
                self.assertEqual(len(omitted), 15 - lines - vias)
                if len(omitted) == 1:
                    single.extend(omitted)
            with self.assertRaises(ProbeError):
                omit_set(MASTER, Path(tmp) / "bad", ("bad-id",))
        self.assertEqual(sorted(single), sorted(entries))
        self.assertEqual(digest(MASTER), source)

    def test_never_recut_and_detect_a_second_open(self):
        # No fault injection is allowed during readout of the plotted samples.
        with patch.object(Grid, "erase", side_effect=AssertionError("recut")):
            readings = observe(read_sample(DATA / "M17"))
            other = observe(read_sample(DATA / "M20"))
        result = solve(readings, self.models)["STAR"]
        self.assertEqual(result["before"]["candidates"], ["T01"])
        self.assertEqual(result["conflict"], [1, 2, 3])
        self.assertEqual(solve(other, self.models)["LINK"]["candidates"], ["T03", "V01"])
        with self.assertRaises(ProbeError):
            solve({**readings, "A1.1|B1.1": True}, self.models)
        # Never treat cross-net continuity as a successful same-net diagnosis.
        with self.assertRaisesRegex(ProbeError, "跨网"):
            check_native({**readings, "A1.1|A2.1": 1}, self.models, {})

    def test_via_and_missing_drill_are_distinct(self):
        with tempfile.TemporaryDirectory() as tmp:
            folder = Path(tmp) / "cam"
            shutil.copytree(DATA / "M01", folder)
            (folder / DRILL).unlink()
            with self.assertRaisesRegex(ProbeError, "钻孔"):
                read_sample(folder)
        self.assertEqual(read_sample(DATA / "M16").holes, [])
        with self.assertRaisesRegex(ProbeError, "数量"):
            validate_metal(read_sample(DATA / "M16"), self.board, [])
        with self.assertRaisesRegex(ProbeError, "走线"):
            validate_metal(read_sample(DATA / "M10"), self.board, [])
