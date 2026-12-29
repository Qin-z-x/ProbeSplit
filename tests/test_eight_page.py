"""Check offline replay, code provenance, and public-only input of the 555 challenge."""

import base64
import hashlib
import json
import re
import unittest
from contextlib import redirect_stdout
from io import StringIO
from unittest.mock import patch

from probesplit import __version__
from tests.test_fab_page import Document
from tools.eight_web import LOGIC, PAGE, STATIC, UI, render
from tools.fab_samples import encode, examples
from tools.pack_windows import FILES
from windows import start


class PublicChallenge(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.raw = PAGE.read_text("utf8")
        cls.doc = Document()
        cls.doc.feed(cls.raw)
        cls.doc.close()

    def test_page_contains_only_public_board_as_input(self):
        self.assertEqual(render(), self.raw)
        self.assertIn("ProbeSplit " + __version__, self.raw)
        self.assertIn("AI 辅助", self.raw)
        self.assertIn("未实物电测", self.raw)
        self.assertNotIn("<!--", self.raw)
        script_id, one = self.doc.script[0]
        self.assertEqual(script_id, "zip")
        raw = json.loads(one)
        self.assertEqual(raw, encode({"Pulse": examples()["Pulse"]})["Pulse"])
        self.assertTrue(base64.b64decode(raw, validate=True).startswith(b"PK\x03\x04"))
        self.assertNotRegex(self.raw, r"\b(?:50|58|71)\s*/\s*102\b")

    def test_same_source_for_download_and_verification(self):
        def read(key):
            return (STATIC / key).read_text("utf8")

        self.assertEqual(len(self.doc.script), len(UI) + 2)
        self.assertEqual(self.doc.script[1], ["logic", "\n".join(map(read, LOGIC))])
        self.assertEqual(self.doc.script[2][0], "task")
        self.assertEqual([s for _, s in self.doc.script[2:]], list(map(read, UI)))
        self.assertEqual(self.doc.styles, [[None, read("eight.css")]])
        self.assertTrue(all("probesplit/static/" + key in FILES for key in LOGIC + UI))

    def test_browser_does_not_request_remote_resources(self):
        p = self.doc.policy
        for rule in (
            "default-src 'none'",
            "connect-src 'none'",
            "worker-src blob:",
            "form-action 'none'",
            "base-uri 'none'",
        ):
            self.assertIn(rule, p)
        self.assertNotRegex(p, r"unsafe-|https?:|\*")
        hashes = [
            base64.b64encode(hashlib.sha256(s.encode()).digest()).decode()
            for _, s in self.doc.script[1:] + self.doc.styles
        ]
        self.assertCountEqual(re.findall(r"'sha256-([^']+)'", p), hashes)
        for tag, fields in self.doc.attributes:
            self.assertNotIn(tag, ("form", "link", "object", "iframe", "embed"))
            self.assertFalse({"src", "srcset", "action", "formaction", "ping"} & fields.keys())
            self.assertFalse(any(k.startswith("on") for k in fields))
            if tag == "a" and fields.get("href"):
                self.assertTrue(
                    fields["href"].startswith(
                        (
                            "https://github.com/Qin-z-x/ProbeSplit",
                            "https://qin-z-x.github.io/ProbeSplit/",
                        )
                    )
                )
                self.assertEqual(set(fields["rel"].split()), {"noopener", "noreferrer"})

    def test_pasted_or_private_data_is_not_an_input(self):
        inputs = [fields for tag, fields in self.doc.attributes if tag == "input"]
        self.assertEqual([f["id"] for f in inputs], ["publicUrl"])
        self.assertIn("readonly", inputs[0])
        for _, s in self.doc.script[1:]:
            self.assertNotRegex(
                s,
                r"localStorage|sessionStorage|indexedDB|document\.cookie|XMLHttpRequest|fetch\(|WebSocket\(|sendBeacon|clipboard\.read|eval\(|\.innerHTML|insertAdjacentHTML|document\.write",
            )
        view = self.doc.script[-1][1]
        self.assertIn("bridgeWorker?.terminate()", view)
        self.assertIn("E.replayKey(", view)
        self.assertIn("physical_test: false", view)
        self.assertIn("navigator.clipboard.writeText(url)", view)
        self.assertEqual(view.count("history.replaceState("), 1)

    def test_every_control_has_a_target(self):
        ids = self.doc.ids
        self.assertEqual(len(ids), len(set(ids)))
        view = self.doc.script[-1][1]
        self.assertTrue(set(re.findall(r'\$\("(\w+)"\)', view)) <= set(ids))
        for _, attrs in self.doc.attributes:
            for field in ("for", "aria-controls", "aria-describedby"):
                if field in attrs:
                    self.assertIn(attrs[field], ids)
        for attr, values in (
            ("data-preset", ["all", "pads", "fixed"]),
            ("data-guess", ["more", "same", "less"]),
            ("data-filter", ["gained", "lost", "missed", "unsure", "every"]),
        ):
            self.assertEqual([a[attr] for _, a in self.doc.attributes if attr in a], values)
        self.assertTrue(
            {"currentScore", "preview", "ninth", "nextGroups", "figure", "choice"} <= set(ids)
        )

    def test_offline_launcher_opens_challenge(self):
        with (
            redirect_stdout(StringIO()),
            patch("os.startfile", create=True) as launched,
            patch("builtins.input", side_effect=["14", "0"]),
        ):
            start.menu()
        launched.assert_called_once_with(PAGE)
        self.assertIn("docs/eight.html", FILES)
