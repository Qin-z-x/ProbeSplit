"""Offline tests for the Windows launcher. No network, native client or shell needed."""

import hashlib
import io
import json
import os
import re
import shlex
import stat
import subprocess
import sys
import tempfile
import unittest
import zipfile
from contextlib import redirect_stdout
from html.parser import HTMLParser
from itertools import pairwise
from pathlib import Path, PureWindowsPath
from unittest.mock import patch
from urllib.parse import urlsplit

from tools import pack_lab, pack_windows
from windows import start


def wheel(name="lib/read.py", payload=b"# module", link=False):
    stream = io.BytesIO()
    with zipfile.ZipFile(stream, "w") as out:
        info = zipfile.ZipInfo(name)
        if link:
            info.create_system = 3
            info.external_attr = (stat.S_IFLNK | 0o777) << 16
        out.writestr(info, payload)
    return stream.getvalue()


class WindowsTests(unittest.TestCase):
    def test_replication_kit_can_import_its_tests_outside_the_source_tree(self):
        # A test that imports a helper omitted from the public ZIP can still
        # pass inside a checkout. Use just the allow-listed, freshly built kit.
        kit = self.root / "kit.zip"
        pack_lab.build(kit)
        with zipfile.ZipFile(kit) as z:
            z.extractall(self.fresh)
        probe = """
import sys, unittest
from pathlib import Path
sys.path.insert(0, str(Path.cwd()))
loader = unittest.TestLoader()
discovered = loader.discover("tests", top_level_dir=".")
if loader.errors or not discovered.countTestCases():
    raise RuntimeError(loader.errors)
"""
        loaded = subprocess.run(
            [sys.executable, "-I", "-B", "-X", "utf8", "-c", probe],
            check=False,
            cwd=self.fresh,
            capture_output=True,
            encoding="utf8",
            timeout=60,
        )
        self.assertEqual(loaded.returncode, 0, loaded.stderr)

    def test_quickstart_and_netcheck_can_run_in_the_same_directory(self):
        # K04.html and k04.html refer to the same file under normal Windows rules.
        destinations = {}
        for filename in ("README.md", "plan/netcheck.md"):
            lines = (start.ROOT / filename).read_text("utf8").splitlines()
            for line in lines:
                if not line.startswith("python -m probesplit "):
                    continue
                args = shlex.split(line)
                for key, value in pairwise(args):
                    if key in ("--html", "--save-log", "-o", "--output", "--dest"):
                        output = PureWindowsPath(value)
                        self.assertNotIn(output, destinations, line)
                        destinations[output] = filename
        self.assertIn(PureWindowsPath("K04.html"), destinations)
        self.assertIn(PureWindowsPath("sheet-K04.html"), destinations)

    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name).resolve()
        self.fresh = self.root / "展开"

    def test_windows_sample_pages_have_all_relative_assets(self):
        class References(HTMLParser):
            def __init__(self):
                super().__init__()
                self.links = []

            def handle_starttag(self, tag, attrs):
                for key, target in attrs:
                    if key in ("src", "href") and target:
                        url = urlsplit(target)
                        if not url.scheme and not url.netloc and url.path:
                            self.links.append(url.path)

        for name in pack_windows.FILES:
            if name.endswith(".html") and name.startswith("docs/"):
                parser = References()
                parser.feed((start.ROOT / name).read_text("utf8"))
                parser.close()
                for link in parser.links:
                    self.assertIn(
                        (Path(name).parent / link).as_posix(), pack_windows.FILES, (name, link)
                    )

    def test_manifest_was_pinned_before_start(self):
        entries = start.package_list()
        batch = (start.ROOT / "Start-Windows.cmd").read_text("utf-8")
        self.assertEqual(batch.count(start.LOCK), 1)
        self.assertLess(batch.index(start.LOCK), batch.index("Confirm-Archive"))
        self.assertLess(batch.index("Confirm-Archive $part"), batch.index("ExtractToDirectory"))
        self.assertLess(batch.index("Changed runtime:"), batch.index(" -I -B "))
        self.assertEqual(
            [urlsplit(x["url"]).netloc for x in entries],
            ["www.python.org", "files.pythonhosted.org", "files.pythonhosted.org"],
        )
        for row in entries:
            url = urlsplit(row["url"])
            self.assertEqual(url.scheme, "https")
            self.assertEqual(url.path.split("/")[-1], row["file"])
            self.assertTrue(re.fullmatch(r"[\w.\-]+\.(zip|whl)", row["file"]))
            self.assertRegex(row["sha256"], "^[0-9a-f]{64}$")
        self.assertEqual(sum(r["bytes"] for r in entries), 27217316)

    def test_hash_before_unpack(self):
        src = self.root / "item.whl"
        data = wheel()
        src.write_bytes(data)
        row = {"file": src.name, "bytes": len(data), "sha256": hashlib.sha256(data).hexdigest()}
        self.assertEqual(start.protected_archive(self.root, row), data)
        src.write_bytes(data[:-1])
        with self.assertRaisesRegex(ValueError, "长度"):
            start.protected_archive(self.root, row)
        src.write_bytes(data[:-1] + bytes([data[-1] ^ 1]))
        with self.assertRaisesRegex(ValueError, "摘要"):
            start.protected_archive(self.root, row)

    def test_existing_packages_are_rechecked_not_overwritten(self):
        inputs = [wheel(), wheel("data/nested/lang.txt", b"demo")]
        for _ in range(2):
            self.assertEqual(start.expand_or_match(inputs, self.fresh), 2)
        file = self.fresh / "data/nested/lang.txt"
        file.write_bytes(b"edit")
        with self.assertRaisesRegex(ValueError, "固定版"):
            start.expand_or_match(inputs, self.fresh)
        self.assertEqual(file.read_bytes(), b"edit")
        file.write_bytes(b"demo")
        (file.parent / "unlisted.py").write_bytes(b"")
        with self.assertRaisesRegex(ValueError, "额外"):
            start.expand_or_match(inputs, self.fresh)

    def test_unexpected_packaging_is_rejected(self):
        samples = [
            "../fail",
            "a/../../fail",
            r"a\..\fail",
            "/abs",
            "c:fail",
            "a//b",
            "test.data/scripts/install",
            "lib/load.PTH",
        ]
        for i, src in enumerate([wheel(n) for n in samples] + [wheel("link", link=True)]):
            with self.subTest(i=i), self.assertRaisesRegex(ValueError, "范围"):
                start.expand_or_match([src], self.root / f"test{i}")
        self.assertFalse((self.root / "fail").exists())
        with self.assertRaisesRegex(ValueError, "重复"):
            start.expand_or_match([wheel(), wheel()], self.fresh)

    def test_native_client_requires_confirmation(self):
        program = self.root / "lceda-pro.exe"
        program.write_bytes(b"")
        with (
            patch.dict(os.environ, {"JLCEDA_CLI": str(program)}),
            redirect_stdout(io.StringIO()),
            patch("builtins.input", side_effect=["", "n", " Y "]),
        ):
            self.assertIsNone(start.local_cli())
            self.assertIsNone(start.local_cli())
            self.assertEqual(start.local_cli(), str(program))
        with (
            patch.dict(os.environ, {"JLCEDA_CLI": "relative.exe", "ProgramFiles": str(self.root)}),
            patch.object(start, "choose", return_value=None),
        ):
            self.assertIsNone(start.local_cli())

    def test_file_chooser_path_runs_the_real_scan(self):
        source = self.root / "测试 板.json"
        source.write_bytes((start.ROOT / "examples/splitlab.json").read_bytes())
        with (
            patch.object(start, "LOCAL", self.root),
            patch.object(start, "choose", side_effect=[None, source]),
            patch("builtins.input", side_effect=["3", "3", "n", "0"]),
            patch.object(start, "local_cli") as native,
            patch.object(os, "startfile", create=True) as opened,
            redirect_stdout(io.StringIO()),
        ):
            start.menu()
        native.assert_not_called()
        opened.assert_not_called()
        (dest,) = (self.root / "reports").iterdir()
        inventory = json.loads((dest / "inventory.json").read_bytes())
        self.assertEqual((inventory["passed"], inventory["unavailable"]), (3, 0))
        self.assertTrue((dest / "index.html").is_file())
        self.assertFalse((dest / "gerber.zip").exists())

    def test_ipc_shortcut_never_opens_a_project(self):
        with (
            patch("builtins.input", side_effect=["19", "0"]),
            patch.object(os, "startfile", create=True) as opened,
            patch.object(start, "local_cli") as native,
            redirect_stdout(io.StringIO()),
        ):
            start.menu()
        opened.assert_called_once_with(start.ROOT / "docs" / "ipc.html")
        native.assert_not_called()

    def test_native_cancel_never_opens_the_engineering_file(self):
        with (
            patch.object(start, "LOCAL", self.root),
            patch.object(start, "local_cli", return_value=None) as ask,
            patch("builtins.input", side_effect=["4", "0"]),
            patch.object(start, "inspect_board") as run,
            redirect_stdout(io.StringIO()),
        ):
            start.menu()
        ask.assert_called_once()
        run.assert_not_called()
        self.assertFalse((self.root / "reports").exists())

    def test_portable_source_kit_is_reproducible_and_private(self):
        a, b = self.root / "one.zip", self.root / "two.zip"
        self.assertEqual(pack_windows.build(a), pack_windows.build(b))
        self.assertEqual(a.read_bytes(), b.read_bytes())
        with self.assertRaises(FileExistsError):
            pack_windows.build(a)
        with zipfile.ZipFile(a) as z:
            self.assertIsNone(z.testzip())
            self.assertEqual(set(z.namelist()), set(pack_windows.FILES))
            self.assertFalse(
                any(
                    n.endswith((".zip", ".whl", ".exe", ".pyd", ".dll", ".pyc"))
                    or n.startswith("win-local/")
                    for n in z.namelist()
                )
            )
            cmd = z.read("Start-Windows.cmd")
            self.assertTrue(cmd.isascii())
            messages = json.loads(z.read("windows/messages.json"))
            self.assertIn("输入 Y", messages["download"])
            self.assertIn("3 / 3", messages["verified"])
            self.assertEqual(cmd.count(b"\r\n"), cmd.count(b"\n"))
            self.assertIn(b"\r\n", cmd)
            self.assertTrue(z.read("examples/SplitLab/SplitLab.eprj3"))
            self.assertEqual(
                hashlib.sha256(z.read("windows/runtime.lock.json")).hexdigest(), start.LOCK
            )
