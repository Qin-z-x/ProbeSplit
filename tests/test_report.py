import json
import re
import tempfile
import unittest
from contextlib import redirect_stdout
from io import StringIO
from pathlib import Path

from probesplit import ProbeError
from probesplit.__main__ import main
from probesplit.report import Bundle, render, write_report
from tests.shapes import star

EX = Path(__file__).resolve().parents[1] / "examples"


def payload(html):
    return json.loads(
        re.search(r'<script type="application/json" id="data">(.*?)</script>', html, re.DOTALL)[1]
    )


class BenchTests(unittest.TestCase):
    def test_embeds_data_without_active_markup(self):
        board = star()
        board["name"] = '演示 </script><b id="unexpected-element">&</b>'
        demo = Bundle()
        demo.add(board, "N", title="<!--payload-->")
        html = render(demo)
        self.assertNotIn('id="unexpected-element"', html)
        self.assertNotIn("<script src=", html)
        self.assertIn("default-src 'none'", html)
        self.assertEqual(html.count("</script>"), 6)
        self.assertEqual(html.count("const ProbeTips ="), 1)
        self.assertNotIn("const ProbeLab =", html)
        self.assertNotIn("lab", payload(html))
        self.assertEqual(payload(html)["cases"][0]["title"], "<!--payload-->")
        self.assertEqual(next(iter(payload(html)["boards"].values()))["name"], board["name"])

    def test_report_never_clobbers(self):
        b = Bundle()
        with self.assertRaises(ProbeError):
            render(b)
        b.add(star(), "N")
        with tempfile.TemporaryDirectory() as dest:
            out = Path(dest) / "probe.html"
            with self.assertRaises(ProbeError):
                write_report(out.with_suffix(".exe"), b)
            write_report(out, b)
            self.assertEqual(out.read_text(encoding="utf-8"), render(b))
            with self.assertRaises(FileExistsError):
                write_report(out, b)

    def test_report_command(self):
        with tempfile.TemporaryDirectory() as dest, redirect_stdout(StringIO()):
            out = Path(dest) / "诊断" / "profile.html"
            self.assertEqual(
                main(
                    ["report", str(EX / "splitlab.json"), "-n", "LINK", "--copper", "-o", str(out)]
                ),
                0,
            )
            model = payload(out.read_text(encoding="utf-8"))["cases"][0]
            self.assertTrue(model["trial"]["copper_match"])
            self.assertEqual(model["matrix"]["metrics"]["classes"], 6)
            self.assertEqual(model["plan"]["gain"], 1)
