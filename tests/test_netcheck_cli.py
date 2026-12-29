"""Command exits must not silently approve a partial log or a copper discrepancy."""

import io
import json
import tempfile
import unittest
from contextlib import redirect_stderr, redirect_stdout
from pathlib import Path

from probesplit.__main__ import main

EX = Path(__file__).resolve().parents[1] / "examples"
BOARD = EX / "splitlab.json"


def call(*args, board=BOARD, code=0):
    out = io.StringIO()
    with redirect_stdout(out), redirect_stderr(out):
        rc = main(["netcheck", str(board), *map(str, args)])
    if rc != code:
        raise AssertionError(f"{rc} != {code}: {out.getvalue()[:260]}")
    return out.getvalue()


class TableCLI(unittest.TestCase):
    def test_plan_and_first_lines(self):
        self.assertIn("最短固定表 9 笔", call())
        self.assertIn("23 笔", call("--one-error"))
        self.assertIn("可测的通断仍不变", call("--access", "same", code=2))
        self.assertIn("不能覆盖", call("--block", "B2.1", code=2))
        self.assertIn("未命名", call(board=EX / "pulse.json", code=2))
        self.assertIn("150 笔", call("--isolate-unnamed", board=EX / "pulse.json"))
        self.assertIn("原表", call("--one-error", "--omit", "7"))
        call("--omit", "0", code=2)
        call("--hold", "A2.1", "3", code=2)
        call("--pitch-um", "10", code=2)
        call("--min-diameter", "nan", code=2)

    def test_mixed_case_and_invisible_omission(self):
        report = json.loads(call("--artwork", EX / "cross/K04", "--json", code=1))
        self.assertEqual(report["review"]["disagreements"], [3, 7])
        self.assertEqual(report["audit"]["verdict"], "changed_connections")
        self.assertEqual(report["source"], "artwork")
        self.assertFalse(report["physical_test"])
        redundant = json.loads(call("--artwork", EX / "cross/K05", "--json", code=1))
        self.assertEqual(redundant["audit"]["verdict"], "changed_copper")
        self.assertEqual(redundant["review"]["status"], "match")
        call("--artwork", EX / "cross/K01", "--one-error")
        call("--artwork", EX / "cross/K01", "--access", "same", code=2)

    def test_manual_log_roundtrip_and_wrong_table(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "现场记录.json"
            first = json.loads(call("--read", "closed", "--save-log", path, "--json", code=3))
            other = json.loads(call("--log", path, "--json", code=3))
            self.assertEqual(first, other)
            self.assertEqual(first["review"]["status"], "partial")
            self.assertEqual(first["source"], "manual")
            call("--log", path, "--one-error", code=2)
            call("--log", path, "--access", "bottom", code=2)
            bad = Path(tmp) / "bad.json"
            bad.write_text('{"source":"manual","source":"artwork"}', encoding="utf8")
            call("--log", bad, code=2)
            bad.write_text("null", encoding="utf8")
            call("--log", bad, code=2)
            args = ["--read", "closed"] * 6 + ["--read", "open"] * 3
            self.assertIn("分组与设计相同", call(*args))
            self.assertIn("分组与设计不同", call("--read", "open", *args[2:], code=1))
            call(*args, "--read", "open", code=2)

    def test_existing_or_nested_output_paths_and_no_file_to_manual_conversion(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "out"
            other = Path(tmp) / "untouched"
            other.write_text("preserve", encoding="utf8")
            call("-o", other, code=2)
            call("--html", path, "-o", path, code=2)
            call("-o", path, "--html", path / "a.html", code=2)
            call("-o", path, "--save-log", other, "--read", "open", code=2)
            call("--artwork", EX / "cross/K01", "--save-log", path, code=2)
            call("--omit", "1", "--save-log", path, code=2)
            call("--html", path, code=2)
            call("-o", path, "--min-diameter", "-1", code=2)
            self.assertFalse(path.exists())
            self.assertEqual(other.read_text(encoding="utf8"), "preserve")
