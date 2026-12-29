"""Repeat the eight SplitLab interventions across two offline client builds.

The archive hashes record provenance. Recheck the actual retained members
and every pad pair instead of demanding that ZIP metadata be repeatable.
"""

from __future__ import annotations

import argparse
import hashlib
import re
import zipfile
from itertools import combinations
from pathlib import Path

from probesplit.audit import audit
from probesplit.audit_input import VIA, read_export
from probesplit.board import fingerprint, load, read_json, require, save_json
from probesplit.bridge import digest
from probesplit.cam_input import NAMES, read_members
from tools.cross_score import DATA, MASTER, PROOF, REFERENCE, ROOT, SETTINGS

EXPORTS = DATA.parent / "client148"
RESULT = ROOT / "evidence" / "client-148.json"
FILES = (*NAMES, VIA)


def differences(old: bytes, new: bytes, name: str) -> bool:
    """Identify the precise source of copper/drill text differences on SplitLab."""
    if name == NAMES[3]:
        require(old == new, "飞针表字节变化")
        return False
    aperture = False
    stamp = False
    a, b = old.splitlines(keepends=True), new.splitlines(keepends=True)
    require(len(a) == len(b), f"{name} 行数变化")
    for u, v in zip(a, b, strict=True):
        if u == v:
            continue
        if name in NAMES[:2] and all(
            re.fullmatch(rb"%ADD13C,[0-9]+\.[0-9]+\*%\r?\n", line) for line in (u, v)
        ):
            # A change to a *selected* tool would not be cosmetic. The
            # dialect reader below admits only G54Dnn* for tool selection.
            require(
                not aperture and not any(re.search(rb"G54D0*13\*", data) for data in (old, new)),
                "D13 光圈被选择或重复",
            )
            aperture = True
            continue
        prefix = rb";EasyEDA Pro Client" if name == NAMES[2] else rb"G04 EasyEDA Pro"
        require(
            not stamp
            and all(
                re.fullmatch(
                    prefix + rb" v4\.1\." + version + rb", \d{4}-\d\d-\d\d \d\d:\d\d:\d\d\*?\r?\n",
                    line,
                )
                for version, line in ((b"140", u), (b"148", v))
            ),
            f"{name} 存在未解释的文本差异",
        )
        stamp = True
    require(stamp, f"{name} 未见两个版本的正确标记")
    return aperture


def check_origin(old, latest, master):
    """No unknown fields are propagated into the portable record."""
    expected = {k: v for k, v in old.items() if k not in ("preserved", "archive_sha256")}
    require(
        expected["source_preserved"] == master and expected["observed"]["version"] == "4.1.140",
        "源工程或基准版本错误",
    )
    expected["observed"] = {**expected["observed"], "version": "4.1.148"}
    require(
        {k: v for k, v in latest.items() if k not in ("preserved", "archive_sha256")} == expected
        and re.fullmatch("[0-9a-f]{64}", latest.get("archive_sha256", "")),
        "样板输入、DRC、飞线或原生记录发生变化",
    )


