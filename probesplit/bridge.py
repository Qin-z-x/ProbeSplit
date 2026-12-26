"""Narrow, local interface to JLCEDA Pro. Never operate on a user editor session."""

from __future__ import annotations

import hashlib
import json
import os
import shutil
import subprocess
import tempfile
import time
from collections.abc import Iterator
from contextlib import contextmanager
from pathlib import Path

from . import ProbeError

PROJECT_FILES = {".eprj3", ".esch2", ".epcb2", ".epan2", ".ecfg"}
READY = """
const ready = await eda.dmt_Project.waitForReady(undefined, 10000);
if (!ready) return null;
const p = await eda.dmt_Project.getCurrentProjectInfo();
return p?.friendlyName && p?.data?.length ? p.friendlyName : null;
"""


def project_files(manifest: Path) -> list[Path]:
    """Whitelist project files; no library, history, linked folder or unrelated file."""
    if manifest.suffix.lower() != ".eprj3" or not manifest.is_file() or manifest.is_symlink():
        raise ProbeError("请选择本地目录工程的 .eprj3 索引文件")
    root = manifest.parent
    files: list[Path] = []
    for file in sorted(root.rglob("*")):
        if file.is_symlink() or getattr(file, "is_junction", lambda: False)():
            raise ProbeError("请使用不含链接的独立工程副本")
        if file.is_file() and file.suffix.lower() in PROJECT_FILES:
            if not file.resolve().is_relative_to(root.resolve()):
                raise ProbeError("文件超出工程目录")
            files.append(file)
    if [f for f in files if f.suffix.lower() == ".eprj3"] != [manifest]:
        raise ProbeError("同一目录有多个工程，请隔离后再导出")
    return files


def digest(manifest: Path) -> str:
    index = []
    for file in project_files(manifest):
        with file.open("rb") as stream:
            value = hashlib.file_digest(stream, "sha256").hexdigest()
        index.append([file.relative_to(manifest.parent).as_posix(), value])
    payload = json.dumps(index, ensure_ascii=False, separators=(",", ":")).encode()
    return hashlib.sha256(payload).hexdigest()


def copy_project(manifest: Path, target: Path) -> Path:
    """Make a new complete workspace. Never merge two projects or overwrite one."""
    files = project_files(manifest)
    if target.resolve().is_relative_to(manifest.parent.resolve()):
        raise ProbeError("目标目录不能位于原工程之内")
    target.mkdir(exist_ok=False, parents=True)
    for src in files:
        out = target / src.relative_to(manifest.parent)
        out.parent.mkdir(exist_ok=True, parents=True)
        shutil.copyfile(src, out)
    copied = target / manifest.name
    if digest(copied) != digest(manifest):
        raise ProbeError("复制期间工程变动，请保存并关闭编辑器后重试")
    return copied


@contextmanager
def isolated(manifest: Path, scratch: Path | None = None) -> Iterator[tuple[Path, str]]:
    manifest = manifest.absolute()
    before = digest(manifest)
    if scratch is not None:
        if scratch.resolve().is_relative_to(manifest.parent.resolve()):
            raise ProbeError("临时目录不能位于输入工程内")
        scratch.mkdir(exist_ok=True, parents=True)
    try:
        with tempfile.TemporaryDirectory(prefix="probesplit-", dir=scratch) as temp:
            yield copy_project(manifest, Path(temp) / manifest.stem), before
    finally:
        if digest(manifest) != before:
            raise ProbeError("输入文件在读取期间发生变化，结果作废")


class CliError(ProbeError):
    def __init__(self, code: str, detail: str):
        self.code = code
        super().__init__(f"EDA CLI [{code}] {detail[:600]}")


