"""Offline regression checks for native controls and the single-file comparison."""

from __future__ import annotations

import base64
import hashlib
import io
import json
import re
import shutil
import subprocess
import tempfile
import unittest
import zipfile
from itertools import combinations
from pathlib import Path

from probesplit import ProbeError, __version__
from probesplit.board import read_json
from probesplit.bridge import digest
from probesplit.web_assets import csp
from tests.test_fab_page import Document
from tools.fab_samples import MEMBERS
from tools.ipc_samples import BASE, DEMO, SOURCE, VARIANTS, inputs, source_file, write_samples
from tools.ipc_variants import divided, exchanged, renamed
from tools.ipc_web import CORE, PAGE, ROOT, SCRIPTS, asset, render
from tools.make_coupon import ORIGINAL, create


def pairs(drawing):
    return {frozenset((a[0], b[0])) for a, b in combinations(drawing.pads, 2) if a[1] == b[1]}


class Controls(unittest.TestCase):
    def test_layout_and_witnesses(self):
        old = pairs(ORIGINAL)
        self.assertEqual(len(old), 10)
        for sample in (exchanged(), renamed(), divided()):
            self.assertEqual(
                [(r, *p) for r, _, *p in sample.pads], [(r, *p) for r, _, *p in ORIGINAL.pads]
            )
            self.assertEqual(sample.size, ORIGINAL.size)
        self.assertEqual(old, pairs(renamed()))
        self.assertTrue(set(renamed().nets).isdisjoint(ORIGINAL.nets))
        new = pairs(exchanged())
        self.assertEqual(len(old - new), 5)
        self.assertEqual(len(new - old), 5)
        self.assertNotIn(frozenset(["B1", "A2"]), new | old)
        self.assertIn(frozenset(["B1", "C1"]), old - new)
        self.assertIn(frozenset(["A2", "C1"]), new - old)

    def test_divided_two_optima(self):
        delta = pairs(ORIGINAL) ^ pairs(divided())
        self.assertEqual(len(delta), 4)
        possible = [
            set(s)
            for s in combinations((p[0] for p in ORIGINAL.pads), 2)
            if all(e.intersection(s) for e in delta)
        ]
        self.assertCountEqual(possible, [{"A2", "B2"}, {"C2", "D2"}])

    def test_sources_and_editor_readback(self):
        index = read_json(SOURCE / "origin.json")["projects"]
        for drawing in (exchanged(), renamed(), divided()):
            tag = drawing.name
            meta = index[tag]
            self.assertEqual(digest(SOURCE / tag / (tag + ".eprj3")), meta["project_sha256"])
            self.assertEqual(
                {p["ref"]: p["net"] for p in meta["schematic_pins"]},
                {k: v for k, v, *_ in drawing.pads},
            )
            self.assertEqual((meta["drc"], meta["schDrc"], meta["unconnected"]), (0, 0, 0))
            self.assertEqual(set(meta["members"]), set(MEMBERS))
            with tempfile.TemporaryDirectory() as d:
                dest = Path(d) / tag
                self.assertTrue(create(dest, drawing).is_file())
                with self.assertRaises(FileExistsError):
                    create(dest, drawing)

    def test_bounded_reproduction_export(self):
        with tempfile.TemporaryDirectory() as d:
            dest = Path(d) / "复算 输入"
            self.assertEqual(write_samples(dest), {"ipc": 6, "zips": 22})
            with self.assertRaises(FileExistsError):
                write_samples(dest)
            self.assertEqual(len(list(dest.iterdir())), 28)
            for f in dest.glob("*.zip"):
                with zipfile.ZipFile(f) as z:
                    self.assertEqual(set(z.namelist()), set(MEMBERS))
                    self.assertIsNone(z.testzip())

    def test_identity_changes_are_refused(self):
        with self.assertRaises(ProbeError):
            source_file(SOURCE / "SplitLab.356a", "0" * 64)


