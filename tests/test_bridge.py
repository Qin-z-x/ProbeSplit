import tempfile
import unittest
from pathlib import Path
from unittest.mock import Mock

from probesplit import ProbeError
from probesplit.bridge import Bridge, copy_project, digest, isolated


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
