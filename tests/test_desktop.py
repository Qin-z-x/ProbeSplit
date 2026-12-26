import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from probesplit.desktop import Request, process

EX = Path(__file__).resolve().parents[1] / "examples"


class DesktopTests(unittest.TestCase):
    def test_repeat_json_stays_offline_and_does_not_overwrite(self):
        with tempfile.TemporaryDirectory() as tmp:
            req = Request(EX / "splitlab.json", Path(tmp) / "我的报告")
            reports = []
            for _ in range(2):
                events = []
                process(req, events.append)
                self.assertEqual(events[-1][0], "done")
                self.assertIn("可分析 3 网", events[-1][1])
                self.assertTrue(any(e[0] == "progress" for e in events))
                reports.append(events[-1][2])
            self.assertNotEqual(*reports)
            self.assertTrue(all(p.is_file() for p in reports))
            self.assertFalse(any((p.parent / "gerber.zip").exists() for p in reports))
            self.assertEqual(reports[0].read_bytes(), reports[1].read_bytes())

    def test_native_options_are_explicit(self):
        with tempfile.TemporaryDirectory() as tmp, patch("probesplit.desktop.scan") as run:
            run.return_value = {"passed": 1, "unavailable": 1}
            for use_cam in (True, False):
                req = Request(EX / "SplitLab" / "SplitLab.eprj3", Path(tmp), "lceda-pro", use_cam)
                messages = []
                process(req, messages.append)
                args, opts = run.call_args
                self.assertTrue(opts["verify"])
                self.assertEqual(opts["export_cam"], use_cam)
                self.assertEqual(opts["scratch"].parent, args[1])
                self.assertEqual(messages[-1][2], args[1] / "index.html")

    def test_bad_file_returns_message_not_success(self):
        messages = []
        process(Request(EX / "does-not-exist.json", EX / "unused"), messages.append)
        self.assertEqual(messages[-1][0], "error")
        self.assertIsNone(messages[-1][2])
        with tempfile.TemporaryDirectory() as tmp:
            src = Path(tmp) / "bad.json"
            src.write_text("{", encoding="utf-8")
            process(Request(src, Path(tmp)), messages.append)
            self.assertIn("UTF-8", messages[-1][1])
            self.assertIsNone(messages[-1][2])
