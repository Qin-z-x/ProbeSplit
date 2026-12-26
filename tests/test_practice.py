import tempfile
import unittest
from dataclasses import replace
from pathlib import Path
from unittest.mock import patch

from probesplit import ProbeError
from probesplit.board import load, read_json
from probesplit.cam_input import Mark
from tools.check_practice import (
    EVIDENCE,
    EX,
    PROJECT,
    SAVED,
    contact_id,
    lettering,
    matrix,
    read_sheet,
    registered_lands,
    run,
    score,
)
from tools.make_coupon import create
from tools.practice import NAME, design


class PracticeTests(unittest.TestCase):
    def setUp(self):
        self.art, self.silk, _ = read_sheet(SAVED)
        self.contacts = {contact_id(p): p for p in self.art.pins}

    def test_rebuild_complete_native_folder(self):
        stamp = read_json(PROJECT)["profile"]["pcbs"].values()
        stamp = next(iter(stamp))["updateTime"]
        with (
            tempfile.TemporaryDirectory() as root,
            patch("tools.make_coupon.time.time", return_value=stamp / 1000),
        ):
            other = create(Path(root) / NAME, design())
            for original in PROJECT.parent.rglob("*"):
                if not original.is_file():
                    continue
                rebuilt = other.parent / original.relative_to(PROJECT.parent)
                if original == PROJECT:
                    date_fields = {"created_at", "updated_at"}
                    for key, value in read_json(PROJECT).items():
                        if key not in date_fields:
                            self.assertEqual(read_json(rebuilt)[key], value)
                else:
                    self.assertEqual(original.read_bytes(), rebuilt.read_bytes())
            with self.assertRaises(FileExistsError):
                create(other.parent, design())

    def test_all_zones_and_control_pairs(self):
        out = run()
        self.assertFalse(out["physical_test"])
        self.assertEqual(out, read_json(EVIDENCE / "practice.json"))
        self.assertEqual(
            out["summary"],
            {
                "contacts": 76,
                "groups": 27,
                "diagnostic_contacts": 56,
                "all_pairs": 2850,
                "closed": 86,
                "between_zones_open": 2702,
                "diagnostic_pairs": 80,
                "contact_checks": 20,
            },
        )
        self.assertEqual(
            [z["vector"] for z in out["zones"]],
            [
                "111",
                "010",
                "000",
                "001",
                "1",
                "1",
                "1",
                "0",
                "111111",
                "100001",
                "100001",
                "100001",
                "1111111111",
                "1000000111",
                "1001001100",
                "1001001100",
            ],
        )

    def test_no_connection_through_adjacent_barrels_or_net_names(self):
        before = matrix(self.art)
        self.assertEqual(before["A9", "C9"], 1)
        self.assertEqual(before["A10", "C9"], 0)
        self.art.pins = {replace(p, net="same") for p in self.art.pins}
        self.assertEqual(matrix(self.art), before)
        self.art.holes = [h for h in self.art.holes if h.a != (22.479, 43.688)]
        after = matrix(self.art)
        self.assertEqual(after["A9", "C9"], 0)
        self.assertEqual(after["A13", "C13"], 1)
        with self.assertRaisesRegex(ProbeError, "钻孔"):
            registered_lands(self.art, load(EX / "practice.json"))

    def test_artificial_cross_zone_short_is_rejected(self):
        self.art.layers[1].append(
            Mark(self.contacts["B1"].xy, self.contacts["A2"].xy, 0.3048, 0.3048, "line")
        )
        bits = matrix(self.art)
        self.assertEqual(bits["A2", "B1"], 1)
        with self.assertRaisesRegex(ProbeError, "不同练习区连通"):
            score(bits, self.contacts)

    def test_mask_and_silk_errors_cannot_pass(self):
        window = self.art.masks[1].pop()
        with self.assertRaisesRegex(ProbeError, "开窗"):
            registered_lands(self.art, load(EX / "practice.json"))
        for p in (window.a, (-2, 30)):
            mark = Mark(p, (p[0] + 0.1, p[1]), 0.1524, 0.1524, "line")
            with self.assertRaisesRegex(ProbeError, "丝印"):
                lettering(self.silk[1] + [mark], [window])
