"""Test the delivered document and its offline Windows and worker entry points."""

import base64
import hashlib
import json
import re
import shutil
import subprocess
import unittest
from contextlib import redirect_stdout
from io import BytesIO, StringIO
from unittest.mock import patch
from zipfile import ZipFile

from probesplit import __version__
from probesplit.cam_input import MASK_NAMES
from tests.test_fab_page import Document
from tools.contact_samples import examples
from tools.contact_web import LOGIC, PAGE, ROOT, STATIC, UI, render
from tools.fab_samples import MEMBERS, encode
from tools.pack_windows import FILES
from windows import start


class ContactPage(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.text = PAGE.read_text("utf8")
        cls.doc = Document()
        cls.doc.feed(cls.text)
        cls.doc.close()

    def test_embedded_inputs_rebuild_without_answers(self):
        self.assertEqual(self.text, render())
        self.assertIn("v" + __version__, self.text)
        self.assertIn("AI 辅助", self.text)
        self.assertIn("未做实物电测", self.text)
        self.assertNotIn("<!--", self.text)
        key, source = self.doc.script[0]
        self.assertEqual(key, "zips")
        samples = json.loads(source)
        self.assertEqual(samples, encode(examples()))
        self.assertEqual(set(samples), {"K01", "K01M", "Practice", "Pulse"})
        for payload in samples.values():
            with ZipFile(BytesIO(base64.b64decode(payload, validate=True))) as z:
                self.assertIsNone(z.testzip())
                self.assertCountEqual(z.namelist(), MEMBERS + MASK_NAMES)
        self.assertNotIn("174994", self.text)
        self.assertNotIn("20574000", self.text)

    def test_exact_worker_and_sources(self):
        def source(file):
            return (STATIC / file).read_text("utf8")

        self.assertEqual(self.doc.script[1], ["logic", "\n".join(map(source, LOGIC))])
        self.assertEqual(self.doc.script[2][0], "job")
        self.assertEqual([s for _, s in self.doc.script[2:]], list(map(source, UI)))
        self.assertEqual(self.doc.styles, [[None, source("contact.css")]])
        for f in [*LOGIC, *UI, "contact.html", "contact.css"]:
            self.assertIn("probesplit/static/" + f, FILES)

    def test_reviewed_no_network_document(self):
        policy = self.doc.policy
        for setting in [
            "default-src 'none'",
            "base-uri 'none'",
            "connect-src 'none'",
            "form-action 'none'",
            "worker-src blob:",
        ]:
            self.assertIn(setting, policy)
        self.assertNotIn("unsafe-", policy)
        for _, code in self.doc.script[1:] + self.doc.styles:
            sig = base64.b64encode(hashlib.sha256(code.encode()).digest()).decode()
            self.assertIn("'sha256-" + sig + "'", policy)
        for _, code in self.doc.script[1:]:
            self.assertNotRegex(
                code,
                r"XMLHttpRequest|WebSocket\(|fetch\(|sendBeacon|localStorage|sessionStorage|indexedDB|document\.cookie|innerHTML|insertAdjacentHTML|document\.write|eval\(|clipboard\.",
            )
        for tag, attrs in self.doc.attributes:
            self.assertFalse({"src", "srcset", "action", "style"} & attrs.keys())
            self.assertFalse(any(k.startswith("on") for k in attrs))
            link = attrs.get("href", "")
            if tag == "a" and not link.startswith("#"):
                self.assertTrue(
                    link.startswith(
                        (
                            "https://github.com/Qin-z-x/ProbeSplit/",
                            "https://qin-z-x.github.io/ProbeSplit/",
                            "https://oshwhub.com/activities/ai-hardware-tool-ecosystem",
                        )
                    )
                )
                self.assertTrue({"noopener", "noreferrer"} <= set(attrs["rel"].split()))

    def test_tab_lifetime_and_manual_vs_simulation(self):
        fields = [a for tag, a in self.doc.attributes if tag == "input" and a.get("type") == "file"]
        self.assertEqual(
            [(f["id"], f["accept"]) for f in fields],
            [("file", ".zip"), ("notesFile", ".json,application/json")],
        )
        for field in fields:
            self.assertEqual(field.get("autocomplete"), "off")
            self.assertTrue(field.get("aria-label"))
        logic = self.doc.script[1][1]
        self.assertIn('source: config.fault === null ? "manual" : "simulation"', logic)
        self.assertIn("reference_sha256", logic)
        self.assertIn("ContactNotes.replay", self.doc.script[2][1])
        script = self.doc.script[-1][1]
        for feature in [
            'show("feedback", !v)',
            "worker?.terminate()",
            "URL.revokeObjectURL",
            'setHash("")',
            '"pagehide"',
            '"pageshow"',
            "sample: local || bound ? null : examples[scene].key",
            "pending?.terminate()",
            "reference = null",
            "target === worker",
            "draft !== pending",
            "reference.slice(0)",
            'empty("restoreStatus")',
            "新文件还未读取",
            "function promptReset",
            "if (tag === gen)",
            "clearView()",
            "localHeader()",
        ]:
            self.assertIn(feature, script)
        self.assertEqual(script.count("history.replaceState("), 1)
        self.assertNotIn("file.name", script)
        self.assertNotIn("location.search", script)

    def test_document_references_and_assistive_labels(self):
        ids = set(self.doc.ids)
        self.assertEqual(len(ids), len(self.doc.ids))
        script = self.doc.script[-1][1]
        self.assertTrue(set(re.findall(r'(?:\$|show|msg)\("(\w+)"', script)) <= ids)
        for _, attrs in self.doc.attributes:
            for field in ["aria-controls", "aria-labelledby", "for"]:
                if field in attrs:
                    self.assertIn(attrs[field], ids)
            if attrs.get("href", "").startswith("#"):
                self.assertIn(attrs["href"][1:], ids)
        self.assertTrue(
            {
                "pending",
                "file",
                "save",
                "quick",
                "next",
                "fault",
                "confirm",
                "bars",
                "orient",
                "countNote",
                "witness",
                "allpins",
                "notice",
            }
            <= ids
        )

    def test_portable_launcher_opens_offline_planner(self):
        with (
            redirect_stdout(StringIO()),
            patch("os.startfile", create=True) as launch,
            patch("builtins.input", side_effect=["16", "0"]),
        ):
            start.menu()
        launch.assert_called_once_with(PAGE)
        self.assertIn("docs/contact.html", FILES)
        self.assertIn("plan/contact.md", FILES)

    @unittest.skipUnless(shutil.which("node"), "requires Node.js")
    def test_messages_run_in_actual_worker(self):
        result = subprocess.run(
            ["node", "tools/check_contact_worker.cjs"],
            cwd=ROOT,
            stdout=subprocess.PIPE,
            check=True,
            timeout=45,
        )
        self.assertRegex(result.stdout.decode(), r"worker requests (?:[3-9]\d|\d{3,})\b")
