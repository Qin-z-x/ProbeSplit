"""The no-install inspector must remain a single, reproducible offline document."""

import base64
import hashlib
import json
import re
import unittest
from contextlib import redirect_stdout
from html.parser import HTMLParser
from io import StringIO
from unittest.mock import patch

from probesplit import __version__
from tools.fab_samples import encode, examples
from tools.fab_web import CORE, PAGE, STATIC, render
from windows import start


class Document(HTMLParser):
    def __init__(self):
        super().__init__()
        self.ids = []
        self.attributes = []
        self.script = []
        self.styles = []
        self.capture = None
        self.options = []
        self.in_samples = False
        self.policy = ""

    def handle_starttag(self, tag, attrs):
        fields = dict(attrs)
        self.attributes.append((tag, fields))
        if "id" in fields:
            self.ids.append(fields["id"])
        if tag == "meta" and fields.get("http-equiv") == "Content-Security-Policy":
            self.policy = fields["content"]
        if tag == "script":
            self.script.append([fields.get("id"), ""])
            self.capture = self.script[-1]
        elif tag == "style":
            self.styles.append([None, ""])
            self.capture = self.styles[-1]
        if tag == "select" and fields.get("id") == "sample":
            self.in_samples = True
        if self.in_samples and tag == "option":
            self.options.append(fields["value"])

    def handle_data(self, data):
        if self.capture is not None:
            self.capture[1] += data

    def handle_endtag(self, tag):
        if tag in ("script", "style"):
            self.capture = None
        if tag == "select":
            self.in_samples = False


class FabricationPage(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.raw = PAGE.read_text("utf8")
        cls.doc = Document()
        cls.doc.feed(cls.raw)
        cls.doc.close()

    def test_provenance_and_reproducible_page(self):
        self.assertEqual(render(), self.raw)
        self.assertIn("ProbeSplit " + __version__, self.raw)
        self.assertIn("AI 辅助", self.raw)
        self.assertIn("未实测", self.raw)
        self.assertIn("未识别", self.raw)
        self.assertNotIn("<!--", self.raw)

    def test_windows_menu_can_open_page_without_a_private_file(self):
        with (
            redirect_stdout(StringIO()),
            patch("os.startfile", create=True) as launched,
            patch("builtins.input", side_effect=["13", "0"]),
        ):
            start.menu()
        launched.assert_called_once_with(PAGE)

    def test_every_selectable_sample_is_a_real_zip(self):
        script_id, data = self.doc.script[0]
        self.assertEqual(script_id, "zips")
        packed = json.loads(data)
        self.assertEqual(packed, encode(examples()))
        self.assertCountEqual(self.doc.options, list(packed))
        self.assertEqual(len(packed), 11)
        self.assertTrue(
            all(base64.b64decode(value).startswith(b"PK\x03\x04") for value in packed.values())
        )

    def test_page_contains_exact_logic_and_worker(self):
        script = self.doc.script
        self.assertEqual(len(script), 7)

        def read(name):
            return (STATIC / name).read_text("utf8")

        self.assertEqual(script[1], ["logic", "\n".join(map(read, CORE))])
        self.assertEqual(script[2], ["task", read("fab-worker.js")])
        self.assertEqual(script[3], [None, read("fab-map.js")])
        self.assertEqual(script[4], [None, read("fab-gap-map.js")])
        self.assertEqual(script[5], [None, read("fab-gap-view.js")])
        self.assertEqual(script[6], [None, read("fab-view.js")])

    def test_csp_only_authorizes_the_embedded_code(self):
        p = self.doc.policy
        for rule in [
            "default-src 'none'",
            "connect-src 'none'",
            "form-action 'none'",
            "base-uri 'none'",
            "worker-src blob:",
        ]:
            self.assertIn(rule, p)
        for unexpected in ["unsafe-inline", "unsafe-eval", "https:", "http:", " *"]:
            self.assertNotIn(unexpected, p)
        expected = []
        for _, s in self.doc.script[1:] + self.doc.styles:
            expected.append(base64.b64encode(hashlib.sha256(s.encode("utf8")).digest()).decode())
        self.assertCountEqual(re.findall(r"'sha256-([^']+)'", p), expected)

    def test_no_external_resources_or_submission_elements(self):
        inputs = []
        for name, fields in self.doc.attributes:
            self.assertNotIn(name, ("iframe", "object", "form", "embed", "link"))
            self.assertFalse({"src", "srcset", "action", "ping", "formaction"} & fields.keys())
            self.assertFalse(any(k.startswith("on") for k in fields))
            if name == "a" and fields.get("href"):
                self.assertTrue(
                    fields["href"].startswith(
                        (
                            "https://github.com/Qin-z-x/ProbeSplit/",
                            "https://qin-z-x.github.io/ProbeSplit/",
                        )
                    )
                )
                self.assertIn("noreferrer", fields["rel"])
            if name == "input" and fields.get("id") == "gapLimit":
                self.assertEqual(fields["type"], "number")
                self.assertEqual(fields["min"], "0")
                continue
            if name == "input":
                self.assertEqual(fields.get("type"), "file")
                self.assertNotIn("multiple", fields)
                inputs.append(fields["id"])
        self.assertEqual(inputs, ["userZip", "refZip"])

    def test_no_storage_remote_calls_or_dynamic_markup(self):
        for _, source in self.doc.script[1:]:
            for term in [
                "localStorage",
                "sessionStorage",
                "document.cookie",
                "indexedDB",
                "fetch(",
                "XMLHttpRequest",
                ".innerHTML",
                "insertAdjacentHTML",
                "document.write",
                "sendBeacon",
                "eval(",
                "WebSocket(",
            ]:
                self.assertNotIn(term, source)
        view = self.doc.script[-1][1]
        self.assertIn("worker?.terminate()", view)
        self.assertIn("privateMode", view)
        self.assertEqual(view.count("history.replaceState("), 1)
        self.assertNotIn("file.name +", view)

    def test_no_missing_references_or_id_collisions(self):
        ids = self.doc.ids
        self.assertEqual(len(ids), len(set(ids)))
        script = self.doc.script[-2][1] + "\n" + self.doc.script[-1][1]
        self.assertTrue(set(re.findall(r'\$\("(\w+)"\)', script)) <= set(ids))
        for tag, fields in self.doc.attributes:
            for key in ("for", "aria-controls"):
                if key in fields:
                    self.assertIn(fields[key], ids)
        self.assertIn("pcb", ids)
        self.assertIn("error", ids)
