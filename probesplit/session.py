"""Bind a diagnosis and its evidence to one board and one fixed fault universe."""

from __future__ import annotations

from .board import fingerprint, require, text
from .copper import Copper
from .decision import Reading, Study


def study_for(copper: Copper, spec: dict | None = None):
    topology = copper.build(spec)
    first = spec.get("order", []) if spec else []
    require(isinstance(first, list) and all(text(name) for name in first), "测点顺序格式错误")
    names = set(topology.terminals) - set(topology.blocked)
    require(set(first) <= names, "固定测点不在本版或已禁测")
    return Study(topology, [*first, *sorted(names - set(first))])


def session_id(board: dict, study: Study):
    # Explicitly binds to geometry, label order, solver sites, and measurement vectors.
    return fingerprint(
        [fingerprint(board), study.topo.freeze(), study.labels, study.summary()["signature"]]
    )


def save_evidence(
    board: dict, study: Study, rows: list[Reading], block: list[str], *, allow_one_error=False
):
    return {
        "schema": "probesplit.log/2" if allow_one_error else "probesplit.log/1",
        **({"policy": "one-error"} if allow_one_error else {}),
        "model": session_id(board, study),
        "net": study.topo.net,
        "blocked": sorted(set(block)),
        "readings": [
            {
                "pair": list(r.pair),
                "value": r.value,
                "source": r.source,
                **({"inverted": True} if r.inverted else {}),
            }
            for r in rows
        ],
    }


def recheck_policy(log: dict) -> bool:
    require(isinstance(log, dict), "回放记录应为 JSON 对象")
    if log.get("schema") == "probesplit.log/1" and "policy" not in log:
        return False
    require(
        log.get("schema") == "probesplit.log/2" and log.get("policy") == "one-error",
        "回放模式或版本不受支持",
    )
    return True


def read_evidence(log: dict, board: dict, study: Study) -> tuple[list[Reading], list[str]]:
    recheck_policy(log)
    require(
        log.get("model") == session_id(board, study) and log.get("net") == study.topo.net,
        "回放记录与板卡、测点顺序或假设集不符",
    )
    disabled = log.get("blocked")
    rows = log.get("readings")
    require(isinstance(disabled, list) and all(p in study.labels for p in disabled), "禁测列表无效")
    require(isinstance(rows, list) and len(rows) <= 512, "记录数无效（最多 512 条）")
    history = []
    for r in rows:
        require(
            isinstance(r, dict)
            and r.get("value") in ("open", "closed", "skip")
            and isinstance(r.get("pair"), list)
            and len(r["pair"]) == 2,
            "回放记录含无效读数",
        )
        pair = study.normalize((r["pair"][0], r["pair"][1]))
        source = r.get("source", "import")
        require(source in ("manual", "simulation", "import"), "未知读数来源")
        inverted = r.get("inverted", False)
        require(
            type(inverted) is bool
            and (not inverted or (source == "simulation" and r["value"] != "skip")),
            "模拟翻转标识不符",
        )
        history.append(Reading(pair, r["value"], source, inverted))
    return history, disabled


def report_text(study: Study, result: dict) -> str:
    s = study.summary()
    m = s["metrics"]
    rows = [
        f"{s['net']} · {len(s['terminals'])} 个可测点 · {len(study.keys)} 种假设（含 OK）",
        f"可辨类别 {m['classes']}   可区分 {m['distinguished']}/{m['pairs']} 对假设",
        "端点  " + "  ".join(study.labels),
    ]
    for p, reason in study.topo.blocked.items():
        rows.append(f"排除 {p}  {reason}")
    if s["hidden"]:
        rows.append("与无故障不可区分  " + "、".join(s["hidden"]))
    for note in s["notes"]:
        rows.append("注意  " + note)
    if len(study.columns) <= 28:
        rows.append(
            "指纹顺序（1 通、0 断）  " + "  ".join("↔".join(pair) for pair in study.columns)
        )
        for group in s["equivalence"]:
            rows.append(f"  {s['signature'][group[0]]}  {' / '.join(group)}")
    for i, step in enumerate(result["history"], 1):
        word = {"closed": "通", "open": "断", "skip": "跳过"}[step["value"]]
        rows.append(f"#{i}  {' ↔ '.join(step['pair'])}  {word}    余 {step['remaining']} 种")
    state = result["state"]
    if result["recheck"]:
        rows.append("一次误读复核 · 整轮至多一条通断读数有误，未改写原记录。")
        rows.append("逐条都吻合  " + (" / ".join(result["exact"]) or "无"))
        for event in result["exceptions"]:
            rows.append(f"仅与第 {event['row']} 条不符  " + " / ".join(event["hypotheses"]))
        if result["exceptions"] and not result["exact"]:
            rows.append("没有完全相符的假设，请重新落针复测可疑读数。")
    elif state == "unique" and result["additional"]:
        rows.append(
            f"若有一条误读，另有 {result['additional']} 种可能。可加 --allow-one-error 复核。"
        )
    if state == "conflict":
        numbers = "、".join("#" + str(i) for i in result["conflict"])
        rows.append(f"证据冲突 · 复测 {numbers}，核对探针接触、板号和多故障可能。")
    else:
        rows.append("候选  " + " / ".join(result["remaining"]))
        if result["next"]:
            n = result["next"]
            description = (
                f"到可辨类别最坏还需 {n['worst']} 次"
                if n["worst"] is not None
                else "按可辨类别均衡拆分"
            )
            if result["recheck"]:
                rows.append("复核允许同一假设在两种结果下都保留。重复测量时请重新落针。")
            rows.append(f"建议测量  {' ↔ '.join(n['pair'])}   {description}")
            rows.append(f"若通  {' / '.join(n['closed'])}    若断  {' / '.join(n['open'])}")
        elif state == "unique":
            rows.append("在所列单开路模型内唯一，不能排除模型外故障。")
        elif state == "blocked":
            rows.append("可用测量不足。恢复禁测点或跳过的测量。")
        else:
            rows.append("现有测点无法继续区分，保留整组候选。")
    if proof := result["witness"]:
        rows.append(
            f"端点核对 · 直接测过 {proof['direct']} 对，计入组内连通及组间断开后已知 "
            f"{proof['known']}/{proof['total']} 对。仅适用于稳定、无误的通断读数。"
        )
        if not proof["needed"]:
            rows.append("可测端点通断表已核齐。相同通断表仍可能对应不同缺陷或多处断开。")
        if proof["checks"]:
            check = proof["checks"][0]
            target = "通" if check["value"] == "closed" else "断"
            rows.append(
                f"建议补测 {' ↔ '.join(check['pair'])}，预期{target}。"
                f"若逐次相符且测点可用，核齐还需 {proof['needed']} 次。"
            )
        if proof["unavailable"]:
            rows.append(f"有 {proof['unavailable']} 次核对受限，需恢复禁测点或跳过的测量。")
    return "\n".join(rows)
