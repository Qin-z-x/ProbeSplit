"""The installation archive has to contain only the audited local code."""

import json
import tempfile
import unittest
import zipfile
from pathlib import Path

from probesplit import ProbeError, __version__
from tools import extension


class EditorPackage(unittest.TestCase):
    def test_installer_matches_sources(self):
        with tempfile.TemporaryDirectory() as folder:
            output = Path(folder) / "probe.eext"
            self.assertEqual(extension.build(output), extension.verify())
            self.assertEqual(output.read_bytes(), extension.TARGET.read_bytes())
            with self.assertRaises(FileExistsError):
                extension.build(output)

    def test_modified_or_added_file_rejected(self):
        with tempfile.TemporaryDirectory() as folder:
            for name, key in [("more", "unexpected.js"), ("edit", "dist/index.js")]:
                target = Path(folder) / (name + ".eext")
                data = extension.sources()
                data[key] = b"0"
                with zipfile.ZipFile(target, "x") as f:
                    for k, v in data.items():
                        f.writestr(k, v)
                with self.assertRaises(ProbeError):
                    extension.verify(target)

    def test_only_two_manual_pcb_menus(self):
        package = extension.sources()
        data = json.loads(package["extension.json"])
        self.assertEqual(data["version"], __version__)
        self.assertEqual(data["activationEvents"], {})
        self.assertEqual(set(data["headerMenus"]), {"pcb"})
        menus = data["headerMenus"]["pcb"][0]["menuItems"]
        self.assertEqual([m["registerFn"] for m in menus], ["openPanel", "openCompare"])
        for mode in ["probe", "compare"]:
            page = package[f"iframe/{mode}.html"].decode()
            self.assertIn("connect-src 'none'", page)
            self.assertIn('data-kind="' + mode + '"', page)
            self.assertIn("getGerberFile", page)
            self.assertNotIn("postMessage('*'", page)
            self.assertNotIn("saveDocument", page)

    def test_local_script_checks(self):
        with tempfile.TemporaryDirectory() as folder:
            source = Path(folder) / "check.js"
            for body in ("fetch(url)", "localStorage.clear()", "</script>", "https://example.org"):
                source.write_text(body, "utf8")
                with self.assertRaises(ProbeError):
                    extension.script(source)
