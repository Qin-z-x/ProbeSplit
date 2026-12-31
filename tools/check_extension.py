"""Replay saved ZIPs through the local editor adapter, without starting an editor."""

from __future__ import annotations

import json
import shutil
import subprocess

from probesplit.board import require
from probesplit.web_assets import encode, pack
from tools import contact_samples, extension


def replay(with_node=True):
    values = {"eext_sha256": extension.verify()}
    if with_node:
        require(shutil.which("node"), "本项需 Node.js 20 或更新版本")
        fixtures = contact_samples.examples()
        fixtures["repacked"] = pack(contact_samples.contents("148-K01"), deflate=True)
        result = subprocess.run(
            ["node", "tools/check_extension.cjs"],
            cwd=extension.ROOT,
            input=json.dumps(encode(fixtures)).encode("ascii"),
            stdout=subprocess.PIPE,
            timeout=90,
            check=True,
        )
        values.update(json.loads(result.stdout))
    return values


if __name__ == "__main__":
    print(json.dumps(replay(), indent=2, ensure_ascii=False))