class Bridge:
    def __init__(self, cli: str | None = None):
        program = cli or os.environ.get("JLCEDA_CLI") or "lceda-pro"
        self.exe = shutil.which(program)
        if not self.exe:
            raise ProbeError("找不到嘉立创 EDA 专业版。请传入 --cli 程序路径或设置 JLCEDA_CLI")

    def call(self, *args: str, timeout: int = 180):
        try:
            proc = subprocess.run(
                [self.exe, *args],
                capture_output=True,
                check=False,
                timeout=timeout,
                creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
            )
        except subprocess.TimeoutExpired as error:
            raise CliError("PROCESS_TIMEOUT", f"{args[0]} 超时，请检查客户端会话") from error
        try:
            reply = json.loads(proc.stdout.decode("utf-8-sig"))
        except (UnicodeError, json.JSONDecodeError) as error:
            raise CliError("BAD_OUTPUT", f"{args[0]} 未返回有效 JSON，请检查 CLI 版本") from error
        if not reply.get("ok") or proc.returncode:
            detail = reply.get("error") or {}
            raise CliError(detail.get("code", "CLI"), detail.get("message", str(detail)))
        return reply.get("value")

    def invoke(self, sid: str, code: str | Path, args: dict | None = None, limit: int = 150):
        source = (
            ["--code-file", code.resolve().as_posix()]
            if isinstance(code, Path)
            else ["--code", code]
        )
        params = ["--args", json.dumps(args, ensure_ascii=False)] if args is not None else []
        return self.call(
            "invoke",
            "--session",
            sid,
            "--timeout",
            str(limit * 1000),
            *source,
            *params,
            timeout=limit + 25,
        )

    def wait(self, sid: str, expected_name: str) -> None:
        # Inside a cold renderer the very first invoke may never receive its response.
        # Only retry a read-only readiness check. Never replay a timed-out edit.
        time.sleep(12)
        for _ in range(4):
            try:
                ready = self.invoke(sid, READY, limit=24)
            except CliError as exc:
                if exc.code not in ("REQUEST_TIMEOUT", "BRIDGE_NOT_READY"):
                    raise
            else:
                if ready == expected_name:
                    return
                if ready:
                    raise ProbeError(f"编辑器加载了其他工程，期望 {expected_name}")
            time.sleep(2)
        raise ProbeError("未读到就绪的工程，检查客户端是否有待处理的对话框")

    def open_copy(self, copy: Path):
        """A cold editor can fail before returning an ID. Never replay an edit."""
        mode = os.environ.get("PROBESPLIT_EDA_MODE", "half_offline").lower()
        if mode not in ("half_offline", "offline"):
            raise ProbeError("PROBESPLIT_EDA_MODE 仅接受 half_offline 或 offline")
        args = ("open", "--headless", "--mode", mode, "--path", copy.resolve().as_posix())
        try:
            return self.call(*args)
        except CliError as exc:
            if exc.code != "BRIDGE_NOT_READY":
                raise
            # A retry is safe only if the server confirms this unique new path is idle.
            live = self.call("session", "list")
            if any(
                q.get("status") != "closed"
                and (not q.get("path") or Path(q["path"]).resolve() == copy.resolve())
                for q in live
            ):
                raise
            return self.call(*args)

    @contextmanager
    def session(self, copy: Path) -> Iterator[str]:
        """For a disposable copy or a new build directory only."""
        expected = json.loads(copy.read_text(encoding="utf-8-sig"))["name"]
        opened = self.open_copy(copy)
        sid = opened.get("sessionId")
        if not sid:
            raise ProbeError("客户端未返回会话 ID")
        try:
            if Path(opened["path"]).resolve() != copy.resolve() or not opened.get("headless"):
                raise ProbeError("会话路径或模式不符")
            self.wait(sid, expected)
            yield sid
        finally:
            sessions = self.call("session", "list")
            own = [
                s
                for s in sessions
                if s.get("origin") == "cli"
                and s["sessionId"] == sid
                and Path(s.get("path") or ".").resolve() == copy.resolve()
            ]
            if own and own[0].get("status") != "closed":
                self.call("session", "close", "--session", sid, "--destroy")
