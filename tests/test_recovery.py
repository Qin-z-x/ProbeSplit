import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from probesplit import ProbeError
from probesplit.board import load, read_json
from probesplit.bridge import CliError, digest
from probesplit.eco import run_eco
from probesplit.planner import Rules

EX = Path(__file__).resolve().parents[1] / "examples"


class ReadOnlyTests(unittest.TestCase):
    def setUp(self):
        d = tempfile.TemporaryDirectory()
        self.addCleanup(d.cleanup)
        self.tmp = Path(d.name)
        self.base = self.tmp / "A" / "board.eprj3"
        self.edit = self.tmp / "B" / "board.eprj3"
        self.report = self.tmp / "report"
        for i, path in enumerate([self.base, self.edit]):
            path.parent.mkdir()
            path.write_text('{"name":"SplitLab"}')
            path.with_suffix(".epcb2").write_text(str(i))
        self.hashes = [digest(self.base), digest(self.edit)]
        self.old = load(EX / "splitlab.json")
        self.old["source"]["project_sha256"] = self.hashes[0]
        self.new = load(EX / "splitlab-ps1.json")
        self.new["source"]["project_sha256"] = self.hashes[1]

    def run_check(self, dest, scratch=None):
        return run_eco(
            self.base, dest, "LINK", None, Rules(), scratch=scratch, verify_existing=self.edit
        )

    def test_reject_bad_paths_before_starting_cli(self):
        with patch("probesplit.eco.capture") as read:
            with self.assertRaisesRegex(ProbeError, "改版工程"):
                self.run_check(self.edit.parent / "unsafe")
            with self.assertRaisesRegex(ProbeError, "临时目录"):
                self.run_check(self.report, self.edit.parent / "inside")
            self.edit = self.base
            with self.assertRaisesRegex(ProbeError, "分别指定"):
                self.run_check(self.report)
            read.assert_not_called()
            self.assertFalse(self.report.exists())

    def test_new_session_only_reads_isolated_existing_revision(self):
        def readback(bridge, path, name):
            self.assertEqual(name, "SplitLab")
            self.assertNotEqual(path, self.edit)
            self.assertEqual(digest(path), self.hashes[1])
            return self.new, b"test-data"

        with (
            patch("probesplit.eco.capture", return_value=self.old),
            patch("probesplit.eco.Bridge") as mock,
            patch("probesplit.eco.read_revision", side_effect=readback) as read,
            patch("probesplit.eco.verify_flashes", return_value=[]),
        ):
            r = self.run_check(self.report)
            self.assertEqual(read.call_count, 1)
            mock.return_value.invoke.assert_not_called()
            mock.return_value.session.assert_not_called()
            self.assertEqual(r["operation"], "read_only_recheck")
            self.assertEqual(r["source_preserved"], self.hashes[0])
            self.assertEqual(r["revision_preserved"], self.hashes[1])
            self.assertEqual(r, read_json(self.report / "verified.json"))
            self.assertEqual(r["fixed_sites"], read_json(self.report / "fixed-sites.json"))
            self.assertFalse((self.report / "board").exists())
            self.assertEqual([digest(self.base), digest(self.edit)], self.hashes)

    def test_changed_revision_invalidates_result(self):
        def readback(bridge, path, name):
            self.edit.with_suffix(".epcb2").write_text("changed")
            return self.new, b"test-data"

        with (
            patch("probesplit.eco.capture", return_value=self.old),
            patch("probesplit.eco.Bridge"),
            patch("probesplit.eco.read_revision", side_effect=readback),
            self.assertRaisesRegex(ProbeError, "发生变化"),
        ):
            self.run_check(self.report)
        self.assertFalse((self.report / "verified.json").exists())

    def test_timed_out_write_is_not_replayed(self):
        with (
            patch("probesplit.eco.capture", return_value=self.old),
            patch("probesplit.eco.Bridge") as cli,
            patch("probesplit.eco.read_revision") as read,
        ):
            cli.return_value.invoke.side_effect = CliError("REQUEST_TIMEOUT", "late")
            with self.assertRaisesRegex(ProbeError, "--verify-existing"):
                run_eco(self.base, self.report, "LINK", None, Rules())
            cli.return_value.invoke.assert_called_once()
            read.assert_not_called()
        self.assertTrue((self.report / "fixed-sites.json").is_file())
        self.assertFalse((self.report / "verified.json").exists())
        self.assertEqual(digest(self.base), self.hashes[0])
