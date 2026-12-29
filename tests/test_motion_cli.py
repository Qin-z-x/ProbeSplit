"""CLI and interchange with the original diagnosis command."""

import io
import json
import tempfile
import unittest
from contextlib import redirect_stderr, redirect_stdout
from pathlib import Path
from unittest.mock import patch

from probesplit.__main__ import main
from probesplit.board import load
from probesplit.copper import Copper
from probesplit.motion import Access
from probesplit.motion_run import case_for, plan_report
from probesplit.session import read_evidence, study_for

INPUT = Path(__file__).resolve().parents[1] / "examples" / "splitlab.json"


def cli(*args, rc=0):
    out, err = io.StringIO(), io.StringIO()
    with redirect_stdout(out), redirect_stderr(err):
        actual = main(["motion", str(INPUT), "-n", "LINK", *map(str, args)])
    if actual != rc:
        raise AssertionError((actual, rc, out.getvalue()[:150], err.getvalue()[:150]))
    return err.getvalue() if rc else out.getvalue()


class MotionCliTests(unittest.TestCase):
    def test_readings_and_replay(self):
        sample = json.loads(cli("--truth", "V01", "--json"))
        self.assertEqual(sample["run"]["remaining"], ["T03", "V01"])
        self.assertEqual(sample["run"]["landings"], 4)
        self.assertEqual(sample["run"]["mixed"], 1)
        self.assertEqual(sample["log"]["readings"][0]["source"], "simulation")
        self.assertIn("T03 / V01", cli("--truth", "V01"))
        manual = json.loads(cli("--json", "--read", "closed", "--read", "open"))
        self.assertEqual(manual["run"]["next"]["faces"], [2, 2])
        self.assertEqual(manual["run"]["next"]["kept"], [["C2.1", 2]])
        self.assertEqual(manual["log"]["readings"][1]["source"], "manual")
        self.assertFalse(manual["physical_test"])
        self.assertIsNone(manual["run"]["simulated_truth"])

    def test_complete_trace_round_trips_through_study(self):
        board = load(INPUT)
        copper = Copper(board, "LINK")
        study = study_for(copper)
        case = case_for(board, copper, study)
        for access in (
            Access(),
            Access("same"),
            Access("top"),
            Access("bottom"),
            Access(hold=("A2.1", 1)),
            Access(blocked=("A2.1",)),
        ):
            for name in study.keys:
                for strategy in ("original", "readings", "landings"):
                    payload = plan_report(case, access, strategy=strategy, truth=name)
                    steps, blocked = read_evidence(payload["log"], board, study)
                    status = study.analyze(steps, blocked)
                    self.assertEqual(status["remaining"], payload["run"]["remaining"])
                    self.assertIn(name, status["remaining"])
                    self.assertIsNone(payload["run"]["next"])
                    self.assertEqual(
                        [len(steps), payload["run"]["landings"], payload["run"]["mixed"]],
                        payload["profile"]["plans"][strategy]["costs"][name],
                    )

    def test_restrict_and_pin(self):
        self.assertIn("6 → 3", cli("--access", "same"))
        self.assertIn("零读数", cli("--min-diameter", "4"))
        anchored = json.loads(
            cli(
                "--hold",
                "C2.1",
                "2",
                "--json",
                "--strategy",
                "original",
                "--truth",
                "T01",
                "--block",
                "D2.1",
            )
        )
        self.assertEqual(anchored["strategy"], "original")
        self.assertEqual(anchored["log"]["blocked"], ["D2.1"])
        for s in anchored["run"]["steps"]:
            self.assertIn(("C2.1", 2), list(zip(s["pair"], s["faces"], strict=True)))

    def test_refuse_invalid_options(self):
        for opts in (
            ("--hold", "A2.1", "0"),
            ("--hold", "A2.1", "2"),
            ("--block", "X"),
            ("--min-diameter", "inf"),
            ("--read", "open", "--min-diameter", "3"),
            ("--truth", "missing"),
        ):
            self.assertIn("无法继续", cli(*opts, rc=2))

    def test_search_limit_is_explicit(self):
        with patch("probesplit.motion.MAX_STATES", 0):
            self.assertIn("未证明最优", cli())
            self.assertIn("original", cli("--strategy", "landings", rc=2))

    def test_write_once(self):
        with tempfile.TemporaryDirectory() as directory:
            target = Path(directory) / "sample.json"
            cli("--output", target)
            old = target.read_bytes()
            self.assertEqual(json.loads(old)["schema"], "probesplit.motion/1")
            cli("--output", target, "--truth", "T03", rc=2)
            self.assertEqual(target.read_bytes(), old)
