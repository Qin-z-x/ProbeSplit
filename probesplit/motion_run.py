"""Contact-aware CLI report and nominal measurement log."""

from __future__ import annotations

from dataclasses import asdict

from .board import fingerprint, require
from .motion import Access, Problem
from .session import session_id

METHODS = {"original": "原推荐", "readings": "读数优先", "landings": "落针优先"}


def case_for(board, copper, study):
    return {
        "model": session_id(board, study),
        "board": fingerprint(board),
        "net": study.topo.net,
        "title": f"{board['name']} · {study.topo.net}",
        "matrix": study.summary(),
        "contacts": {p: copper.contacts[p] for p in study.labels},
        "sites": [asdict(s) for s in study.topo.sites],
        "truth": study.keys[1 if len(study.keys) > 1 else 0],
    }


def walk(matrix, tree, *, truth=None, readings=()):
    """Run a prefix of the tree. Never use a simulated truth to select a test."""
    require(truth is None or not readings, "不能混合模拟与手动读数")
    require(truth is None or truth in matrix["hypotheses"], "模拟编号不在本次假设中")
    history = []
    node = tree
    previous = set()
    landings = mixed = 0
    action = None
    while "test" in node:
        index = node["test"]
        pair = list(matrix["tests"][index])
        pose = set(zip(pair, node["faces"], strict=True))
        action = {
            "pair": pair,
            "faces": node["faces"],
            "kept": [list(p) for p in sorted(pose & previous)],
            "new": len(pose - previous),
        }
        if truth is not None:
            value = "closed" if matrix["signature"][truth][index] == "1" else "open"
        elif len(history) < len(readings):
            value = readings[len(history)]
            require(value in ("open", "closed"), "请输入 open 或 closed")
        else:
            break
        history.append(
            {**action, "value": value, "source": "simulation" if truth is not None else "manual"}
        )
        landings += action["new"]
        mixed += int(node["faces"][0] != node["faces"][1])
        previous = pose
        node = node[value]
        action = None
    require(len(readings) <= len(history), "当前接触条件下已无有效测量，输入的读数过多")
    return {
        "steps": history,
        "next": action,
        "remaining": node.get("remaining"),
        "landings": landings,
        "mixed": mixed,
        "simulated_truth": truth,
    }


def pose_text(item):
    return " + ".join(
        f"{label} L{face}" for label, face in zip(item["pair"], item["faces"], strict=True)
    )


def caption(payload):
    p = payload["profile"]
    lines = [
        f"{payload['net']} · {len(payload['matrix']['hypotheses'])} 种假设等权 · L1 顶面 / L2 底面",
        f"可辨类别 {p['before']['classes']} → {p['after']['classes']} · 少区分 {p['lost']} 对假设 · 可用测点对 {p['available_pairs']}",
        "首笔两次落针，同一板面同一端点可留一支。等权合计，未测工时。",
    ]
    if p["after"]["classes"] <= 1:
        lines.append("当前没有可区分的候选对。零读数不代表没有故障。")
    if not p["exact"]:
        lines.append("达到搜索上限，保留原推荐，未证明最优。")
    for method, item in p["plans"].items():
        t = item["totals"]
        lines.append(
            f"{METHODS[method]} · 最多 {item['worst']} 笔 · 合计 {t['readings']} 笔 / {t['landings']} 次落针 / {t['mixed']} 笔跨面"
        )
    run = payload["run"]
    lines.append(
        METHODS[payload["strategy"]]
        + (f" · 模拟 {run['simulated_truth']}" if run["simulated_truth"] else " · 按建议逐笔输入")
    )
    for i, step in enumerate(run["steps"], 1):
        lines.append(
            f"{i}  {pose_text(step)}  {'通' if step['value'] == 'closed' else '断'}  新落针 {step['new']}"
        )
    if step := run["next"]:
        lines.append(f"下一笔  {pose_text(step)}  新落针 {step['new']}")
    else:
        lines.append("在当前限制下保留 " + " / ".join(run["remaining"]))
    lines.append(
        "仅适用于断电、无外接的未装件裸板。请核对开窗与可达性。按读数正确、正常或清单内单开路推演。"
    )
    return "\n".join(lines)


def plan_report(case, access, *, strategy=None, truth=None, readings=()):
    matrix = case["matrix"]
    p = Problem(matrix, case["contacts"], access).plan()
    chosen = strategy or ("landings" if p["exact"] else "original")
    require(chosen in p["plans"], "超过精确搜索上限，请用 original 策略")
    run = walk(matrix, p["plans"][chosen]["tree"], truth=truth, readings=readings)
    log = {
        "schema": "probesplit.log/1",
        "net": case["net"],
        "model": case["model"],
        "blocked": p["blocked"],
        "readings": [{k: row[k] for k in ("pair", "value", "source")} for row in run["steps"]],
    }
    return {
        "schema": "probesplit.motion/1",
        "physical_test": False,
        **{k: case[k] for k in ("board", "net", "model", "matrix", "contacts")},
        "profile": p,
        "strategy": chosen,
        "run": run,
        "log": log,
    }


def process(args, board, copper, study):
    if args.html:
        require(
            not args.html.exists() and args.html.suffix.lower() == ".html", "请指定新的 .html 文件"
        )
        require(
            not args.output
            or not args.output.exists()
            and args.html.resolve() != args.output.resolve(),
            "请使用两个未占用的输出路径",
        )
    if args.hold:
        require(args.hold[1] in ("1", "2"), "固定表笔的板面须为 1 或 2")
    access = Access(
        args.access,
        (args.hold[0], int(args.hold[1])) if args.hold else None,
        args.min_diameter,
        tuple(args.block),
    )
    case = case_for(board, copper, study)
    payload = plan_report(
        case, access, strategy=args.strategy, truth=args.truth, readings=args.read
    )
    message = caption(payload)
    if args.html:
        from .motion_page import write_page

        write_page(args.html, board, case, payload)
        message += "\n已生成本地工位页，含板图与读数，请按权限保管。"
    return payload, message
