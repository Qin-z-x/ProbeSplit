"""Cross-build capture invariants, including a false 'header only' shortcut."""

import copy
import tempfile
import unittest
from pathlib import Path

from probesplit import ProbeError
from probesplit.board import read_json
from probesplit.cam_input import NAMES
from tools.compare_exports import DATA, EXPORTS, check_origin, compare, differences


class ClientTests(unittest.TestCase):
    def test_unused_aperture_only(self):
        old, new = [(d / "K04" / NAMES[0]).read_bytes() for d in (DATA, EXPORTS)]
        self.assertTrue(differences(old, new, NAMES[0]))
        for mutated in (
            new.replace(b"G54D10*", b"G54D13*"),
            new.replace(b"G54D12*", b"G54D013*"),
            new.replace(b"X457200", b"X457201"),
            new.replace(b"4.1.148", b"4.1.147"),
            new + b"\n",
        ):
            with self.assertRaises(ProbeError):
                differences(old, mutated, NAMES[0])
        a, b = (d / "K04" / NAMES[3] for d in (DATA, EXPORTS))
        self.assertFalse(differences(a.read_bytes(), b.read_bytes(), NAMES[3]))
        with self.assertRaises(ProbeError):
            differences(a.read_bytes(), b.read_bytes() + b"\n", NAMES[3])

    def test_wrong_origin_cannot_be_accepted(self):
        a, b = [read_json(d / "origin.json")["K04"] for d in (DATA, EXPORTS)]
        check_origin(a, b, a["source_preserved"])
        for key in (
            "input_sha256",
            "source_preserved",
            "removed",
            "sample",
            "members",
            "extra",
            "archive_sha256",
        ):
            with self.assertRaises(ProbeError):
                check_origin(a, {**b, key: "-"}, a["source_preserved"])
        for k in ("version", "ratlines", "drc", "vias"):
            mutated = copy.deepcopy(b)
            mutated["observed"][k] = None
            with self.assertRaises(ProbeError):
                check_origin(a, mutated, a["source_preserved"])

    def test_no_overwrite_or_missing_archive(self):
        with tempfile.TemporaryDirectory() as name:
            folder = Path(name)
            for source, preserve in (
                (None, folder / "new"),
                (folder, folder),
                (folder, folder / "new"),
            ):
                with self.assertRaises(ProbeError):
                    compare(source, preserve)
            self.assertEqual(list(folder.iterdir()), [])