class Page(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.html = PAGE.read_text("utf8")
        cls.doc = Document()
        cls.doc.feed(cls.html)
        cls.doc.close()

    def test_byte_stable(self):
        self.assertEqual(self.html, render())
        self.assertIn("ProbeSplit " + __version__, self.html)
        self.assertIn("未做实物电测", self.html)
        self.assertIn("AI 辅助", self.html)
        self.assertEqual(len(set(self.doc.ids)), len(self.doc.ids))
        self.assertNotIn("<!--", self.html)

    def test_csp_and_no_remote_inputs(self):
        self.assertIn("connect-src 'none'", self.doc.policy)
        self.assertIn("form-action 'none'", self.doc.policy)
        self.assertIn("worker-src blob:", self.doc.policy)
        self.assertNotIn("unsafe-", self.doc.policy)
        for kind, attrs in self.doc.attributes:
            if kind == "a":
                self.assertIn("noreferrer", attrs["rel"])
                self.assertTrue(attrs["href"].startswith("https://"))
            self.assertNotIn("src", attrs)
            self.assertFalse([s for s in attrs if s.startswith("on")])
        logic = "\n".join(asset(k) for k in CORE)
        scripts = [logic, *map(asset, SCRIPTS.values())]
        self.assertEqual(
            [text for key, text in self.doc.script if key not in ("samples", "task")], scripts
        )
        self.assertEqual(dict(self.doc.script)["task"], asset("ipc-worker.js"))
        for content in scripts + [self.doc.styles[0][1]]:
            self.assertIn(csp(content), self.doc.policy)

    def test_sample_bytes_no_answers(self):
        witness = json.loads(dict(self.doc.script)["samples"])
        self.assertEqual(set(witness), {"zips", "examples", "ipc"})
        self.assertEqual(witness["examples"], {k: list(v) for k, v in DEMO.items()})
        self.assertEqual(set(witness["ipc"]), set(BASE + VARIANTS))
        self.assertEqual(set(witness["zips"]), {v[1] for v in DEMO.values()})
        native, archives = inputs()
        for tag, v in witness["ipc"].items():
            self.assertEqual(base64.b64decode(v, validate=True), native[tag])
        for tag, v in witness["zips"].items():
            data = base64.b64decode(v, validate=True)
            self.assertEqual(data, archives[tag])
            with zipfile.ZipFile(io.BytesIO(data)) as z:
                self.assertEqual(set(z.namelist()), set(MEMBERS))
        options = [attrs["value"] for k, attrs in self.doc.attributes if k == "option"]
        self.assertCountEqual(options, DEMO.keys())

    def test_no_dynamic_markup_or_local_storage(self):
        for name in [*SCRIPTS.values(), "ipc-worker.js"]:
            js = asset(name)
            self.assertNotRegex(
                js,
                r"(?i)\b(innerHTML|outerHTML|eval|localStorage|sessionStorage|indexedDB|sendBeacon|fetch|XMLHttpRequest)\b",
            )
            for x in re.findall(r'\$\("([\w-]+)"\)', js):
                self.assertIn(x, self.doc.ids)
        self.assertEqual(
            sum(
                tag == "input" and attrs.get("type") == "file" for tag, attrs in self.doc.attributes
            ),
            3,
        )

    def test_replay_scope(self):
        data = read_json(ROOT / "evidence/ipc.json")
        self.assertIs(data["physical_test"], False)
        summary = data["summary"]
        self.assertEqual(summary["native"]["comparisons"], 78)
        self.assertEqual(summary["synthetic_flying_table"]["comparisons"], 4)
        self.assertEqual(summary["review"]["exhaustive_boards"], 44168)
        self.assertEqual(len(data["runs"]), 82)


@unittest.skipUnless(shutil.which("node"), "Node.js is optional")
class Command(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.TemporaryDirectory()
        cls.addClassCleanup(cls.tmp.cleanup)
        cls.directory = Path(cls.tmp.name) / "只读 input"
        write_samples(cls.directory)

    def cli(self, *args, code=0):
        command = [
            "node",
            "tools/ipc_cli.cjs",
            *(str(self.directory / a) if not a.startswith("--") else a for a in args),
        ]
        p = subprocess.run(
            command, cwd=ROOT, capture_output=True, encoding="utf8", timeout=30, check=False
        )
        self.assertEqual(p.returncode, code, p.stderr[:150])
        self.assertNotIn(str(self.directory), p.stderr + p.stdout)
        return p.stderr + p.stdout

    def test_swap_and_tie(self):
        for name, tied in [("SplitLabSwap", False), ("SplitLabFork", True)]:
            result = json.loads(self.cli("SplitLab.356a", name + ".zip", "--json", code=1))
            self.assertEqual(result["scope"], "file-only")
            self.assertIs(result["requires_review"], True)
            self.assertEqual(result["review"]["minimum"], 2)
            self.assertEqual(bool(result["review"]["other"]), tied)
            self.assertEqual(
                result["source_sha256"]["zip"],
                hashlib.sha256((self.directory / (name + ".zip")).read_bytes()).hexdigest(),
            )

    def test_names_only(self):
        output = self.cli("SplitLab.356a", "SplitLabNames.zip")
        self.assertIn("标签不同 9 处", output)

    def test_missing_copper_changes_when_reference_available(self):
        args = ["SplitLab.356a", "148-K05.zip"]
        pair = json.loads(self.cli(*args, "--json"))
        self.assertEqual(pair["status"], "agree")
        self.assertIs(pair["requires_review"], False)
        self.assertIsNone(pair["artwork"])
        three = json.loads(self.cli(*args, "--reference", "148-K01.zip", "--json", code=1))
        self.assertEqual(three["status"], "agree")
        self.assertIs(three["requires_review"], True)
        self.assertTrue(three["artwork"]["removed"])
        evidence = self.cli("SplitLab.356a", "148-K05.zip", "--reference", "148-K01.zip", code=1)
        self.assertIn("14.224, 4.826", evidence)
        self.assertIn("顶面少铜", evidence)
        self.assertIn(
            "相同", self.cli("SplitLab.356a", "148-K01.zip", "--reference", "148-K01.zip", code=2)
        )

    def test_unconfirmed_isolation(self):
        self.assertIn("N/C", self.cli("Pulse.356a", "Pulse.zip", code=2))
        self.assertIn("12 处", self.cli("Pulse.356a", "Pulse.zip", "--isolate-nc"))

    def test_invalid_inputs(self):
        for a, b in [
            ("SplitLab.356a", "absent.zip"),
            ("Pulse.356a", "Practice.zip"),
            ("Pulse.zip", "Pulse.356a"),
            ("SplitLab.356a", "bad.zip"),
        ]:
            self.assertIn("无法核对", self.cli(a, b, code=2))
        self.assertIn("node", self.cli("--help"))
