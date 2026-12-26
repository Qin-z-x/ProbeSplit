import tempfile
import unittest
from pathlib import Path
from unittest.mock import Mock, patch

from probesplit import ProbeError
from probesplit.bridge import READY, Bridge, CliError, copy_project, digest, isolated


class CopyTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.base = Path(temp.name)
        self.source = self.base / "master" / "board.eprj3"
        self.source.parent.mkdir()
        self.source.write_text('{"name":"board"}')
        (self.source.parent / "answer.epcb2").write_text("PCB")

    def test_copy_omits_unrelated_data(self):
        (self.source.parent / "private.txt").write_text("unrelated")
        with isolated(self.source, self.base / "scratch") as (copy, original_hash):
            self.assertEqual(original_hash, digest(copy))
            self.assertFalse((copy.parent / "private.txt").exists())
            copy.write_text("changed")
        self.assertFalse(copy.exists())
        self.assertEqual(original_hash, digest(self.source))

    def test_external_edit_invalidates_capture(self):
        with self.assertRaisesRegex(ProbeError, "发生变化"), isolated(self.source):
            self.source.write_text("different")

    def test_nested_target_and_double_manifest_rejected(self):
        with self.assertRaisesRegex(ProbeError, "原工程"):
            copy_project(self.source, self.source.parent / "nested")
        (self.source.parent / "second.eprj3").write_text("{}")
        with self.assertRaisesRegex(ProbeError, "多个工程"):
            digest(self.source)

    def test_cleanup_owns_only_its_own_session(self):
        for origin in ("user", "cli"):
            cli = object.__new__(Bridge)
            opened = {"sessionId": "ours", "headless": True, "path": str(self.source)}
            cli.call = Mock(side_effect=[opened, [dict(opened, origin=origin)], {}])
            cli.wait = Mock(side_effect=ProbeError("not ready"))
            with self.assertRaisesRegex(ProbeError, "not ready"), cli.session(self.source):
                self.fail("No use before ready")
            self.assertEqual(cli.call.call_count, 3 if origin == "cli" else 2)
            if origin == "cli":
                cli.call.assert_called_with("session", "close", "--session", "ours", "--destroy")

    @patch("probesplit.bridge.time.sleep")
    def test_cold_renderer_retries_only_readiness(self, unused_sleep):
        cli = object.__new__(Bridge)
        cli.invoke = Mock(
            side_effect=[
                CliError("BRIDGE_NOT_READY", "cold"),
                CliError("REQUEST_TIMEOUT", "retry"),
                "board",
            ]
        )
        cli.wait("ours", "board")
        self.assertEqual(cli.invoke.call_count, 3)
        for invocation in cli.invoke.call_args_list:
            self.assertEqual(invocation.args, ("ours", READY))
        cli.invoke = Mock(side_effect=CliError("NOT_ALLOWED", "refused"))
        with self.assertRaises(CliError):
            cli.wait("ours", "board")
        cli.invoke.assert_called_once()

    def test_retry_open_only_if_original_attempt_has_no_live_session(self):
        cli = object.__new__(Bridge)
        cold = CliError("BRIDGE_NOT_READY", "cold")
        cli.call = Mock(side_effect=[cold, [], {"sessionId": "ours"}])
        self.assertEqual(cli.open_copy(self.source)["sessionId"], "ours")
        self.assertEqual([c.args[0] for c in cli.call.call_args_list], ["open", "session", "open"])
        for live in ({"status": "alive", "path": str(self.source)}, {"status": "unknown"}):
            cli.call = Mock(side_effect=[cold, [live]])
            with self.assertRaises(CliError):
                cli.open_copy(self.source)
            self.assertEqual(cli.call.call_count, 2)

    def test_only_supported_local_modes_open(self):
        cli = object.__new__(Bridge)
        cli.call = Mock()
        with (
            patch.dict("os.environ", {"PROBESPLIT_EDA_MODE": "online"}),
            self.assertRaises(ProbeError),
        ):
            cli.open_copy(self.source)
        cli.call.assert_not_called()
        with patch.dict("os.environ", {"PROBESPLIT_EDA_MODE": "offline"}):
            cli.open_copy(self.source)
        self.assertEqual(cli.call.call_args.args[2:4], ("--mode", "offline"))
