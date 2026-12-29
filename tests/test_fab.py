"""The public exercise ZIPs are source data, never solved reports or an opaque download."""

import hashlib
import io
import json
import unittest
import zipfile

from probesplit import ProbeError
from probesplit.board import read_json
from tools.fab_samples import EDIT, MEMBERS, captures, examples, files, pack, synthetic
from tools.fab_score import PROOF, _labels, _pairs, _points


class FabricationInputs(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.all = examples(all_clients=True)
        cls.public = examples()
        cls.manifest = captures()
        cls.basis = files("148-K03", cls.manifest["148-K03"])

    def test_six_exact_members_per_original(self):
        self.assertEqual(len(self.manifest), 18)
        for key, capture in self.manifest.items():
            with self.subTest(key=key), zipfile.ZipFile(io.BytesIO(self.all[key])) as z:
                self.assertEqual(z.namelist(), sorted(MEMBERS))
                self.assertGreater(capture["native_members"], len(MEMBERS))
                for name, sha in capture["members"].items():
                    self.assertEqual(sha, hashlib.sha256(z.read(name)).hexdigest())

    def test_page_uses_second_capture_and_the_declared_synthetic(self):
        self.assertEqual(len(self.public), 11)
        for name, data in self.public.items():
            source = ("148-" + name) if name.startswith("K") and name != EDIT else name
            self.assertEqual(data, self.all[source])
        self.assertEqual(self.public, examples())

    def test_order_and_compression_do_not_change_text(self):
        reverse = dict(reversed(list(self.basis.items())))
        self.assertEqual(pack(reverse), self.public["K03"])
        with zipfile.ZipFile(io.BytesIO(pack(reverse, deflate=True))) as z:
            self.assertEqual(self.basis, {name: z.read(name) for name in z.namelist()})

    def test_tampering_or_changing_location_is_refused(self):
        capture = self.manifest["148-K01"]
        with self.assertRaises(ProbeError):
            files("148-K01", capture | {"folder": "examples/cross/K01"})
        with self.assertRaises(ProbeError):
            files("148-K01", capture | {"members": capture["members"] | {MEMBERS[0]: "0" * 64}})
        with self.assertRaises(ProbeError):
            files("148-K01", capture | {"members": capture["members"] | {"notes.txt": "unused"}})

    def test_synthetic_changes_only_four_network_cells(self):
        changed = synthetic(self.basis)
        self.assertEqual(self.public[EDIT], pack(changed))
        key = "FlyingProbeTesting.json"
        self.assertEqual([k for k, v in changed.items() if self.basis[k] != v], [key])
        original = json.loads(self.basis[key])
        updated = json.loads(changed[key])
        rows = original["pins"]["rows"]
        field = original["pins"]["fields"].index("NET_NAME")
        count = 0
        for r in rows:
            if r[field] == "LINK":
                r[field] = "STAR"
                count += 1
        self.assertEqual(count, 4)
        self.assertEqual(updated, original)
        with self.assertRaises(ProbeError):
            synthetic(changed)

    def test_public_counts_separate_repeated_exports_and_teaching_variant(self):
        proof = read_json(PROOF)
        self.assertFalse(proof["physical_test"])
        records = proof["captures"]
        self.assertEqual(sorted(row["capture"] for row in records), sorted(self.manifest))
        self.assertEqual(sum(row["pairs"] for row in records), 2 * 8 * 36 + 1770 + 2850)
        self.assertEqual(sum(len(row["points"]) for row in records), 24)
        self.assertEqual(
            proof["summary"]["synthetic"],
            {"name": "K03X", "renamed": 4, "self_short": 0, "separate_short": 12},
        )

    def test_reference_rejects_coincident_pads_and_omission(self):
        a = {"label": "A", "xy": [0, 0], "layer": 1}
        pin = {"x_mm": 0, "y_mm": 0, "face": 1}
        for b in [
            {"label": "B", "xy": [0, 0], "layer": 12},
            {"label": "B", "xy": [1, 0], "layer": 1},
        ]:
            with self.assertRaises(ProbeError):
                _labels({"pads": [a, b]}, [pin])

    def test_same_counts_can_still_be_the_wrong_pins(self):
        pads = [{"label": c, "xy": [i, 0], "layer": 1} for i, c in enumerate("ABC")]
        pins = [
            {"x_mm": i, "y_mm": 0, "face": 1, "reference_net": p, "declared_net": p, "group": q}
            for i, (p, q) in enumerate(zip("AAB", "ABB", strict=True))
        ]
        truth = {"design": {"L": ["A", "B"], "R": ["C"]}, "artwork": {"X": ["A", "B"], "Y": ["C"]}}
        with self.assertRaisesRegex(ProbeError, "制造图"):
            _pairs({"pads": pads}, truth, {"pins": pins, "report": {}})

    def test_coordinate_must_witness_the_reported_direction(self):
        from shapely.geometry import box

        truth = {"positive_copper_changes": [{"layer": 1, "kind": "missing"}]}
        left = {1: box(0, 0, 2, 2)}
        right = {1: box(1, 0, 3, 2)}
        for x in [0, 1, 1.5, 2.5]:
            sample = {"xy": [x, 1], "face": 1, "kind": "missing"}
            with self.assertRaises(ProbeError):
                _points({"changes": {"examples": [sample]}}, truth, left, right)
