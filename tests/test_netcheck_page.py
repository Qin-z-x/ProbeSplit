"""Offline reports preserve provenance, contact positions and readback boundaries."""

import io
import json
import os
import re
import tempfile
import unittest
import zipfile
from contextlib import redirect_stdout
from html.parser import HTMLParser
from pathlib import Path
from unittest.mock import patch

from probesplit import ProbeError, __version__
from probesplit.board import load, read_json
from probesplit.netcheck import make_table
from probesplit.netcheck_page import local, packet, render, write_page
from tests.shapes import fixture
from tests.test_netcheck_cli import BOARD, EX, call
from tools.netcheck_web import PAGE, PROOF, public
from windows import start


def unpack(html):
    return json.loads(
        re.search(r'<script id="nettable" type="application/json">([^<]*)</script>', html)[1]
    )


class IdCollector(HTMLParser):
    def __init__(self):
        super().__init__()
        self.names = []

    def handle_starttag(self, tag, attrs):
        for name, value in attrs:
            if name == "id":
                self.names.append(value)


class NetcheckPages(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name).resolve()
        self.page = self.root / "自用 核对.html"
        self.board = load(BOARD)

    def test_private_payload_untrusted_text_and_no_public_destinations(self):
        name = '</script><img src=x onerror=alert(1)> & "片" <!--data-->'
        self.board["name"] = name
        self.board["source"]["private"] = "not-for-distribution"
        doc = {"source": "manual", "table": make_table(self.board), "readings": ["closed"]}
        data = local(self.board, doc)
        data["annotation"] = "\u2028\u2029"
        html = render(data)
        self.assertEqual(unpack(html), data)
        self.assertFalse(data["public"])
        self.assertIsNone(data["share"])
        self.assertEqual(data["entries"][0]["table"]["name"], name)
        self.assertEqual(data["initial"], {"manual": ["closed"]})
        for text in (
            "<img src=x",
            "\u2028",
            "\u2029",
            "not-for-distribution",
            "localStorage",
            "https://",
            "<a href=",
            "<script src",
            'id="share"',
            "<!--",
        ):
            self.assertNotIn(text, html)
        self.assertEqual(html.count("</script>"), 5)
        self.assertIn("default-src 'none'", html)
        self.assertIn("connect-src 'none'", html)
        self.assertIn("noindex", html)

    def test_unique_ids_include_runtime_board_drawing(self):
        # The SVG drawing also creates a pattern named points at render time.
        # Reusing its id for the text panel left the first row on screen.
        board_js = (start.ROOT / "probesplit/static/audit-draw.js").read_text("utf8")
        dynamic = re.findall(r'\bid:\s*"([^"]+)"', board_js)
        self.assertIn("points", dynamic)
        call("--html", self.page)
        for path in [self.page, PAGE]:
            parser = IdCollector()
            parser.feed(path.read_text("utf8"))
            parser.close()
            all_ids = parser.names + dynamic
            self.assertEqual(len(set(all_ids)), len(all_ids))
            self.assertIn("contacts", parser.names)
            self.assertIn("witnesses", parser.names)

    def test_private_slot_cursor_is_on_metal_not_at_the_drill_centre(self):
        board = fixture({"A": (3, 4, 12), "B": (11, 4, 1)}, [(1, (3, 4), (11, 4))])
        pad = board["pads"][0]
        pad["shape"] = ["OVAL", 3, 2]
        pad["hole"] = ["SLOT", 2, 1]
        t = make_table(board)
        rendered = packet(board, [{"table": t, "files": {}}])
        marker = rendered["pads"][0]
        self.assertEqual(marker, ["A", *t["points"][0]["xy"], 1])
        self.assertNotEqual(marker[1:3], list(pad["xy"]))
        self.assertEqual(rendered["holes"], [[2.5, 4, 3.5, 4, 1]])
        self.assertGreater(abs(marker[2] - 4), 0.5)

    def test_source_board_and_output_must_match(self):
        original = {"source": "plan", "table": make_table(self.board)}
        self.board["name"] = "other board"
        with self.assertRaises(ProbeError):
            write_page(self.page, self.board, original)
        self.assertFalse(self.page.exists())
        call("--html", self.page)
        before = self.page.read_bytes()
        call("--html", self.page, code=2)
        self.assertEqual(self.page.read_bytes(), before)

    def test_private_reports_replay_source_and_do_not_leak_mixed_modes(self):
        for name, args, key, code in [
            ("manual", ["--read", "closed", "--read", "open"], "manual", 1),
            ("partial", ["--read", "closed"], "manual", 3),
            ("teaching", ["--one-error", "--omit", "3"], "omit", 0),
            ("K05", ["--artwork", EX / "cross/K05"], "filled", 1),
            ("blocked", ["--access", "same"], None, 2),
        ]:
            with self.subTest(name=name):
                html = self.root / (name + ".html")
                raw = json.loads(call(*args, "--html", html, "--json", code=code))
                saved = unpack(html.read_text("utf8"))
                (entry,) = saved["entries"]
                self.assertEqual(entry["table"], raw["table"])
                self.assertEqual(list(saved["initial"]), [key] if key else [])
                self.assertNotIn("https://", html.read_text("utf8"))
                if key == "manual":
                    self.assertEqual(saved["initial"][key], raw["readings"])
                if key == "omit":
                    self.assertEqual(saved["initial"][key], 3)
                if key == "filled":
                    self.assertEqual(entry["files"]["CAM"]["verdict"], "changed_copper")
                    self.assertEqual(entry["files"]["CAM"]["values"], raw["readings"])
                    self.assertTrue(saved["initial"][key])
                else:
                    self.assertFalse(entry["files"])
                if name == "blocked":
                    self.assertTrue(entry["table"]["blocked"])
                    self.assertFalse(entry["table"]["tests"])

    def test_public_page_rebuilt_and_contact_positions_match_every_row(self):
        data = public(read_json(PROOF))
        html = PAGE.read_text("utf8")
        self.assertEqual(html, render(data))
        self.assertEqual(unpack(html), data)
        self.assertEqual(data["version"], __version__)
        self.assertTrue(data["public"])
        pins = {name: (x, y, face) for name, x, y, face in data["pads"]}
        for item in data["entries"]:
            t = item["table"]
            for pair in t["tests"]:
                for i in pair:
                    p = t["points"][i]
                    self.assertEqual(pins[p["label"]], (*p["xy"], p["face"]))
        self.assertIn("#K02-9-9-r3", html)
        self.assertIn("#K02-23-23-r4", html)
        self.assertNotIn("<!--", html)

    def menu(self, files, actions):
        with (
            patch.object(start, "LOCAL", self.root),
            patch.object(start, "choose", side_effect=files),
            patch("builtins.input", side_effect=actions),
            patch.object(os, "startfile", create=True) as launch,
            patch.object(start, "local_cli") as native,
            redirect_stdout(io.StringIO()),
        ):
            start.menu()
        native.assert_not_called()
        return launch

    def test_windows_example_and_choose_private_table(self):
        launched = self.menu([None, BOARD], ["11", "12", "12", "2", "1", "n", "0"])
        launched.assert_called_once_with(start.ROOT / "docs/netcheck.html")
        (dest,) = (self.root / "reports").iterdir()
        record = read_json(dest / "netcheck.json")
        self.assertEqual(record["source"], "plan")
        self.assertEqual(len(record["table"]["tests"]), 23)
        data = unpack((dest / "index.html").read_text("utf8"))
        self.assertEqual(data["entries"][0]["table"], record["table"])
        self.assertFalse(data["public"])

    def test_windows_cancellation_isolation_and_bad_input_preserve_files(self):
        pulse = EX / "pulse.json"
        self.menu(
            [pulse, BOARD, None, BOARD, BOARD],
            ["12", "", "12", "3", "12", "x", "12", "1", "5", "0"],
        ).assert_not_called()
        self.assertFalse((self.root / "reports").exists())
        self.menu([pulse], ["12", "y", "1", "", "n", "0"]).assert_not_called()
        (dest,) = (self.root / "reports").iterdir()
        doc = read_json(dest / "netcheck.json")
        self.assertEqual(doc["table"]["isolated"], ["U2.7"])
        self.assertEqual(len(doc["table"]["tests"]), 150)

    def test_windows_zip_retains_independent_copper_result(self):
        archive = self.root / "独立 制版.zip"
        with zipfile.ZipFile(archive, "x") as out:
            for path in (EX / "cross/K05").iterdir():
                out.write(path, path.name)
        self.menu([BOARD, archive], ["12", "4", "1", "n", "0"]).assert_not_called()
        (dest,) = (self.root / "reports").iterdir()
        doc = read_json(dest / "netcheck.json")
        self.assertEqual(doc["source"], "artwork")
        self.assertEqual(doc["review"]["status"], "match")
        self.assertEqual(doc["audit"]["verdict"], "changed_copper")
        self.assertEqual(len(doc["readings"]), 23)
        self.assertFalse(doc["physical_test"])