def compare(source: Path | None = None, preserve: Path | None = None, *, stored=EXPORTS):
    require(preserve is None or (source and not preserve.exists()), "请为原生复算选择新的保留目录")
    h = digest(MASTER)
    board = load(REFERENCE)
    baseline = read_json(DATA / "origin.json")
    proof = read_json(PROOF)
    require(
        h == board["source"]["project_sha256"]
        and fingerprint(baseline) == proof["origin_sha256"]
        and fingerprint(board) == proof["reference_sha256"],
        "参考文件不符",
    )
    origin = {} if source else read_json(stored / "origin.json")
    samples = {}
    for ident in SETTINGS:
        prior = baseline[ident]
        if source:
            path = source / f"{ident}.zip"
            raw = read_json(source / f"{ident}.json")
            require(
                "preserved" not in raw
                and path.is_file()
                and path.stat().st_size <= 64 * 1024 * 1024,
                "需要原始导出包和记录",
            )
        else:
            path = stored / ident
            raw = origin[ident]
        check_origin(prior, raw, h)
        old = read_export(DATA / ident, board)
        new = read_export(path, board)
        require(
            set(new.checksums) == set(FILES) and prior["preserved"] == old.checksums,
            f"{ident} 成员异常",
        )
        if source:
            with zipfile.ZipFile(path) as z:
                require(
                    sorted(z.namelist()) == raw["members"]
                    and hashlib.sha256(path.read_bytes()).hexdigest() == raw["archive_sha256"],
                    "原生压缩包不符",
                )
            origin[ident] = {**raw, "preserved": new.checksums}
        else:
            require(new.checksums == raw["preserved"], f"{ident} 保留文件与摘要不符")
        require(
            (old.layers, old.holes, old.pins) == (new.layers, new.holes, new.pins),
            f"{ident} 铜图元、钻孔或飞针记录变化",
        )
        files = read_members(path, FILES)
        require(
            all(hashlib.sha256(data).hexdigest() == new.checksums[k] for k, data in files.items()),
            "读取时文件变化",
        )
        spare = [n for n in NAMES if differences((DATA / ident / n).read_bytes(), files[n], n)]
        result = audit(board, new)
        groups = {pin: key for key, pins in result["artwork"].items() for pin in pins}
        bits = {
            a + "|" + b: int(groups[a] == groups[b]) for a, b in combinations(sorted(groups), 2)
        }
        expected = proof["samples"][ident]
        changes = {r["kind"]: r["layer"] for r in result["positive_copper_changes"]}
        require(
            len(bits) == 36
            and fingerprint(bits) == expected["pair_sha256"]
            and changes == expected["changes"]
            and all(result[k] == expected[k] for k in ("verdict", "counts", "findings")),
            f"{ident} 端点关系或复算结论变化",
        )
        samples[ident] = {
            "verdict": result["verdict"],
            "pair_sha256": fingerprint(bits),
            "pairs": len(bits),
            "changed_unused_D13": spare,
            "input_sha256": raw["input_sha256"],
            "ratlines": raw["observed"]["ratlines"],
            "drc_categories": [d["name"] for d in raw["observed"]["drc"]],
        }
        if preserve:
            parent = preserve / ident
            parent.mkdir(parents=True)
            for filename, content in files.items():
                with (parent / filename).open("xb") as f:
                    f.write(content)
    require(set(origin) == set(baseline) == set(SETTINGS), "样板集合变化")
    if preserve:
        save_json(preserve / "origin.json", origin)
    return {
        "schema": "probesplit.client_check/1",
        "physical_test": False,
        "clients": ["4.1.140", "4.1.148"],
        "origin_sha256": [fingerprint(baseline), fingerprint(origin)],
        "summary": {
            "matched_exports": len(samples),
            "matched_pairs": sum(row["pairs"] for row in samples.values()),
            "layers_with_unused_D13_change": sum(
                len(row["changed_unused_D13"]) for row in samples.values()
            ),
        },
        "samples": samples,
    }


def replay():
    base = load(REFERENCE)
    current = load(EXPORTS / "board.json")
    require(base["source"]["version"] == "4.1.140", "原板基准来自其他版本")
    base["source"]["version"] = "4.1.148"
    require(base == current, "原板快照除客户端版本号以外还有差异")
    result = compare()
    require(result == read_json(RESULT), "跨客户端结果与存档不符")
    return result


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--from-export", type=Path, help="tools.native_cross 的 4.1.148 输出目录")
    parser.add_argument("--preserve", type=Path, help="可选，只保留五项制造文件与观测记录")
    parser.add_argument("--out", type=Path)
    args = parser.parse_args()
    report = (
        compare(args.from_export, args.preserve)
        if args.from_export or args.preserve or args.out
        else replay()
    )
    if args.out:
        save_json(args.out, report)
    print(report["summary"])
