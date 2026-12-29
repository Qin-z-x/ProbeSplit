"""Regressions for board-wide comparison, unknown inputs and blind spots."""

import copy
import io
import json
import shutil
import tempfile
import unittest
import zipfile
from contextlib import redirect_stderr, redirect_stdout
from dataclasses import replace
from itertools import combinations
from pathlib import Path
from unittest.mock import patch

from probesplit import ProbeError
from probesplit.__main__ import main
from probesplit.audit import audit
from probesplit.audit_geometry import derive
from probesplit.audit_input import BOTTOM, DRILL, PROBE, TOP, VIA, align, read_export
from probesplit.board import fingerprint, load, read_json
from probesplit.bridge import digest
from probesplit.cam_input import Mark
from probesplit.partition import compare_partitions, groups
from tools.cross_score import DATA, EX, REFERENCE, partitions
from tools.native_cases import MASTER
from tools.native_cross import SETTINGS, prepare_cross


class PartitionTests(unittest.TestCase):
    def test_label_permutation_and_isolated_nodes(self):
        a = {"A": "one", "B": "two", "C": "one", "D": "three"}
        b = {"D": 1, "C": 55, "B": 9, "A": 55}
        spots = {n: (1, (i, 0)) for i, n in enumerate(a)}
        result = compare_partitions(a, b, spots)
        self.assertEqual(result["status"], "same_partition")
        self.assertEqual(result["counts"]["both_separate"], 5)
        self.assertEqual(groups(a), groups(b))
        with self.assertRaises(ProbeError):
            compare_partitions(a, b, dict(list(spots.items())[:3]))

    def test_all_pairs_of_partitions_with_five_terminals(self):
        labels = list("ABCDE")
        positions = {a: (i % 2 + 1, (i, 0)) for i, a in enumerate(labels)}
        rows = [dict(zip(labels, map(str, s), strict=True)) for s in partitions(5)]
        self.assertEqual(len(rows), 52)
        for left in rows:
            for right in rows:
                report = compare_partitions(left, right, positions)
                info = report["counts"]
                closed = {(a, b) for a, b in combinations(labels, 2) if left[a] == left[b]}
                other = {(a, b) for a, b in combinations(labels, 2) if right[a] == right[b]}
                self.assertEqual(info["open"], len(closed - other))
                self.assertEqual(info["short"], len(other - closed))
                self.assertEqual(info["both_separate"], 10 - len(closed | other))
                self.assertEqual(info["both_connected"], len(closed & other))
                for row in report["findings"]:
                    witness = {tuple(z) for z in row["witnesses"]}
                    self.assertEqual(len(witness), len(row["parts"]) - 1)
                    self.assertTrue(
                        witness <= (closed - other if row["kind"] == "open" else other - closed)
                    )


class AuditTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.design = load(REFERENCE)
        self.art = read_export(DATA / "K01", self.design)

    def duplicate(self):
        clone = self.root / "板卡"
        shutil.copytree(DATA / "K01", clone)
        return clone

    def test_native_rebuild_preserves_master_and_recorded_input_hashes(self):
        start = digest(MASTER)
        origin = read_json(DATA / "origin.json")
        for key in SETTINGS:
            project, edits, lines, vias = prepare_cross(key, self.root / key / "SplitLab")
            info = origin[key]
            self.assertEqual(info["input_sha256"], digest(project))
            self.assertEqual((lines, vias), (info["observed"]["lines"], info["observed"]["vias"]))
            self.assertTrue(all(info[k] == v for k, v in edits.items()))
            self.assertEqual(info["preserved"], read_export(DATA / key, self.design).checksums)
        self.assertEqual(start, digest(MASTER))

    def test_mixed_break_and_bridge_are_not_cancelled(self):
        art = read_export(DATA / "K04", self.design)
        self.assertEqual(art.pins, self.art.pins)
        out = audit(self.design, art)
        c = out["counts"]
        self.assertEqual((c["components"], c["networks"]), (3, 3))
        self.assertEqual((c["design_connected"], c["artwork_connected"]), (10, 10))
        self.assertEqual((c["open"], c["short"]), (3, 3))
        self.assertEqual(
            [q["witnesses"][0] for q in out["findings"]], [["A2.1", "B2.1"], ["A2.1", "B1.1"]]
        )
        self.assertEqual([q["kind"] for q in out["positive_copper_changes"]], ["missing", "extra"])
        self.assertFalse(out["physical_test"])

    def test_bypass_and_projected_crossing_are_geometry_only(self):
        for key, layer, mode in [("K05", 1, "missing"), ("K07", 2, "extra")]:
            result = audit(self.design, read_export(DATA / key, self.design))
            self.assertEqual(result["status"], "same_partition")
            self.assertEqual(result["verdict"], "changed_copper")
            self.assertEqual(result["findings"], [])
            (patch_row,) = result["positive_copper_changes"]
            self.assertEqual((patch_row["layer"], patch_row["kind"]), (layer, mode))

    def test_clean_16_zone_and_slot_boards(self):
        for name, folder, step, isolated, total in (
            ("practice", "practice-cam", 20, [], 2850),
            ("pulse", "cam/pulse", 10, ["U2.7"], 1770),
            ("pulse-ground", "cam/pulse-ground", 10, ["U2.7"], 1953),
        ):
            ref = load(EX / f"{name}.json")
            before = fingerprint(ref)
            art = read_export(EX / folder, ref)
            if isolated:
                with self.assertRaisesRegex(ProbeError, "isolate-unnamed"):
                    audit(ref, art)
            out = audit(ref, art, fine_um=step, isolate_unnamed=bool(isolated))
            self.assertEqual(out["verdict"], "no_difference_found")
            self.assertEqual(out["counts"]["pairs"], total)
            self.assertEqual(out["isolated_by_request"], isolated)
            self.assertEqual(fingerprint(ref), before)

    def test_automatic_alias_must_not_reuse_a_named_net(self):
        b = load(EX / "pulse.json")
        a = read_export(EX / "cam/pulse", b)
        a.pins = {replace(p, net="GND") if p.name == "U2_7" else p for p in a.pins}
        with self.assertRaisesRegex(ProbeError, "独立"):
            audit(b, a, isolate_unnamed=True)

    def test_design_geometry_does_not_generate_observed_paths(self):
        ref = copy.deepcopy(self.design)
        ref["traces"] = ref["traces"][1:]
        report = audit(ref, self.art)
        self.assertEqual(report["status"], "same_partition")
        self.assertEqual(report["verdict"], "changed_copper")
        self.assertEqual(report["positive_copper_changes"][0]["kind"], "extra")

    def test_moved_pin_face_net_or_extra_point_fails_before_classification(self):
        p = min(self.art.pins, key=lambda q: q.name)
        for edit in ({"face": 2}, {"net": "SHARED"}, {"xy": (5, 10)}, {"through": True}):
            a = replace(self.art, pins=(self.art.pins - {p}) | {replace(p, **edit)})
            with self.assertRaisesRegex(ProbeError, "飞针表"):
                audit(self.design, a)
        a = replace(self.art, pins=self.art.pins | {replace(p, name="X1_1")})
        with self.assertRaisesRegex(ProbeError, "端点数"):
            audit(self.design, a)

    def test_incomplete_annulus_is_not_bridged(self):
        via = self.art.holes[0]
        self.art.layers[2] = [
            replace(m, width=0.32, height=0.32) if m.kind == "C" and m.a == via.a else m
            for m in self.art.layers[2]
        ]
        with self.assertRaises(ProbeError):
            audit(self.design, self.art)

    def test_disagreement_is_not_a_majority_vote(self):
        _, tips, _ = align(self.design, self.art, False)
        with (
            patch(
                "probesplit.audit_geometry._partition",
                side_effect=[{"x": 5, "y": 5}, {"x": 1, "y": 2}],
            ),
            self.assertRaisesRegex(ProbeError, "两档栅格"),
        ):
            derive(self.art, tips, self.design["outline"], 10)
        with self.assertRaisesRegex(ProbeError, "细栅格"):
            audit(self.design, self.art, fine_um=21)

    def test_clearance_at_the_edge_of_resolution_cannot_pass(self):
        # End a new trace just 7 um short of the LINK land edge. The +5 um
        # per edge sensitivity pass joins these two copper regions.
        y = 26.67
        self.art.layers[1].extend(
            [
                Mark((23.876, 22.86), (23.876, y), 0.3048, 0.3048, "line"),
                Mark((23.876, y), (33.782 - 0.7112 - 0.1524 - 0.007, y), 0.3048, 0.3048, "line"),
            ]
        )
        with self.assertRaisesRegex(ProbeError, "栅格|偏移"):
            audit(self.design, self.art)

    def test_unexpected_inner_layer_or_nonplated_drill_is_rejected(self):
        clone = self.duplicate()
        for leaf in ("Gerber_InnerLayer1.G1", "Drill_NPTH_Through.DRL", "Top.gtl"):
            (clone / leaf).write_text("test", "utf-8")
            with self.assertRaisesRegex(ProbeError, "未知文件"):
                read_export(clone, self.design)
            (clone / leaf).unlink()
        (clone / DRILL).unlink()
        with self.assertRaisesRegex(ProbeError, "钻孔"):
            read_export(clone, self.design)

    def test_spurious_pin_or_forged_drill_table_is_rejected(self):
        clone = self.duplicate()
        old = (clone / PROBE).read_bytes()
        values = json.loads(old)
        values["pins"]["rows"].append(values["pins"]["rows"][0])
        (clone / PROBE).write_text(json.dumps(values), "utf-8")
        with self.assertRaisesRegex(ProbeError, "重复"):
            read_export(clone, self.design)
        (clone / PROBE).write_bytes(b'{"lengthUnit":"mil",' + old[1:])
        with self.assertRaisesRegex(ProbeError, "重复"):
            read_export(clone, self.design)
        (clone / PROBE).write_bytes(old)
        (clone / VIA).write_bytes((clone / DRILL).read_bytes().replace(b"X54.102", b"X54.112"))
        with self.assertRaisesRegex(ProbeError, "过孔分表"):
            read_export(clone, self.design)

    def test_layer_swap_and_incomplete_zip_are_rejected(self):
        clone = self.duplicate()
        (clone / TOP).write_bytes((clone / BOTTOM).read_bytes())
        with self.assertRaisesRegex(ProbeError, "层名"):
            read_export(clone, self.design)
        bad = self.root / "suspect.zip"
        with zipfile.ZipFile(bad, "x") as z:
            z.writestr("../bad.txt", b"no")
        with self.assertRaises(ProbeError):
            read_export(bad, self.design)
        self.assertFalse((self.root.parent / "bad.txt").exists())
        bad.write_bytes(b"not a zip")
        with self.assertRaises(ProbeError):
            read_export(bad, self.design)

    def test_cli_codes_and_new_file_only(self):
        pkg = self.root / "K04.zip"
        with zipfile.ZipFile(pkg, "x", zipfile.ZIP_DEFLATED) as z:
            for f in (DATA / "K04").iterdir():
                z.write(f, f.name)
        result = self.root / "结论.json"
        stdout = io.StringIO()
        stderr = io.StringIO()
        command = ["audit", str(REFERENCE)]
        with redirect_stdout(stdout), redirect_stderr(stderr):
            self.assertEqual(main([*command, str(pkg), "--json", "-o", str(result)]), 1)
            self.assertEqual(json.loads(stdout.getvalue()), read_json(result))
            original = result.read_bytes()
            self.assertEqual(main([*command, str(DATA / "K01")]), 0)
            self.assertEqual(main([*command, str(DATA / "K01"), "-o", str(result)]), 2)
            self.assertEqual(main([*command, str(DATA / "K05")]), 1)
            self.assertEqual(main([*command, str(self.root / "missing")]), 2)
        self.assertEqual(result.read_bytes(), original)
        self.assertNotIn("Traceback", stderr.getvalue())
