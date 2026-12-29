"""Test the actual no-install file, public route boundaries and Windows menu."""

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
from tools.fab_samples import encode, examples
from tools.pack_windows import FILES
from tools.zipopen_web import LOGIC, PAGE, STATIC, UI, render
from windows import start


class WorkbenchPage(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.text = PAGE.read_text("utf8")
        cls.doc = Document()
        cls.doc.feed(cls.text)
        cls.doc.close()

    def test_rebuild_from_public_zips_without_static_answers(self):
        self.assertEqual(render(), self.text)
        self.assertIn("ProbeSplit " + __version__, self.text)
        self.assertEqual(self.doc.script[0][0], "zips")
        raw = json.loads(self.doc.script[0][1])
        self.assertEqual(raw, encode(examples()))
        self.assertEqual(len(raw), 11)
        for data in raw.values():
            self.assertTrue(base64.b64decode(data, validate=True).startswith(b"PK\x03\x04"))
        self.assertNotIn("279.4", self.text)
        self.assertNotIn("9.2072", self.text)
        self.assertNotIn("<!--", self.text)
        self.assertIn("AI 辅助", self.text)
        self.assertIn("未实物电测", self.text)

    def test_published_code_matches_verified_sources(self):
        def asset(fn):
            return (STATIC / fn).read_text("utf8")

        self.assertEqual(self.doc.script[1], ["logic", "\n".join(map(asset, LOGIC))])
        self.assertEqual(self.doc.script[2][0], "job")
        self.assertEqual([s for _, s in self.doc.script[2:]], list(map(asset, UI)))
        self.assertEqual(self.doc.styles, [[None, asset("zipopen.css")]])
        for f in LOGIC + UI + ["zipopen.html", "zipopen.css"]:
            self.assertIn("probesplit/static/" + f, FILES)

    def test_no_transmission_or_markup_interpolation(self):
        for policy in [
            "default-src 'none'",
            "connect-src 'none'",
            "worker-src blob:",
            "base-uri 'none'",
            "form-action 'none'",
        ]:
            self.assertIn(policy, self.doc.policy)
        self.assertNotIn("unsafe-", self.doc.policy)
        for _, text in self.doc.script[1:] + self.doc.styles:
            sig = base64.b64encode(hashlib.sha256(text.encode()).digest()).decode()
            self.assertIn("'sha256-" + sig + "'", self.doc.policy)
        for _, script in self.doc.script[1:]:
            self.assertNotRegex(
                script,
                r"localStorage|sessionStorage|indexedDB|document\.cookie|XMLHttpRequest|fetch\(|WebSocket\(|sendBeacon|clipboard\.|eval\(|\.innerHTML|insertAdjacentHTML|document\.write",
            )
        for tag, attrs in self.doc.attributes:
            self.assertFalse({"action", "src", "srcset", "style"} & attrs.keys())
            self.assertFalse(any(a.startswith("on") for a in attrs))
            href = attrs.get("href", "")
            if tag == "a" and not href.startswith("#"):
                self.assertIn("noopener", attrs["rel"])
                self.assertIn("noreferrer", attrs["rel"])
                self.assertTrue(
                    not href
                    or href.startswith(
                        (
                            "https://github.com/Qin-z-x/ProbeSplit/",
                            "https://qin-z-x.github.io/ProbeSplit/",
                        )
                    )
                )

    def test_file_lifetime_and_public_links(self):
        inputs = [
            fields
            for tag, fields in self.doc.attributes
            if tag == "input" and fields.get("type") == "file"
        ]
        self.assertEqual([f["id"] for f in inputs], ["basis", "second", "log"])
        self.assertTrue(all(f.get("autocomplete") == "off" for f in inputs))
        ui = self.doc.script[-1][1]
        for feature in [
            "worker?.terminate()",
            "URL.revokeObjectURL",
            '"pagehide"',
            "clearFiles()",
            "clearData()",
            "setPublicHash(null)",
            'show("feedback", !v)',
            'show("swap", on)',
        ]:
            self.assertIn(feature, ui)
        self.assertEqual(ui.count("history.replaceState("), 1)
        self.assertNotIn("location.search", ui)
        self.assertNotIn("file.name +", ui)
        self.assertNotIn("localStorage", ui)

    def test_ids_labels_refer_to_actual_controls(self):
        ids = self.doc.ids
        self.assertEqual(len(ids), len(set(ids)))
        ui = self.doc.script[-1][1]
        self.assertTrue(set(re.findall(r'(?:\$|msg|blank|show|toggle)\("(\w+)"', ui)) <= set(ids))
        for _, attrs in self.doc.attributes:
            for field in ("aria-labelledby", "aria-controls", "for"):
                if field in attrs:
                    self.assertIn(attrs[field], ids)
        self.assertTrue(
            {"circuit", "witness", "history", "recheck", "trade", "item", "scope", "comparePlans"}
            <= set(ids)
        )

    def test_windows_user_can_start_without_network(self):
        with (
            redirect_stdout(StringIO()),
            patch("os.startfile", create=True) as launched,
            patch("builtins.input", side_effect=["15", "0"]),
        ):
            start.menu()
        launched.assert_called_once_with(PAGE)
        self.assertIn("docs/open.html", FILES)
