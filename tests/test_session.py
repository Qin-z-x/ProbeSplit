import tempfile
import unittest
from contextlib import redirect_stderr, redirect_stdout
from io import StringIO
from pathlib import Path

from probesplit.__main__ import main
from probesplit.board import read_json, save_json

EX = Path(__file__).resolve().parents[1] / "examples"


class EvidenceTests(unittest.TestCase):
    def command(self, *options, expected=0):
        out = StringIO()
        args = [
            "diagnose",
            str(EX / "pulse.json"),
            "--net",
            "BAT",
            "--sites",
            str(EX / "bat.sites.json"),
            *options,
        ]
        with redirect_stderr(out), redirect_stdout(out):
            self.assertEqual(main(args), expected, out.getvalue())
        return out.getvalue()

    def test_export_conflict_and_undo(self):
        with tempfile.TemporaryDirectory() as directory:
            path = str(Path(directory) / "session.json")
            result = self.command(
                "--read",
                "C2.1",
                "J2.1",
                "open",
                "--read",
                "U1.3",
                "JP1.1",
                "open",
                "--save-log",
                path,
            )
            self.assertIn("T / V", result)
            args = ["--replay", path, "--read", "J2.1", "C2.1", "closed"]
            self.assertIn("#1、#3", self.command(*args))
            self.assertEqual(result, self.command(*args, "--undo"))
            self.assertIn("撤销过多", self.command("--undo", expected=2))

    def test_tampered_or_mismatched_record_rejected(self):
        with tempfile.TemporaryDirectory() as directory:
            p = Path(directory) / "valid.json"
            self.command("--save-log", str(p))
            valid = read_json(p)
            for idx, change in enumerate(
                (
                    {"model": "bad"},
                    {"net": "bad"},
                    {"readings": [{"pair": ["X", "X"], "value": "closed"}]},
                    {"blocked": ["X"]},
                    {"readings": [False]},
                    {"readings": [{"pair": ["C2.1", "J2.1"], "value": "open", "source": 0}]},
                )
            ):
                other = p.with_name(str(idx) + ".json")
                save_json(other, {**valid, **change})
                self.command("--replay", str(other), expected=2)

    def test_simulation_flag_survives_cli_roundtrip(self):
        with tempfile.TemporaryDirectory() as directory:
            initial = Path(directory) / "initial.json"
            imported = initial.with_name("from-browser.json")
            saved = initial.with_name("saved.json")
            self.command("--read", "C2.1", "J2.1", "open", "--save-log", str(initial))
            record = read_json(initial)
            record["readings"][0]["source"] = "simulation"
            save_json(imported, record)
            output = self.command("--replay", str(imported), "--save-log", str(saved))
            self.assertIn("模拟读数", output)
            self.assertEqual(read_json(saved), record)
