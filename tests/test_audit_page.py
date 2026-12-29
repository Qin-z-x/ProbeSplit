"""No browser, credentials, private fixtures or installation required."""

import io
import json
import re
import tempfile
import unittest
import zipfile
from contextlib import redirect_stderr, redirect_stdout
from pathlib import Path
from unittest.mock import patch

from probesplit import ProbeError
from probesplit.__main__ import main
from probesplit.audit import audit
from probesplit.audit_input import read_export
from probesplit.audit_page import base_payload, render, scene, write_page
from probesplit.board import load
from tools.cross_score import DATA, EX, REFERENCE
from windows import start


def extract(html):
    match = re.search(
        r'<script type="application/json" id="packet">(.*?)</script>', html, re.DOTALL
    )
    return json.loads(match[1])


class PageTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name).resolve()
        self.design = load(REFERENCE)
        self.art = read_export(DATA / "K04", self.design)

    def archive(self):
        pkg = self.root / "完整 示例.zip"
        with zipfile.ZipFile(pkg, "x", zipfile.ZIP_DEFLATED) as z:
            for f in sorted((DATA / "K04").iterdir()):
                z.write(f, f.name)
        return pkg

    def test_private_page_escapes_labels_and_has_no_external_links(self):
        old_name = self.design["pads"][0]["label"]
        label = "针</script><img src=x onerror=alert(1)>&"
        self.design["pads"][0]["label"] = label
        report = audit(self.design, self.art)
        data = base_payload(self.design)
        data["cases"]["LOCAL"] = scene(self.design, self.art, report)
        html = render(data)
        self.assertNotIn("<img src=x", html)
        self.assertNotIn("<a href", html)
        self.assertNotIn("<script src", html)
        self.assertNotIn('id="copyTrial"', html)
        self.assertEqual(html.count("</script>"), 4)
        self.assertIn("connect-src 'none'", html)
        raw = extract(html)
        self.assertFalse(raw["public"])
        labels = [row[0] for row in raw["pads"]]
        self.assertIn(label, labels)
        self.assertNotIn(old_name, labels)

    def test_report_input_mismatch_and_reuse_fail(self):
        report = audit(self.design, self.art)
        other = read_export(DATA / "K01", self.design)
        with self.assertRaises(ProbeError):
            scene(self.design, other, report)
        with self.assertRaises(ProbeError):
            write_page(self.root / "image.png", self.design, self.art, report)
        dest = self.root / "查板.html"
        write_page(dest, self.design, self.art, report)
        first = dest.read_bytes()
        with self.assertRaises(FileExistsError):
            write_page(dest, self.design, self.art, report)
        self.assertEqual(first, dest.read_bytes())

    def test_cli_pair_of_outputs_are_consistent(self):
        dest = self.root / "查板.html"
        raw = self.root / "audit.json"
        argv = ["audit", str(REFERENCE), str(self.archive()), "--html", str(dest), "-o"]
        with redirect_stdout(io.StringIO()), redirect_stderr(io.StringIO()):
            self.assertEqual(main([*argv, str(dest)]), 2)
            self.assertFalse(dest.exists())
            self.assertEqual(main([*argv, str(raw)]), 1)
        data = extract(dest.read_text("utf8"))
        self.assertEqual(data["cases"]["LOCAL"]["report"], json.loads(raw.read_bytes()))

    def test_portable_menu_creates_report_in_new_path_only(self):
        package = self.archive()
        with (
            patch.object(start, "LOCAL", self.root),
            patch.object(start, "choose", side_effect=[REFERENCE, package]),
            patch("builtins.input", side_effect=["8", "", "n", "0"]),
            redirect_stdout(io.StringIO()),
        ):
            start.menu()
        (folder,) = list((self.root / "reports").iterdir())
        self.assertEqual(json.loads((folder / "audit.json").read_bytes())["counts"]["short"], 3)
        self.assertEqual(extract((folder / "index.html").read_text("utf8"))["public"], False)

    def test_portable_cancel_or_unnamed_decline_creates_nothing(self):
        with (
            patch.object(start, "LOCAL", self.root),
            patch.object(
                start,
                "choose",
                side_effect=[None, REFERENCE, None, EX / "pulse.json", self.archive()],
            ),
            patch("builtins.input", side_effect=["8", "8", "8", "n", "0"]),
            redirect_stdout(io.StringIO()),
        ):
            start.menu()
        self.assertFalse((self.root / "reports").exists())
