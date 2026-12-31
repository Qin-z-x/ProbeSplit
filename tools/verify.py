"""One invocation for all portable checks. Does not open a native project or a browser."""

from __future__ import annotations

import argparse
import hashlib
import json
import shutil
import subprocess
import sys
import unittest
from pathlib import Path

from probesplit import ProbeError, __version__
from probesplit.board import load, read_json, require, save_json
from probesplit.bridge import digest
from probesplit.report import render
from tools import (
    blind_score,
    blind_web,
    check_extension,
    check_practice,
    check_web,
    compare_exports,
    contact_web,
    cross_score,
    cross_web,
    eight_web,
    fab_web,
    gap_score,
    ipc_web,
    motion_score,
    netcheck_web,
    omission_score,
    pack_lab,
    pair_score,
    recheck_cam,
    recheck_landings,
    recheck_partitions,
    recheck_stencil,
    recheck_trials,
    sheet_web,
    three,
    touch_score,
    zipopen_web,
)
from tools.demo import EX, ROOT, build


def native_records(cases):
    """Check the recorded observations, including an intentionally invisible omission."""
    source = digest(EX / "SplitLab" / "SplitLab.eprj3")
    require(
        source == read_json(ROOT / "evidence/splitlab-verified.json")["source_preserved"],
        "原生 SplitLab 与验证基线不符",
    )
    boards = {k: load(EX / f"{k}.json") for k in ("splitlab", "pulse")}
    for key, board in boards.items():
        proof = read_json(ROOT / f"evidence/{key}-verified.json")
        require(proof["old_checks"]["route_pads"] == len(board["pads"]), "改版焊盘基线不符")
        for stage in ("old_checks", "new_checks"):
            checks = proof[stage]
            require(
                all(checks[k] == 0 for k in ("drc", "schDrc", "ratlines")), f"回读状态不符 {stage}"
            )
        require(
            proof["gerber_flash_check"]
            == [{"pin": "PS1", "copper_mm": 0.8, "mask_mm": 0.9, "paste_flashes": 0}],
            "制造开窗记录不符",
        )
    observed = []
    for name, net, site, ratlines in [
        ("star_b", "STAR", "T03", 1),
        ("link_trunk", "LINK", "T03", 1),
        ("link_via", "LINK", "V01", 1),
        ("loop_lower", "LOOP", "T01", 0),
    ]:
        proof = read_json(ROOT / f"evidence/native/{name}.json")
        match = next(item for item in cases if item["name"] == "splitlab" and item["net"] == net)
        expected = match["signature"][site]
        actual = proof["observed"]
        expected_drc = [{"name": "Connection Error", "nets": [net]}] if ratlines else []
        require(
            (proof["case"], proof["net"], proof["site"], proof["input_preserved"])
            == (name, net, site, source)
            and proof["predicted_vector"] == expected
            and actual["ratlines"] == ratlines
            and actual["drc"] == expected_drc
            and proof["expects_ratline"] is bool(ratlines)
            and (expected != match["signature"]["OK"]) == bool(ratlines),
            f"缺铜记录与当前输入、预测或观测不符 {name}",
        )
        observed.append({"case": name, "ratlines": ratlines, "expected": expected})
    return observed


def metrics(bundle):
    """Don't pool repeated revisions into a physical success rate."""
    rows = []
    for case in bundle.cases:
        p = case["trial"]
        require(
            p["copper_match"]
            and p["deletion_match"]
            and p["false_unique"] == 0
            and p["observations"] == p["truth_retained"],
            f"真值未保留或误判 {case['title']}",
        )
        rows.append({"case": case["title"], "model": case["model"], **p})
    return rows


