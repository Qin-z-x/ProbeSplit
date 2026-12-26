import tempfile
import unittest
from pathlib import Path

from probesplit import ProbeError
from probesplit.board import load, read_json, save_json
from probesplit.survey import build_inventory, named_nets, scan
from tests.shapes import star

EX = Path(__file__).resolve().parents[1] / "examples"


class SurveyTests(unittest.TestCase):
    def test_full_accounting(self):
        board = load(EX / "pulse.json")
        report = build_inventory(board)
        overview = report.inventory[0]
        self.assertEqual(overview["unnamed_pads"], 1)
        self.assertEqual(len(overview["nets"]), 14)
        self.assertEqual(len(report.cases), 14)
        self.assertEqual(sorted(x["net"] for x in overview["nets"]), named_nets(board))
        for row in overview["nets"]:
            self.assertEqual(report.cases[row["index"]]["model"], row["model"])

    def test_unsupported_rotation_only_excludes_affected_net(self):
        board = load(EX / "pulse.json")
        slot = next(p for p in board["pads"] if p["label"] == "J1.7~1")
        slot["angle"] = 180
        report = build_inventory(board)
        rejected = [row for row in report.inventory[0]["nets"] if "error" in row]
        self.assertEqual([x["net"] for x in rejected], ["GND"])
        self.assertIn("槽孔", rejected[0]["error"])
        self.assertEqual(len(report.cases), 13)

    def test_whole_board_scan(self):
        with tempfile.TemporaryDirectory() as temp:
            out = Path(temp) / "trial"
            report = scan(EX / "splitlab.json", out, verify=True, artwork=EX / "cam" / "splitlab")
            self.assertEqual((report["passed"], report["unavailable"]), (3, 0))
            self.assertEqual(report, read_json(out / "inventory.json"))
            self.assertTrue((out / "index.html").is_file())
            self.assertEqual([r["net"] for r in report["nets"]], ["LOOP", "LINK", "STAR"])
            self.assertEqual(report["nets"][0]["hidden"], ["T01", "T02"])
            self.assertEqual(report["nets"][1]["gain"], 1)
            self.assertEqual(report["nets"][1]["manufacturing"]["bits_per_pitch"], 42)
            with self.assertRaises(ProbeError):
                scan(EX / "splitlab.json", out)

    def test_no_usable_networks_still_leave_reasons(self):
        board = star()
        for p in board["pads"]:
            p["mask"]["topSolderMask"] = -1
        with tempfile.TemporaryDirectory() as tmp:
            source = Path(tmp) / "blocked.json"
            out = Path(tmp) / "new"
            save_json(source, board)
            with self.assertRaisesRegex(ProbeError, "所有网络都无法判定"):
                scan(source, out)
            self.assertFalse((out / "index.html").exists())
            self.assertIn("不足两个", read_json(out / "inventory.json")["nets"][0]["error"])

    def test_reject_invalid_path_before_starting_cli(self):
        with tempfile.TemporaryDirectory() as tmp:
            stub = Path(tmp) / "board.eprj3"
            stub.write_text("{}", encoding="utf8")
            target = Path(tmp) / "unsafe"
            with self.assertRaisesRegex(ProbeError, "原工程内部"):
                scan(stub, target)
            self.assertFalse(target.exists())
            with self.assertRaises(ProbeError):
                scan(EX / "splitlab.json", target, export_cam=True)
            self.assertFalse(target.exists())
