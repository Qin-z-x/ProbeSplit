"""Build the stand-alone public workbench from checked-in native observations."""

from __future__ import annotations

from argparse import ArgumentParser
from copy import deepcopy
from pathlib import Path

from probesplit import ProbeError
from probesplit.board import load, read_json, save_json
from probesplit.copper import Copper
from probesplit.eco import verify_revision
from probesplit.planner import Rules
from probesplit.report import Bundle, write_report
from probesplit.survey import summarize

ROOT = Path(__file__).resolve().parents[1]
EX = ROOT / "examples"


def pair(bundle, name, net, spec, truth, before_title, after_title, aliases):
    before, after = load(EX / f"{name}.json"), load(EX / f"{name}-ps1.json")
    evidence = read_json(ROOT / "evidence" / f"{name}-verified.json")
    verified = verify_revision(before, after, net, spec, Rules())
    if not all(evidence.get(k) == v for k, v in verified.items()):
        raise ValueError("Snapshot and comparison evidence disagree")
    link = {
        "base": len(bundle.cases),
        "revised": len(bundle.cases) + 1,
        "proof": verified,
        "flash": evidence["gerber_flash_check"][0],
    }
    a = bundle.add(
        before,
        net,
        spec=spec,
        title=before_title,
        truth=truth,
        verify=True,
        compare=link,
        guide="先模拟主干开路，再看为什么全部读数也分不开主干和过孔。",
        aliases=aliases,
    )
    b = bundle.add(
        after,
        net,
        spec=verified["fixed_sites"],
        title=after_title,
        truth=truth,
        compare=link,
        verify=True,
        guide="用与原板相同的截面，观察新增测点怎样消除歧义。",
        aliases=aliases,
    )
    if a["matrix"]["metrics"] != verified["before"] or b["matrix"]["metrics"] != verified["after"]:
        raise ValueError("Comparison is not on identical sites")


def build(*, attach_cam=True):
    bundle = Bundle()
    fixed = read_json(EX / "bat.sites.json")
    bat_names = {
        "A": "C2.1 支路",
        "B": "U1.3 支路",
        "C": "J2.1 支路",
        "D": "JP1.1 支路",
        "T": "主干开路",
        "V": "过孔失联",
    }
    pair(bundle, "pulse", "BAT", fixed, "T", "BAT · 四点原板", "BAT · 增加 PS1", bat_names)
    coupon = load(EX / "splitlab.json")
    bundle.add(
        coupon,
        "STAR",
        truth="T03",
        title="STAR · 三支路",
        verify=True,
        aliases={"T01": "A1 左臂", "T02": "C1 上臂", "T03": "B1 右臂"},
        guide="A1 与 B1 断，A1 与 C1 通，试着找出唯一可能的支路。",
    )
    bundle.add(
        coupon,
        "LOOP",
        truth="T01",
        title="LOOP · 并联盲区",
        verify=True,
        aliases={"T01": "下支路", "T02": "上支路"},
        guide="任一支路开路仍能导通。输入一次断，看看单故障模型能否解释。",
    )
    pair(
        bundle,
        "splitlab",
        "LINK",
        None,
        "T03",
        "LINK · 跨层原板",
        "LINK · 增加 PS1",
        {
            "T01": "B2 支路",
            "T02": "A2 支路",
            "T03": "顶层主干",
            "T04": "D2 支路",
            "T05": "C2 支路",
            "V01": "过孔失联",
        },
    )
    extra = deepcopy(fixed)
    extra["sites"].append({"key": "T2", "kind": "trace", "layer": 1, "xy": [11.402009, 19.8]})
    bundle.add(
        load(EX / "pulse-ps1.json"),
        "BAT",
        spec=extra,
        title="BAT · 新增反例 T2",
        truth="T2",
        aliases={**bat_names, "T2": "测点与过孔之间"},
        verify=True,
        guide="在 PS1 和过孔之间再设一个裂纹，原先的 21/21 不再适用于这个扩大后的故障集合。",
    )
    board = load(EX / "pulse.json")
    for net in sorted({t["net"] for t in board["traces"]} - {"BAT", "GND"}):
        bundle.add(
            board,
            net,
            verify=True,
            title=f"{net} · 自动取样",
            guide="由铜几何自动选择代表截面，改变读数或禁测条件可重新选测。",
        )
    if attach_cam:
        proof = read_json(ROOT / "evidence" / "cam-check.json")
        for model, record in zip(bundle.cases, proof["cases"], strict=True):
            if (
                record["model"] != model["model"]
                or record["signature"] != model["matrix"]["signature"]
                or record["pitches_um"] != [20, 10]
                or record["bits_per_pitch"] != sum(map(len, record["signature"].values()))
            ):
                raise ValueError("Re-run the manufacturing check for these snapshots")
            model["manufacturing"] = {k: record[k] for k in ("pitches_um", "bits_per_pitch")}
    try:
        Copper(board, "GND")
    except ProbeError as exc:
        summarize(bundle, board, {"GND": str(exc)})
    else:
        raise ValueError("GND no longer rejected; include it in the checked cases")
    summarize(bundle, coupon, {})
    return bundle


if __name__ == "__main__":
    p = ArgumentParser(description=__doc__)
    p.add_argument("output", type=Path)
    p.add_argument("--data", type=Path, help="Optional test bundle")
    args = p.parse_args()
    workbench = build()
    if args.data:
        save_json(args.data, workbench.data())
    write_report(args.output, workbench)
