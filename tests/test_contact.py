"""Contact geometry bounds, loss of observability, and capture integrity."""

import copy
import json
import math
import random
import shutil
import subprocess
import unittest
from unittest.mock import patch

from shapely import LineString, Point

from probesplit import ProbeError
from probesplit.board import read_json
from probesplit.cam_input import MASK_NAMES, Mark, parse_mask
from probesplit.landings import margin
from tools.contact_geometry import GEOS_GUARD, NM, above_limit, centres
from tools.contact_samples import MANIFEST, contents, narrow, sources
from tools.contact_score import PROOF, can, check_mode, groups, limits, weights
from tools.fab_samples import MEMBERS, ROOT, captures


def mark(shape, w, h, x=0, y=0, corner=0):
    return Mark((x, y), (x, y), w, h, shape, corner)


def as_flash(m):
    return {"a": m.a, "b": m.b, "w": m.width, "h": m.height, "shape": m.kind, "corner": m.corner}


def specimen(seed):
    """Include combinations difficult to find on unmodified examples."""
    rng = random.Random(seed)

    def size():
        return rng.randrange(8, 330) / 100

    def offset():
        return rng.randrange(-300, 301) / 1000

    x, y = (rng.randrange(-8000, 8001) / 1000 for _ in range(2))

    def random_mark(shape, x, y):
        w = size()
        h = size() if shape != "C" else w
        corner = min(w, h) * rng.randrange(1, 51) / 100 if shape == "RoundRect" else 0
        return mark(shape, w, h, x, y, corner)

    pad = random_mark(("C", "O", "R")[seed % 3], x, y)
    mask = random_mark(("C", "O", "R", "RoundRect")[(seed // 3) % 4], x + offset(), y + offset())
    holes = []
    for i in range((seed // 12) % 5):
        a = (x + offset(), y + offset())
        b = a if (i + seed) % 2 else (a[0] + offset(), a[1] + offset())
        holes.append({"a": a, "b": b, "w": size() / 3})
    return pad, mask, holes


class ContactEvidence(unittest.TestCase):
    def test_mask_digest_and_archive_match_other_six_members(self):
        self.assertEqual(len(sources()), 18)
        for k, src in sources().items():
            self.assertEqual(src["zip_sha256"], captures()[k]["capture_sha256"])
            self.assertEqual(set(contents(k)), set(MEMBERS + MASK_NAMES))
        bad = read_json(MANIFEST)
        bad["captures"]["Pulse"]["zip_sha256"] = "0" * 64
        with (
            patch("tools.contact_samples.read_json", return_value=bad),
            self.assertRaisesRegex(ProbeError, "来源"),
        ):
            sources()

    def test_missing_or_swapped_mask_prevents_repacking(self):
        for error in ("missing", "swapped"):
            bad = copy.deepcopy(sources())
            hashes = bad["148-K01"]["members"]
            if error == "missing":
                del hashes[MASK_NAMES[1]]
            else:
                hashes[MASK_NAMES[1]] = hashes[MASK_NAMES[0]]
            with (
                patch("tools.contact_samples.sources", return_value=bad),
                self.assertRaises(ProbeError),
            ):
                contents("148-K01")

    def test_lesson_changes_only_one_aperture_on_one_pad(self):
        before, after = contents("148-K01"), narrow()
        changed = [k for k in before if before[k] != after[k]]
        self.assertEqual(changed, [MASK_NAMES[0]])
        first, last = (parse_mask(z[changed[0]].decode("utf-8-sig")) for z in (before, after))
        affected = [(a, b) for a, b in zip(first, last, strict=True) if a != b]
        self.assertEqual(
            affected, [(mark("C", 1.524, 1.524, 33.782, 26.67), mark("C", 0.3, 0.3, 33.782, 26.67))]
        )
        self.assertEqual(contents("148-K01"), before)

    def test_unselected_tool_does_not_count_as_printed_metal(self):
        mask = contents("140-K05")[MASK_NAMES[0]].decode("utf-8-sig")
        self.assertIn("%ADD11C,0.0128*%", mask)
        self.assertEqual(len(parse_mask(mask)), 7)
        for change in [mask.replace("G54D10*", "G54D11*"), mask.replace("0.0128", "0")]:
            with self.assertRaisesRegex(ProbeError, "尺寸"):
                parse_mask(change)

    def test_known_witness_and_baseline_cases(self):
        proof = read_json(PROOF)
        keep = proof["one_version_per_case"]
        self.assertEqual(set(keep), {f"148-K0{i}" for i in range(1, 9)} | {"Pulse", "Practice"})
        self.assertEqual(
            {k for k, v in keep.items() if "nets" in v},
            {"148-K01", "148-K05", "148-K07", "Pulse", "Practice"},
        )
        battery = keep["Pulse"]["nets"]["BAT"]["modes"]
        self.assertEqual(battery["bottom"]["groups"], 2)
        self.assertEqual(battery["both"]["groups"], 6)
        self.assertEqual([p[1] for p in battery["both"]["presets"]], [6, 6, 2, 1])
        cut = battery["both"]["critical_nm"]
        self.assertEqual((cut["open"], cut["closed"], cut["pair"]), ("T04", "OK", ["C2_1", "J2_1"]))
        self.assertLess(155000, cut["low"])
        self.assertLess(cut["high"], 205000)
        slots = keep["Pulse"]["nets"]["GND"]["modes"]["both"]
        self.assertEqual([p[1] for p in slots["presets"]], [22, 18, 16, 12])
        self.assertIsNone(keep["148-K01"]["nets"]["LOOP"]["modes"]["both"]["critical_nm"])
        self.assertEqual(proof["summary"]["trees"], proof["summary"]["nets"] * 4 * 4)
        self.assertEqual(proof["summary"]["unique_hypotheses"], 299)
        self.assertEqual(proof["summary"]["supplements"], 45)
        self.assertEqual(proof["summary"]["supplement_outcomes"], 90)
        self.assertEqual(proof["summary"]["supplement_unique_outcomes"], 24)
        self.assertNotIn("K01M", keep)

    def test_sides_pitch_and_permitted_information(self):
        self.assertFalse(can(1, 2, "same"))
        self.assertTrue(can(2, 1, "both"))
        self.assertTrue(can(1, 1, "top"))
        self.assertFalse(can(2, 2, "top"))
        a = {
            "face": 1,
            "point": [0, 0],
            "low": 450000,
            "high": 450100,
            "pad": as_flash(mark("R", 1, 1)),
        }
        b = {**a, "point": [0.4, 0], "pad": as_flash(mark("R", 1, 1, 0.4))}
        self.assertEqual(limits(a, b)[0], 199999)
        self.assertEqual(limits(a, {**b, "face": 2}), (450000, 450100))
        pads = [{"faces": [i]} for i in (a, b)]
        with self.assertRaisesRegex(ProbeError, "余量"):
            weights(pads, "both", [(0, 450000, 450100, [1, 1])])
        values = {"OK": "11", "T01": "01", "T02": "10", "V01": "10"}
        self.assertEqual(groups(values, []), (1, 0))
        self.assertEqual(groups(values, [0]), (2, 3))
        self.assertEqual(groups(values, [0, 1]), (3, 5))
        wrong = {"weights": [(0, *limits(a, b), [1, 1])], "curve": []}
        with self.assertRaisesRegex(ProbeError, "可辨组"):
            check_mode({}, pads, values, "both", wrong, {})

    def test_independent_geos_rejects_fake_upper_bound(self):
        a = mark("C", 2, 2)
        b = mark("RoundRect", 2, 2, corner=0.2)
        holes = [(Point(0, 0), 0.4)]
        self.assertIsNone(centres(a, 1))
        self.assertAlmostEqual(centres(b, 0.25).area, 1.5**2)
        self.assertLess(GEOS_GUARD, 0.0001)
        above_limit(a, b, holes, 300000)
        with self.assertRaisesRegex(ProbeError, "可行位置"):
            above_limit(a, b, holes, 250000)

    @unittest.skipUnless(shutil.which("node"), "requires Node.js")
    def test_seeded_flash_shapes_against_geos(self):
        cases = [specimen(seed) for seed in range(240)]
        payload = [[as_flash(a), as_flash(b), holes] for a, b, holes in cases]
        result = subprocess.run(
            [
                "node",
                "-e",
                (
                    "const g=require('./probesplit/static/contact-geometry.js');"
                    "const cases=JSON.parse(require('node:fs').readFileSync(0,'utf8'));"
                    "process.stdout.write(JSON.stringify(cases.map(args=>g.place(...args))));"
                ),
            ],
            cwd=ROOT,
            input=json.dumps(payload).encode(),
            stdout=subprocess.PIPE,
            timeout=30,
            check=True,
        )
        fits = 0
        for i, ((pad, mask, drills), found) in enumerate(
            zip(cases, json.loads(result.stdout), strict=True)
        ):
            with self.subTest(seed=i):
                holes = [
                    (
                        Point(d["a"]) if d["a"] == d["b"] else LineString([d["a"], d["b"]]),
                        d["w"] / 2,
                    )
                    for d in drills
                ]
                lo, hi = found["low"], found["high"]
                self.assertLessEqual(lo, hi)
                self.assertLessEqual(hi - lo, 402)
                above_limit(pad, mask, holes, hi)
                if not lo:
                    self.assertIsNone(found["point"])
                    continue
                fits += 1
                q = found["point"]
                distance = min((line.distance(Point(q)) - r for line, r in holes), default=math.inf)
                gap = min(margin(pad, q), margin(mask, q), distance)
                self.assertLessEqual(lo / NM, gap)
                self.assertLess(gap - lo / NM, 1.002e-6)
        self.assertGreater(fits, 60)
        self.assertLess(fits, 235)

    @unittest.skipUnless(shutil.which("node"), "requires Node.js")
    def test_geometry_and_registration_edge_cases(self):
        subprocess.run(
            ["node", "tools/check_contact_edges.cjs"],
            cwd=ROOT,
            stdout=subprocess.PIPE,
            check=True,
            timeout=30,
        )
