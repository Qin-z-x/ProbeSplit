import hashlib
import random
import tempfile
import unittest
from pathlib import Path
from zipfile import ZipFile

import numpy as np

from probesplit import ProbeError
from probesplit.board import load, read_json
from probesplit.cam import compare_cam, raster_labels
from probesplit.cam_input import NAMES, parse_holes, parse_layer, read_artwork
from probesplit.copper import Copper
from probesplit.session import study_for

ROOT = Path(__file__).resolve().parents[1]
EX = ROOT / "examples"
LAB = EX / "cam" / "splitlab"


class ManufacturingTests(unittest.TestCase):
    def test_members_and_archive_roundtrip(self):
        records = read_json(ROOT / "evidence" / "cam-members.json")
        for name, r in records.items():
            for f in NAMES:
                self.assertEqual(
                    r["members"][f],
                    hashlib.sha256((EX / "cam" / name / f).read_bytes()).hexdigest(),
                )
        with tempfile.TemporaryDirectory() as tmp:
            arc = Path(tmp) / "gerber.zip"
            with ZipFile(arc, "x") as archive:
                for f in NAMES:
                    archive.write(LAB / f, arcname=f)
            self.assertEqual(read_artwork(arc), read_artwork(LAB))

    def test_raster_run_labels_against_explicit_search(self):
        rng = random.Random(17042)
        for _ in range(65):
            img = np.zeros((14, 23), bool)
            for i in range(1, 13):
                for j in range(1, 22):
                    img[i, j] = rng.random() < 0.51
            active = {(int(x), int(y)) for y, x in zip(*np.nonzero(img), strict=True)}
            labels = raster_labels(img, active)
            groups = {}
            while active:
                root = active.pop()
                group = groups.setdefault(labels[root], set())
                self.assertFalse(group)
                stack = [root]
                while stack:
                    x, y = stack.pop()
                    group.add((x, y))
                    self.assertEqual(labels[x, y], labels[root])
                    for q in ((x - 1, y), (x + 1, y), (x, y - 1), (x, y + 1)):
                        if q in active:
                            stack.append(q)
                            active.remove(q)
            self.assertEqual(sum(map(len, groups.values())), len(labels))

    def test_controlled_missing_stroke_breaks_fingerprint(self):
        board = load(EX / "splitlab.json")
        study = study_for(Copper(board, "STAR"))
        cam = read_artwork(LAB)
        self.assertEqual(compare_cam(cam, board, study)["signature"]["T03"], "010")
        # Only alter a temporary in-memory copy of the actual copper instructions.
        line = "G01X2387600Y2286000D01*"
        raw = (LAB / NAMES[0]).read_text(encoding="utf-8-sig")
        self.assertEqual(raw.count(line), 1)
        cam.layers[1] = parse_layer(raw.replace(line, ""))
        with self.assertRaisesRegex(ProbeError, "复算不一致.*OK.*光绘 010.*预期 111"):
            compare_cam(cam, board, study)

    def test_mismatched_board_missing_hole_or_unknown_pin(self):
        board = load(EX / "splitlab.json")
        study = study_for(Copper(board, "LINK"))
        with self.assertRaisesRegex(ProbeError, "闪绘数量"):
            compare_cam(read_artwork(EX / "cam" / "splitlab-ps1"), board, study)
        cam = read_artwork(LAB)
        cam.holes.clear()
        with self.assertRaisesRegex(ProbeError, "钻孔数量"):
            compare_cam(cam, board, study)
        cam = read_artwork(LAB)
        cam.pins.clear()
        with self.assertRaisesRegex(ProbeError, "飞针表"):
            compare_cam(cam, board, study)

    def test_via_is_a_plated_edge_not_just_a_disk(self):
        board = load(EX / "splitlab.json")
        study = study_for(Copper(board, "LINK"))
        r = compare_cam(read_artwork(LAB), board, study, 20)
        self.assertEqual(r["signature"]["V01"], r["signature"]["T03"])
        self.assertEqual(r["signature"]["V01"], "100001")
        self.assertEqual(r["checked_bits"], 42)

    def test_spare_code_below_resolution_must_remain_unused(self):
        raw = (LAB / NAMES[1]).read_text(encoding="utf-8-sig")
        with_spare = raw.replace("G75*", "%ADD90C,0.0147*%\nG75*")
        self.assertEqual(parse_layer(raw), parse_layer(with_spare))
        with self.assertRaisesRegex(ProbeError, "选中光圈"):
            parse_layer(with_spare.replace("M02*", "G54D90*\nM02*"))
        with self.assertRaisesRegex(ProbeError, "尺寸"):
            parse_layer(with_spare.replace("0.0147", "0.0000"))

    def test_dialect_limits(self):
        raw = (LAB / NAMES[0]).read_text(encoding="utf-8-sig")
        for command in (
            "%LPC*%",
            "%LR45*%",
            "G02X123Y456D01*",
            "G36*",
            "G01X12D03*",
            "%ADD81C,1X0.5*%",
        ):
            with self.assertRaises(ProbeError):
                parse_layer(raw.replace("G75*", command))
        drill = (LAB / NAMES[2]).read_text(encoding="utf8")
        for sample in (
            drill.replace("G90", "G91"),
            drill.replace("M30", ""),
            drill.replace("54.102", "54102"),
        ):
            with self.assertRaises(ProbeError):
                parse_holes(sample)

    def test_witness_on_real_bat_at_both_pitches(self):
        board = load(EX / "pulse-ps1.json")
        art = read_artwork(EX / "cam" / "pulse-ps1")
        study = study_for(Copper(board, "BAT"), read_json(EX / "bat.sites.json"))
        for pitch in (10, 20):
            result = compare_cam(art, board, study, pitch)
            self.assertEqual(result["checked_bits"], 70)
            self.assertNotEqual(result["signature"]["T"], result["signature"]["V"])
            self.assertEqual(len(art.pins), 61)
            self.assertTrue(any(p.name == "TPJLC_PS1" and p.net == "BAT" for p in art.pins))
