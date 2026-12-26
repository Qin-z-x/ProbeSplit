"""Induce missing copper only in disposable copies of the authored SplitLab coupon."""

from __future__ import annotations

import argparse
import json
import tempfile
from pathlib import Path

from probesplit.board import load, require, save_json
from probesplit.bridge import Bridge, copy_project, digest
from probesplit.copper import Copper
from probesplit.session import study_for
from tools.make_coupon import code

EX = Path(__file__).resolve().parents[1] / "examples"
MASTER = EX / "SplitLab" / "SplitLab.eprj3"
CASES = {
    "star_b": ("STAR", "T03", code("line-0-1")),
    "link_trunk": ("LINK", "T03", code("line-3-0")),
    "link_via": ("LINK", "V01", code("cross")),
    "loop_lower": ("LOOP", "T01", code("line-6-1")),
}
CHECK = """
const p=await eda.dmt_Project.getCurrentProjectInfo();
if(p?.friendlyName!=="SplitLab") throw Error("Wrong project");
const tab=await eda.dmt_EditorControl.openDocument(p.data[0].pcb.uuid);
if(!tab||!(await eda.dmt_EditorControl.waitForDocumentReady(tab,30000))) throw Error("No PCB");
const drc=await eda.pcb_Drc.check(true,false,true);
const rat=await eda.pcb_Document.getRatlines();
return {
    version:await eda.sys_Environment.getEditorCurrentVersion(),
    drc:drc.map(g=>({name:g.name,nets:g.list.map(x=>x.name)})),
    ratlines:rat.total,nets:rat.items.map(x=>x.net).sort(),
    lines:(await eda.pcb_PrimitiveLine.getAll()).length,
    vias:(await eda.pcb_PrimitiveVia.getAll()).length
};
"""


def verify_format(bridge: Bridge, manifest: Path):
    result = {}
    profile = json.loads(manifest.read_text(encoding="utf-8-sig"))["profile"]
    for suffix, kind in (("epcb2", "boards"), ("esch2", "schematics"), ("ecfg", "boards")):
        (f,) = manifest.parent.rglob("*." + suffix)
        value = bridge.call("format", "validate", "--file", f.resolve().as_posix())
        require(
            value["ok"] and value["summary"]["warning"] == 0 and value["summary"]["error"] == 0,
            f"格式校验未通过 {suffix}",
        )
        for problem in value["problems"]:
            require(
                problem["code"] == "REF_UNVERIFIABLE" and problem["value"] in profile[kind],
                "跨文档引用未能核对",
            )
        result[suffix] = value["summary"]
    return result


def omit(template: Path, target: Path, item: str):
    return omit_set(template, target, (item,))


def omit_set(template: Path, target: Path, items: tuple[str, ...]):
    require(len(items) == len(set(items)), "移除列表有重复项")
    copy = copy_project(template, target)
    pcb = copy.parent / "pcb" / "PCB1.epcb2"
    data = pcb.read_bytes().splitlines(keepends=True)
    retained = []
    removed = []
    for row in data:
        header = json.loads(row.split(b"||", 1)[0])
        if header.get("id") in items and header["type"] in ("LINE", "VIA"):
            removed.append(header["id"])
            continue
        retained.append(row)
    require(sorted(items) == sorted(removed), "移除图元与测试清单不符")
    pcb.write_bytes(b"".join(retained))
    return copy


def validate_case(cli: Bridge, case: str, output: Path):
    net, fault, missing = CASES[case]
    board = load(EX / "splitlab.json")
    expected = board["source"]["project_sha256"]
    require(digest(MASTER) == expected, "样板原件摘要不匹配")
    study = study_for(Copper(board, net))
    signature = study.summary()["signature"][fault]
    predicts_open = "0" in signature
    with tempfile.TemporaryDirectory(dir=output, prefix=case) as tmp:
        example = omit(MASTER, Path(tmp) / "SplitLab", missing)
        fmt = verify_format(cli, example)
        with cli.session(example) as sid:
            result = cli.invoke(sid, CHECK)
    require(digest(MASTER) == expected, "样板原件发生变化")
    via = int(fault.startswith("V"))
    require(result["lines"] == 13 + via and result["vias"] == 1 - via, "客户端未读回预期的图元数")
    require(
        result["ratlines"] == int(predicts_open)
        and result["nets"] == ([net] if predicts_open else []),
        f"{case} 飞线与预测不一致 {result}",
    )
    return {
        "case": case,
        "net": net,
        "site": fault,
        "omitted": missing,
        "predicted_vector": signature,
        "expects_ratline": predicts_open,
        "observed": result,
        "format": fmt,
        "input_preserved": expected,
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--cli")
    parser.add_argument("--out", type=Path, required=True)
    args = parser.parse_args()
    bridge = Bridge(args.cli)
    require(not args.out.resolve().is_relative_to(MASTER.parent.resolve()), "输出不能在样板目录内")
    args.out.mkdir(parents=True, exist_ok=False)
    for case in CASES:
        row = validate_case(bridge, case, args.out)
        save_json(args.out / (case + ".json"), row)
        print(case, row["observed"], flush=True)


if __name__ == "__main__":
    main()