def verify(require_web=False):
    def stage(i, title):
        print(f"[{i}/20] {title}", flush=True)

    require(not sys.flags.optimize, "请关闭 -O 优化再验收")
    stage(1, "单元测试、反例与输入保护")
    suite = unittest.defaultTestLoader.discover(str(ROOT / "tests"), top_level_dir=str(ROOT))
    result = unittest.TextTestRunner(verbosity=1).run(suite)
    if result.skipped:
        require(
            not require_web
            and not shutil.which("node")
            and all(reason == "requires Node.js" for _, reason in result.skipped),
            "有必测项被跳过，请检查 Node.js 环境",
        )
        print(f"部分验收 · 未安装 Node.js，跳过 {len(result.skipped)} 个浏览器互验用例")
    passed = result.testsRun - len(result.skipped)
    require(passed > 0 and result.wasSuccessful(), "测试未完整通过")
    stage(2, "从原厂快照重建演示，核对网页和每步真值")
    bundle = build()
    html = render(bundle)
    require(
        html == (ROOT / "docs/index.html").read_text(encoding="utf-8"),
        "公开 HTML 与当前重建结果不一致",
    )
    rows = metrics(bundle)
    stage(3, "读取铜层、钻孔和飞针表，分别按 20 和 10 微米复算")
    manufacturing = recheck_cam.run(bundle)
    require(
        manufacturing == read_json(ROOT / "evidence/cam-check.json"), "制造文件复算与快照证据不符"
    )
    stage(4, "核对落针区、原生样板、缺铜、改版、钢网和十六区练习板，不启动 EDA")
    touches = recheck_landings.run()
    require(touches == read_json(ROOT / "evidence/landings.json"), "落针复算与记录不一致")
    native = native_records(manufacturing["cases"])
    stencils = recheck_stencil.run()
    sheet = check_practice.run()
    require(sheet == read_json(ROOT / "evidence/practice.json"), "练习板核对结果变化")
    stage(5, "翻转一次通断，逐项核对复核候选与追加步数")
    recovery = recheck_trials.run(bundle)
    require(recovery == read_json(ROOT / "evidence/rechecks.json"), "单次误读复核结果不符")
    stage(6, "读取原生缺铜试验，枚举双断边，检查同表反例")
    omissions = omission_score.replay()
    pairs = pair_score.replay()
    confirmations = recheck_partitions.run(bundle)
    require(confirmations == read_json(ROOT / "evidence/partitions.json"), "端点核对复算不一致")
    stage(7, "复算八份整板对照，枚举九端点分组并逐对核验")
    cross = cross_score.replay()
    clients = compare_exports.replay()
    pack_lab.check(ROOT / "docs/ProbeSplit-lab.zip")
    stage(8, "复算工位规划，独立核对四种板面限制与固定表笔")
    motion, paths = motion_score.verify(bundle, with_node=bool(shutil.which("node")))
    stage(9, "核对整板端点表，遍历九点的所有分组与每个记反位置")
    netcheck = netcheck_web.verify(with_node=bool(shutil.which("node")))
    stage(10, "用 Node.js 比较网页端与 Python 的每一步决策")
    book = sheet_web.verify(with_node=bool(shutil.which("node")))
    table = cross_web.verify(with_node=bool(shutil.which("node")))
    web = None
    if shutil.which("node"):
        web = check_web.main(bundle)
        web["practice"] = book
        web["cross"] = table
        web["motion"] = paths
        web["netcheck"] = netcheck.pop("web")
        print(
            f"练习板 {book['zones']} 区，{book['subsets']:,} 种测量集合，{book['manual']} 项手工输入与回放检查"
        )
    else:
        require(not require_web, "找不到 Node.js，不能运行必选的网页互验")
        print("部分验收 · 未发现 Node.js，已跳过网页脚本互验")
    stage(11, "重建制版包自查页，使用 Node.js 时与原始设计和制造图逐对复核")
    fab = fab_web.verify(with_node=web is not None)
    if web is not None:
        web["fabrication"] = fab
    stage(12, "以钻孔后的多边形复核同层间距，使用 Node.js 时逐条检查搭桥模拟")
    if web is not None:
        web["gaps"] = gap_score.verify()
    else:
        print("部分验收 · 同层间距网页互验与模拟需要 Node.js")
    stage(13, "重建八对挑战页，复核指定题库的最大发现次数和追加一笔的分组")
    budget = eight_web.verify(with_node=web is not None)
    if web is not None:
        web["eight"] = budget
    else:
        print("部分验收 · 八对挑战已核对页面，试验与上限互验需要 Node.js")
    stage(14, "重建开路台，交叉检查区间、钻孔后分组、所有测量路径和副本")
    open_study = zipopen_web.verify(with_node=web is not None)
    if web is not None:
        web["zip_open"] = open_study
    else:
        print("部分验收 · 已重建开路台页面，其余几何与测量路径互验需要 Node.js")
    stage(15, "复核双面开窗、孔边、可放半径、临界假设和测量路径")
    contact = contact_web.verify(with_node=web is not None)
    if web is not None:
        web["contact"] = contact
    else:
        print("部分验收 · 仅重建落针页面，几何与路径复算需要 Node.js")
    stage(16, "从 44 份制版图核对通断、可分组、固定表、自适应决策和误读")
    blind = blind_score.replay()
    checked_blind = blind_web.verify(with_node=web is not None)
    if web is not None:
        web["blind"] = checked_blind
    else:
        print("部分验收 · 已重建盲测页面，网页读数和删行互验需要 Node.js")
    stage(17, "核查持续接触不良、换面复测、同表解释及逐笔续测")
    if web is not None:
        web["contact_review"] = touch_score.replay()["summary"]
    else:
        print("部分验收 · 接触复测与记录回放需要 Node.js")
    stage(18, "对照独立 IPC 网表、飞针表和实际导出铜图，复核最小方案和并列解")
    ipc = ipc_web.verify(with_node=web is not None)
    if web is not None:
        web["ipc"] = ipc
    else:
        print("部分验收 · 仅重建 IPC 页，其余文件交叉核对和最小方案互验需要 Node.js")
    stage(19, "从原始几何复算首页三例，逐笔对照网页版的九种结果")
    trials = three.run()
    if web is not None:
        replay = subprocess.run(
            ["node", "tools/three.cjs", "--json"], cwd=ROOT, stdout=subprocess.PIPE, check=True
        )
        require(json.loads(replay.stdout) == trials, "首页演示的测量对、读数或结果不同")
        web["three"] = {k: len(v) for k, v in trials.items()}
    stage(20, "逐文件核对本地扩展包，复算换网、阻焊变更和存档网表差异")
    adapter = check_extension.replay(with_node=web is not None)
    return {
        "schema": "probesplit.verification/1",
        "extension": adapter,
        "examples": trials,
        "version": __version__,
        "method": "saved inputs and simulation",
        "physical_test": False,
        "eda_reopened": False,
        "unit_tests": passed,
        "html_sha256_lf": hashlib.sha256(html.encode()).hexdigest(),
        "manufacturing_bits": manufacturing["total_bits"],
        "recorded_native_omissions": native,
        "stencil_checks": stencils,
        "practice": sheet["summary"],
        "nominal_landings": touches["summary"],
        "misread_recovery": recovery["summary"],
        "partition_checks": confirmations["summary"],
        "omission_trials": omissions["summary"],
        "paired_trials": pairs["summary"],
        "cross_checks": cross["summary"],
        "client_checks": clients["summary"],
        "motion_checks": motion,
        "netcheck": netcheck,
        "blind": {k: blind[k] for k in ("counts", "verification", "cross_second")},
        "web": web,
        "summary": {
            k: sum(r[k] for r in rows)
            for k in ("trials", "observations", "truth_retained", "false_unique")
        },
        "models": rows,
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--require-web", action="store_true", help="缺少 Node.js 时返回失败")
    parser.add_argument("--out", type=Path, help="另存结果到全新 JSON 文件")
    args = parser.parse_args()
    try:
        if args.out:
            require(not args.out.exists(), "目标已存在，请换新文件名")
        report = verify(args.require_web)
        if args.out:
            save_json(args.out, report)
    except (ProbeError, OSError) as exc:
        print(f"未通过 · {exc}", file=sys.stderr)
        return 1
    summary = report["summary"]
    print(
        f"通过 {report['unit_tests']} 项测试，{len(report['models'])} 组模型，"
        f"制造文件 {report['manufacturing_bits']} 位复算一致"
    )
    print(
        f"模拟读数步骤保留真值 {summary['truth_retained']}/{summary['observations']}，"
        f"错误唯一定位 {summary['false_unique']}。不代表实物测试。"
    )
    checks = report["misread_recovery"]
    blind = report["blind"]["counts"]
    print(f"盲测 {blind['boards']} 份原生样板、{blind['pairs']:,} 对端点，未做实物电测。")
    print(
        f"单次注错后恢复原有分组 {checks['restored_after_strict']} 条路径，复核时错误唯一定位 {checks['false_unique']} 次。"
    )
    parts = report["partition_checks"]
    tables = report["netcheck"]["tables"]
    print(
        f"整板端点核对 {sum(t['tested_records'] for t in tables):,} 份模型记录，"
        f"验证 {sum(t['omitted'] for t in tables)} 个删行反例。"
    )
    print(
        f"双断边模拟 {parts['double']} 组。端点核对发现冲突 {parts['incompatible']} 组，"
        f"另有 {parts['indistinguishable_from_model']} 组与模型中的通断表相同。"
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
