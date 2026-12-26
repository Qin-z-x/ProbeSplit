"""Re-evaluate the approved and deliberately rejected TEST lands from raw files."""

from __future__ import annotations

import hashlib
from io import BytesIO
from zipfile import ZipFile

from probesplit import ProbeError
from probesplit.board import load, read_json, require
from probesplit.gerber import flashes, verify_flashes
from probesplit.stencil import clearance, parse_paste
from tools.demo import EX, ROOT


def run():
    evidence = ROOT / "evidence"
    archive_info = read_json(evidence / "stencil-members.json")
    approved = {"pulse-ps1": "pulse", "splitlab-ps1": "splitlab", "pulse-ground": "pulse-ground"}
    require(set(archive_info) == set(approved) | {"pulse-rejected"}, "钢网案例清单不完整")
    observations = []
    for key, record in archive_info.items():
        accepted = key in approved
        target_board = key if accepted else "pulse-ground"
        board = load(EX / f"{target_board}.json")
        pads = [p for p in board["pads"] if p["label"].startswith("@PS")]
        targets = record["targets"]
        require(
            [{k: p[k] for k in ("pin", "layer", "xy")} for p in pads] == targets
            and all(p["net"] == record["test_net"] for p in pads)
            and record["expected_acceptance"] is accepted,
            "测试焊盘身份、坐标或预期不符",
        )
        side = "GT" if targets[0]["layer"] == 1 else "GB"
        if accepted:
            proof = read_json(evidence / f"{approved[key]}-verified.json")
            require(record["archive_sha256"] == proof["gerber_sha256"], "原始制造包摘要不符")
        else:
            require(
                record["readback"]
                == {"drc": 0, "ratlines": 0, "bottom_paste_expansion_mm": [0, 0, 0]},
                "负例的工程状态不符",
            )
        parts = {}
        buffer = BytesIO()
        with ZipFile(buffer, "w") as z:
            for name, expected in record["members"].items():
                root = EX / ("cam" if accepted and name.endswith("L") else "stencil") / key
                member = root / name
                require(
                    member.parent == root
                    and member.is_file()
                    and not member.is_symlink()
                    and member.stat().st_size < 4 * 1024 * 1024,
                    "制造文件路径或大小不符",
                )
                content = member.read_bytes()
                require(hashlib.sha256(content).hexdigest() == expected, "钢网相关文件摘要不符")
                z.writestr(name, content)
                parts[member.suffix] = content.decode("utf-8-sig")
        require(
            set(parts) == {"." + side + c for c in "LSP"} and len(record["members"]) == 3,
            "需包含铜层、阻焊与锡膏三份文件",
        )
        raw = parts["." + side + "P"]
        pattern = parse_paste(raw)
        points = []
        for p in targets:
            xy = p["xy"]
            require(
                flashes(parts["." + side + "L"], xy) == [0.8]
                and flashes(parts["." + side + "S"], xy) == [0.9],
                f"{key} 铜或阻焊闪绘异常",
            )
            observed = flashes(raw, xy)
            gap = clearance(pattern, xy, 0.8)
            if accepted:
                require(not observed and (gap is None or gap > 0.003), "通过版测试点存在锡膏重叠")
            else:
                require(
                    observed == [0.8] and gap is not None and gap <= 0, "未还原失败版的锡膏开口"
                )
            points.append(
                {
                    "pin": p["pin"],
                    "paste_flashes_mm": observed,
                    "gap_mm": round(gap, 6) if gap is not None and gap > 0 else None,
                }
            )
        try:
            result = verify_flashes(buffer.getvalue(), targets, 0.8)
        except ProbeError as exc:
            if accepted or "锡膏闪绘" not in str(exc):
                raise
        else:
            require(
                accepted and result == proof["gerber_flash_check"],
                "不应通过或与已发布的闪绘证据不符",
            )
        observations.append(
            {
                "variant": key,
                "accepted": accepted,
                "paste_marks": len(pattern[0]),
                "paste_regions": len(pattern[1]),
                "pads": points,
            }
        )
    return observations


if __name__ == "__main__":
    import json

    print(json.dumps(run(), indent=2, ensure_ascii=False))
