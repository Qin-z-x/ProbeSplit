"""Protect the meaning of EDA measurements and engineering checks at input boundaries."""

import json
import unittest
from contextlib import redirect_stderr, redirect_stdout
from io import StringIO
from pathlib import Path
from tempfile import TemporaryDirectory

from probesplit import ProbeError
from probesplit.__main__ import main
from probesplit.board import fingerprint, load, read_json, validate
from probesplit.capture import match_route, mm, normalize
from probesplit.copper import Copper
from tests.shapes import star

EX = Path(__file__).resolve().parents[1] / "examples"


class InputChecks(unittest.TestCase):
    def test_recorded_offline_reopens_match_archived_boards(self):
        data = read_json(EX.parent / "evidence/reopened.json")
        names = {"pulse", "pulse-ps1", "pulse-ground", "splitlab", "splitlab-ps1"}
        self.assertEqual(len(data["records"]), len(names))
        self.assertEqual({r["board"] for r in data["records"]}, names)
        for record in data["records"]:
            board = load(EX / (record["board"] + ".json"))
            self.assertEqual(fingerprint(board), record["snapshot"])
            self.assertEqual(board["source"]["project_sha256"], record["project_before_after"])
            self.assertEqual(board["source"]["route_sha256"], record["route"])
            self.assertEqual(board["source"]["version"], record["editor_version"])
            for field in ("pads", "vias", "traces"):
                self.assertEqual(len(board[field]), record[field])
            self.assertEqual(
                (record["drc"], record["schematic_drc"], record["ratlines"]), (0, 0, 0)
            )

    def test_bad_json_is_rejected_before_measurements_are_resolved(self):
        with TemporaryDirectory() as d:
            p = Path(d) / "log.json"
            for raw in [
                b'{"value":1,"value":0}',
                rb'{"v":1,"\u0076":2}',
                b'{"r":[{"key":5,"key":1}]}',
                b"1e999",
                b"NaN",
                b"-Infinity",
                b"[" * 5000 + b"]" * 5000,
                b'{"s":"\xff"}',
            ]:
                with self.subTest(prefix=raw[:32]):
                    p.write_bytes(raw)
                    with self.assertRaises(ProbeError):
                        read_json(p)
            obj = {"values": [{"x": 0}, {"x": 1}], "note": '} {"x": "x"}'}
            p.write_text(json.dumps(obj), encoding="utf-8-sig")
            self.assertEqual(read_json(p), obj)

    def test_false_is_not_a_zero_drc_result(self):
        for x in (False, 0.0, None, "0"):
            for key in ("drc", "schDrc", "ratlines"):
                b = star()
                b["checks"][key] = x
                with self.assertRaisesRegex(ProbeError, key):
                    validate(b)
        with self.assertRaisesRegex(ProbeError, "飞线"):
            normalize({"ratlines": False, "ratItems": 0})
        with self.assertRaisesRegex(ProbeError, "drc"):
            normalize({"ratlines": 0, "ratItems": 0, "drc": {"count": 0, "types": ["unresolved"]}})

    def test_incomplete_observations(self):
        for value in (None, "", False, {}):
            with self.assertRaises(ProbeError):
                validate({**star(), "unsupported": value})
        for key in ("layer", "kind", "pin", "ref", "plated"):
            b = star()
            b["pads"][0][key] = 1 if key == "plated" else True
            with self.assertRaises(ProbeError):
                validate(b)
        for value in (True, 1.0):
            with self.assertRaises(ProbeError):
                validate({**star(), "layers": [value, 2]})
            b = star()
            b["traces"][0]["layer"] = value
            with self.assertRaises(ProbeError):
                validate(b)
        for val in (None, True, float("inf"), 10**400):
            with self.assertRaises(ProbeError):
                mm(val)

    def test_complex_board_and_duplicate_drill(self):
        b = load(EX / "pulse.json")
        b["vias"].append(dict(b["vias"][0], id="copy"))
        with self.assertRaisesRegex(ProbeError, "过孔中心重复"):
            validate(b)
        b = star()
        b["outline"] = [[0, 0], [20, 0], [20, 20], [13, 20], [13, 8], [12, 8], [12, 20], [0, 20]]
        with self.assertRaisesRegex(ProbeError, "超出板框"):
            Copper(b, "N")
        c = Copper(star(), "N")
        plan = c.build().freeze()
        plan["sites"][0]["layer"] = True
        with self.assertRaisesRegex(ProbeError, "截面层错误"):
            c.build(plan)

    def test_route_cannot_use_boolean_layer(self):
        route = {"components": {}, "vias": [], "layers": {"route": [True, 2]}, "tracks": []}
        with self.assertRaisesRegex(ProbeError, "信号层"):
            match_route([], [], [], route)
        route["layers"]["route"] = [1, 2]
        route["tracks"] = [{"layer": True, "net": "N", "width": 0.254, "path": [[5, 6], [10, 6]]}]
        with self.assertRaisesRegex(ProbeError, "路径或层"):
            match_route([], [], [], route)

    def test_replay_switches_and_cli_json(self):
        base = [
            "diagnose",
            str(EX / "splitlab.json"),
            "-n",
            "STAR",
            "--replay",
            str(EX / "logs/star-contact.json"),
            "--json",
        ]
        for flags, expected in (([], ["OK", "T01", "T03"]), (["--strict"], ["T03"])):
            out = StringIO()
            with redirect_stdout(out):
                self.assertEqual(main([*base, *flags]), 0)
            data = json.loads(out.getvalue())
            self.assertEqual(data["result"]["remaining"], expected)
            self.assertEqual(data["simulation_inversions"], [1])
            self.assertTrue(data["includes_simulation"])
        with TemporaryDirectory() as d:
            p = Path(d) / "bad.json"
            p.write_text('{"value":1,"value":0}', encoding="utf8")
            out = StringIO()
            with redirect_stderr(out):
                self.assertEqual(main(["inspect", str(p)]), 2)
            self.assertIn("重复字段", out.getvalue())
