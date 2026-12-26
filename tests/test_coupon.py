import tempfile
import unittest
from pathlib import Path

from probesplit.benchmark import assess
from probesplit.board import load, read_json
from probesplit.bridge import digest
from probesplit.copper import Copper
from probesplit.eco import verify_revision
from probesplit.planner import Rules
from probesplit.session import study_for
from tools.make_coupon import create

BASE = Path(__file__).resolve().parents[1]


class PublicCouponTests(unittest.TestCase):
    def test_source_and_rebuild(self):
        public = BASE / "examples" / "SplitLab"
        src = public / "SplitLab.eprj3"
        snap = load(BASE / "examples" / "splitlab.json")
        self.assertEqual(digest(src), snap["source"]["project_sha256"])

        def nonheaders(path):
            return [
                s for s in path.read_bytes().splitlines() if not s.startswith(b'{"type":"DOCHEAD"')
            ]

        with tempfile.TemporaryDirectory() as root:
            generated = create(Path(root) / "SplitLab")
            for original in public.rglob("*"):
                if original.is_file() and original != src:
                    copy = generated.parent / original.relative_to(public)
                    self.assertEqual(nonheaders(original), nonheaders(copy))

    def test_all_three_networks_and_reopened_eco(self):
        b = load(BASE / "examples" / "splitlab.json")
        new = load(BASE / "examples" / "splitlab-ps1.json")
        for name, counts in (("STAR", (4, 6)), ("LINK", (6, 20)), ("LOOP", (1, 0))):
            result = assess(study_for(Copper(b, name)), b)
            self.assertEqual(
                (result["metrics"]["classes"], result["metrics"]["distinguished"]), counts
            )
        for name, net in (("pulse", "BAT"), ("splitlab", "LINK")):
            before = load(BASE / "examples" / (name + ".json"))
            after = load(BASE / "examples" / (name + "-ps1.json"))
            spec = read_json(BASE / "examples" / "bat.sites.json") if name == "pulse" else None
            verified = read_json(BASE / "evidence" / (name + "-verified.json"))
            for k, v in verify_revision(before, after, net, spec, Rules()).items():
                self.assertEqual(verified[k], v)
        self.assertEqual(len(new["pads"]), len(b["pads"]) + 1)
