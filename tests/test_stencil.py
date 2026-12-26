import unittest
from io import BytesIO
from zipfile import ZipFile

from probesplit import ProbeError
from probesplit.gerber import verify_flashes
from probesplit.stencil import clearance, parse_paste


def layer(body):
    return "%FSLAX45Y45*%\n%MOMM*%\n" + body + "\nM02*"


def flash(aperture, x=0, y=0):
    return "%ADD10" + aperture + "*%\nG54D10*\nG01X" + str(x) + "Y" + str(y) + "D03*"


region = """G36*
G01X30000Y-5000D02*
G01X50000Y-5000D01*
G01X50000Y5000D01*
G01X30000Y5000D01*
G01X30000Y-5000D01*
G37*"""


class PasteTests(unittest.TestCase):
    def test_gap_uses_edge_not_centre(self):
        for cmd, expected in (
            ("", None),
            (region, -0.1),
            (flash("C,0.4", 50000), -0.1),
            (flash("O,0.4X0.2", 70000), 0.1),
            (flash("O,0.2X0.4", 70000), 0.2),
            (flash("R,0.4X0.2", 70000), 0.1),
        ):
            actual = clearance(parse_paste(layer(cmd)), (0, 0), 0.8)
            if expected is None:
                self.assertIsNone(actual)
            else:
                self.assertAlmostEqual(actual, expected, places=6)

    def test_reject_truncated_or_other_dialects(self):
        for cmd in (
            region.replace("G37*", ""),
            region + "\nG37*",
            region.replace("D02", "D01"),
            region.replace("Y-5000D02", "Y-4999D02"),
            "%LPC*%",
            "G02X300Y300D03*",
            flash("C,0.2").replace("D03", "D01"),
        ):
            with self.subTest(cmd=cmd), self.assertRaises(ProbeError):
                parse_paste(layer(cmd))
        with self.assertRaises(ProbeError):
            parse_paste(layer("") + "\n" + region)

    def test_nearby_positive_stencil_region_prevents_eco_acceptance(self):
        for pattern in (region, flash("R,0.4X0.2", 50000), flash("C,0.4", 60050)):
            buf = BytesIO()
            with ZipFile(buf, "w") as z:
                z.writestr("layer.GBL", layer(flash("C,0.8")))
                z.writestr("layer.GBS", layer(flash("C,0.9")))
                z.writestr("layer.GBP", layer(pattern))
            with self.subTest(pattern=pattern), self.assertRaisesRegex(ProbeError, "锡膏开口"):
                verify_flashes(buf.getvalue(), [{"pin": "PS1", "layer": 2, "xy": [0, 0]}], 0.8)
