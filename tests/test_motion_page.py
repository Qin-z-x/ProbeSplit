"""The local workbench remains offline and respects explicit user choices."""

import io
import json
import os
import re
import tempfile
import unittest
from contextlib import redirect_stdout
from pathlib import Path
from unittest.mock import patch

from probesplit.board import load
from probesplit.copper import Copper
from probesplit.motion import Access
from probesplit.motion_page import write_page
from probesplit.motion_run import case_for, plan_report
from probesplit.session import study_for
from tests.test_motion_cli import INPUT, cli
from windows import start


def packet(path):
    html = path.read_text(encoding="utf8")
    data = json.loads(
        re.search(
            r'<script id="motion-data" type="application/json">(.*?)</script>', html, re.DOTALL
        )[1]
    )
    return data, html


class MotionPages(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.root = Path(directory.name).resolve()

    def test_labels_stay_in_escaped_data(self):
        board = load(INPUT)
        strange = '</script><img src=x onerror=alert(1)> & "雪"'
        board["name"] = strange
        copper = Copper(board, "LINK")
        study = study_for(copper)
        case = case_for(board, copper, study)
        case["title"] += "\u2028\u2029"
        profile = plan_report(case, Access("same"), readings=["closed"])
        dest = self.root / "自用 文件.html"
        write_page(dest, board, case, profile)
        data, page = packet(dest)
        self.assertFalse(data["public"])
        self.assertNotIn("<img src=x", page)
        self.assertNotIn("\u2028", page)
        self.assertNotIn("\u2029", page)
        self.assertNotIn("<a href=", page)
        self.assertNotIn("<script src", page)
        self.assertNotIn("https://", page)
        self.assertNotIn('id="copy"', page)
        self.assertNotIn("localStorage", page)
        self.assertEqual(page.count("</script>"), 4)
        self.assertIn("connect-src 'none'", page)
        self.assertEqual(data["boards"][case["board"]]["name"], strange)
        self.assertNotIn("source", data["boards"][case["board"]])
        self.assertEqual(data["initial"]["steps"][0]["source"], "manual")
        self.assertIsNone(data["initial"]["truth"])
        self.assertEqual(data["cases"][0]["profiles"]["same"]["after"]["classes"], 3)

    def test_cli_coordinates_reports_and_json(self):
        dest = self.root / "建议 路径.html"
        out = self.root / "建议 路径.json"
        cli("--truth", "V01", "--html", dest, "--output", out)
        data, page = packet(dest)
        raw = json.loads(out.read_bytes())
        self.assertIn("本地报告", page)
        self.assertEqual(data["initial"]["strategy"], "landings")
        self.assertEqual(data["initial"]["truth"], "V01")
        self.assertEqual(data["initial"]["steps"], raw["run"]["steps"])
        self.assertEqual(data["cases"][0]["profiles"]["both"], raw["profile"])
        self.assertNotIn("<!--motion", page)

    def test_no_clobber_or_duplicate_destinations(self):
        taken = self.root / "已有 结果.html"
        taken.write_text("reserved", encoding="utf8")
        other = self.root / "新 结果.html"
        for left, right in ((taken, other), (other, other), (other, taken)):
            cli("--html", left, "-o", right, rc=2)
            self.assertFalse(other.exists())
            self.assertEqual(taken.read_text("utf8"), "reserved")
        cli("--html", self.root / "test.zip", rc=2)
        self.assertEqual(list(self.root.iterdir()), [taken])

    def test_windows_open_example_and_create_local_snapshot(self):
        source = self.root / "嘉立创 练习项目.json"
        source.write_bytes(INPUT.read_bytes())
        with (
            patch.object(start, "LOCAL", self.root),
            patch.object(start, "choose", side_effect=[None, source]),
            patch("builtins.input", side_effect=["9", "10", "10", "1", "2", "n", "0"]),
            patch.object(os, "startfile", create=True) as launch,
            patch.object(start, "local_cli") as native,
            redirect_stdout(io.StringIO()),
        ):
            start.menu()
        launch.assert_called_once_with(start.ROOT / "docs" / "move.html")
        native.assert_not_called()
        (report,) = (self.root / "reports").iterdir()
        raw = json.loads((report / "motion.json").read_bytes())
        data, _ = packet(report / "index.html")
        self.assertEqual(raw["net"], "LINK")
        self.assertEqual(raw["profile"]["mode"], "same")
        self.assertEqual(data["initial"]["steps"], [])
        self.assertFalse(data["public"])
        self.assertEqual(source.read_bytes(), INPUT.read_bytes())

    def test_windows_input_cancellation_and_bounds(self):
        with (
            patch.object(start, "LOCAL", self.root),
            patch.object(start, "choose", return_value=INPUT),
            patch("builtins.input", side_effect=["10", "", "10", "0", "10", "1", "5", "0"]),
            patch.object(os, "startfile", create=True) as launch,
            redirect_stdout(io.StringIO()),
        ):
            start.menu()
        launch.assert_not_called()
        self.assertFalse((self.root / "reports").exists())
