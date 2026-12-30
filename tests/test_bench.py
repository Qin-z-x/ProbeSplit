"""Project-bound worksheet, real stored export bytes, no editor or user data needed."""

from __future__ import annotations

import base64
import hashlib
import json
import shutil
import subprocess
import tempfile
import unittest
from contextlib import redirect_stdout
from copy import deepcopy
from io import StringIO
from pathlib import Path
from unittest.mock import patch

from probesplit import ProbeError, bench
from probesplit.__main__ import main
from probesplit.board import load
from probesplit.bridge import digest
from probesplit.cam_input import MASK_NAMES
from probesplit.web_assets import pack
from tests.test_fab_page import Document
from tools.contact_samples import contents
from tools.pack_windows import FILES, ROOT
from windows import start

BASE = ROOT / "examples"
PROJECT = BASE / "SplitLab" / "SplitLab.eprj3"


class ProjectBench(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.master = load(BASE / "client148/board.json")
        cls.layers = contents("148-K01")
        cls.pulse = load(BASE / "pulse.json")

    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.folder = Path(tmp.name).resolve()
        self.target = self.folder / "result.html"
        self.scratch = self.folder / "scratch"
        self.archive = self.folder / "export.zip"
        self.board = deepcopy(self.master)
        self.files = dict(self.layers)

    def write(self):
        self.archive.write_bytes(pack(self.files))

    def review(self):
        self.write()
        return bench._review(self.board, self.archive)

    def edit(self, name, old, new):
        data = self.files[name]
        self.assertIn(old, data)
        self.files[name] = data.replace(old, new)

    def fake(self, project, cli, scratch, *, output_cam):
        self.assertEqual((project, cli, scratch), (PROJECT, "editor", self.scratch))
        self.assertTrue(output_cam.resolve().is_relative_to(self.scratch))
        self.assertFalse(output_cam.exists())
        output_cam.write_bytes(pack(self.files))
        return self.board

    def run_fake(self, **kwargs):
        with patch.object(bench, "capture", side_effect=self.fake):
            return bench.generate(PROJECT, self.target, "editor", self.scratch, **kwargs)

    def test_cli_produces_one_new_private_page_from_matching_export(self):
        self.assertEqual(digest(PROJECT), self.master["source"]["project_sha256"])
        with (
            patch.object(bench, "capture", side_effect=self.fake),
            redirect_stdout(StringIO()) as output,
        ):
            result = main(
                [
                    "bench",
                    str(PROJECT),
                    "--cli",
                    "editor",
                    "--scratch",
                    str(self.scratch),
                    "-o",
                    str(self.target),
                ]
            )
        self.assertEqual(result, 0)
        self.assertIn("36 对端点", output.getvalue())
        self.assertEqual(list(self.scratch.iterdir()), [])
        html = self.target.read_text("utf8")
        doc = Document()
        doc.feed(html)
        doc.close()
        self.assertIn("connect-src 'none'", doc.policy)
        self.assertIn("form-action 'none'", doc.policy)
        self.assertIn("请勿公开", html)
        for tag, attrs in doc.attributes:
            self.assertFalse({"src", "srcset", "action"} & attrs.keys())
            if "href" in attrs:
                self.assertTrue(attrs["href"].startswith("#"))
        for name in (str(self.folder), str(PROJECT), str(ROOT), PROJECT.name):
            self.assertNotIn(name, html)
        data = json.loads(doc.script[0][1])
        self.assertEqual(set(data), {"capture", "packet"})
        receipt = data["capture"]
        bundle = base64.b64decode(data["packet"], validate=True)
        self.assertEqual(receipt["packet"], hashlib.sha256(bundle).hexdigest())
        self.assertEqual(receipt["project"], digest(PROJECT))
        self.assertEqual(receipt["grid_um"], [10, 20])
        self.assertEqual(receipt["masks"], 9)
        self.assertEqual(receipt["counts"]["both_connected"], 10)
        self.assertEqual(receipt["counts"]["both_separate"], 26)
        self.assertFalse(receipt["physical_test"])

    def test_never_overwrite_or_work_inside_source(self):
        self.target.write_text("keep", "utf8")
        with patch.object(bench, "capture") as run:
            for dest, where in [
                (self.target, None),
                (self.folder / "bad.json", None),
                (PROJECT.parent / "inside.html", None),
                (self.folder / "new.html", PROJECT.parent / "tmp"),
            ]:
                with self.subTest(dest=dest), self.assertRaises(ProbeError):
                    bench.generate(PROJECT, dest, scratch=where)
            run.assert_not_called()
        self.assertEqual(self.target.read_text("utf8"), "keep")

    def test_capture_must_belong_to_chosen_project(self):
        self.board["source"]["project_sha256"] = "f" * 64
        with self.assertRaisesRegex(ProbeError, "原件"):
            self.run_fake()
        self.assertFalse(self.target.exists())

    def test_changed_original_discards_completed_output(self):
        before = digest(PROJECT)
        with (
            patch.object(bench, "digest", side_effect=[before, "0" * 64]),
            self.assertRaisesRegex(ProbeError, "原始工程改变"),
        ):
            self.run_fake()
        self.assertFalse(self.target.exists())

    def test_invalid_snapshot_and_header_are_refused(self):
        self.board["checks"]["drc"] = 1
        with self.assertRaisesRegex(ProbeError, "整洁"):
            self.review()
        self.board["checks"]["drc"] = 0
        self.edit(bench.FRAME, b"v4.1.148", b"v4.1.140")
        with self.assertRaisesRegex(ProbeError, "版本"):
            self.review()
        self.files = dict(self.layers)
        self.edit(bench.FRAME, b"18:41:46", b"29:99:99")
        with self.assertRaisesRegex(ProbeError, "时间"):
            self.review()

    def test_frame_translated_and_window_displaced_are_refused(self):
        self.edit(bench.FRAME, b"X6096000", b"X6096600")
        with self.assertRaisesRegex(ProbeError, "板框"):
            self.review()
        self.files = dict(self.layers)
        self.edit(MASK_NAMES[0], b"X3378200Y2667000", b"X3378800Y2667000")
        with self.assertRaisesRegex(ProbeError, "开窗"):
            self.review()

    def test_mismatched_copper_never_becomes_a_reference(self):
        self.files = contents("148-K04")
        with self.assertRaises(ProbeError):
            self.review()

    def test_no_pitch_retry_after_inconclusive_audit(self):
        with (
            patch.object(bench, "audit", side_effect=ProbeError("网格分歧")) as audit,
            self.assertRaisesRegex(ProbeError, "网格分歧"),
        ):
            self.review()
        self.assertEqual(audit.call_count, 1)
        self.assertEqual(audit.call_args.kwargs["fine_um"], 10)
        with (
            patch.object(bench.Grid, "bounds", return_value=None),
            patch.object(bench, "audit") as audit,
            self.assertRaisesRegex(ProbeError, "上限"),
        ):
            self.review()
        audit.assert_not_called()

    def test_unnamed_pin_requires_a_deliberate_decision(self):
        self.board = deepcopy(self.pulse)
        self.files = contents("Pulse")
        requested = []
        # Use the Pulse project's own recorded hash at the mocked I/O boundary.
        with patch.object(bench, "digest", return_value=self.board["source"]["project_sha256"]):
            with self.assertRaisesRegex(ProbeError, "未命名"):
                self.run_fake()
            with self.assertRaisesRegex(ProbeError, "未确认"):
                self.run_fake(confirm_unnamed=lambda labels: requested.extend(labels))
            self.assertFalse(self.target.exists())
            self.assertEqual(requested, ["U2.7"])
            ok = self.run_fake(confirm_unnamed=lambda labels: labels == requested)
        self.assertEqual((ok["isolated"], ok["counts"]["pairs"], ok["masks"]), (1, 1770, 68))

    def test_packet_mutation_is_refused_before_render(self):
        rec, payload = self.review()
        with self.assertRaisesRegex(ProbeError, "复算包"):
            bench._page(rec, payload + b"?")

    @unittest.skipUnless(shutil.which("node"), "requires Node.js")
    def test_explicit_mixed_seconds_fixture_is_kept_intact_only_for_bound_view(self):
        # Synthetic edge case only. Never change any archived native file.
        self.edit(MASK_NAMES[0], b"18:41:46", b"18:41:47")
        rec = self.run_fake()
        self.assertEqual(len(set(rec["times"].values())), 2)
        self.assertEqual(rec["archive"], hashlib.sha256(pack(self.files)).hexdigest())
        result = subprocess.run(
            ["node", "tools/check_bench.cjs", str(self.target)],
            check=False,
            cwd=ROOT,
            capture_output=True,
            timeout=60,
        )
        self.assertEqual(result.returncode, 0, result.stderr.decode("utf8", "replace"))
        self.assertEqual(
            json.loads(result.stdout), {"pairs": 36, "windows": 9, "mixed": True, "isolated": 0}
        )

    def test_menu_selects_bound_view_or_cancels_without_opening(self):
        self.assertIn("probesplit/bench.py", FILES)
        with (
            patch.object(start, "choose", side_effect=[None, PROJECT, PROJECT]),
            patch.object(start, "local_cli", side_effect=[None, "editor"]),
            patch.object(start, "project_contact", return_value=self.target) as run,
            patch.object(start.os, "startfile", create=True) as launch,
            patch("builtins.input", side_effect=["17", "17", "17", "", "18", "0"]),
            redirect_stdout(StringIO()),
        ):
            start.menu()
        run.assert_called_once_with(PROJECT, "editor")
        self.assertEqual(
            [c.args[0] for c in launch.call_args_list], [self.target, ROOT / "docs/blind.html"]
        )
        self.assertIn("docs/blind.html", FILES)
