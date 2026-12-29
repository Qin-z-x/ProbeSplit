"""Challenge the fixed tables against every partition of the nine public pads."""

from __future__ import annotations

import argparse
from collections import Counter, deque
from itertools import combinations
from pathlib import Path

from probesplit.audit import audit
from probesplit.audit_input import read_export
from probesplit.board import load, read_json, require, save_json
from probesplit.motion import Access
from probesplit.netcheck import alternative, make_table
from probesplit.netcheck_review import from_artwork, review
from tools.cross_score import DATA, REFERENCE, ROOT, SETTINGS, partitions

PROOF = ROOT / "evidence/netcheck.json"


def _signature(grouping, edges):
    return tuple(grouping[i] == grouping[j] for i, j in edges)


def _witnesses(table, universe, design_bits):
    edges = table["tests"]
    removed = []
    for row in range(1, 1 + len(edges)):
        test = alternative(table, row)
        other = test["other"]
        require(_signature(other, universe) != design_bits, "删行反例实际等于设计")
        left = list(table["expected"])
        right = list(_signature(other, edges))
        for bits, key in [(left, "flip_design"), (right, "flip_other")]:
            require(len(test[key]) <= table["errors"] and row not in test[key], "反例超出容错范围")
            for n in test[key]:
                bits[n - 1] = not bits[n - 1]
            bits.pop(row - 1)
        require(left == right, f"删去第 {row} 行后仍能区分所举反例")
        removed.append(test)
    return removed


def exhaust(board, table):
    """All true partitions, including arbitrary simultaneous splits and merges.

    Compute truth on all 36 pairs without using the tested table to classify.
    A flip in the actual record is applied before passing it to the user API.
    """
    mapping = {p["label"]: p["net"] for p in board["pads"]}
    labels = [p["label"] for p in table["points"]]
    all_edges = list(combinations(range(len(mapping)), 2))
    require(sorted(labels) == sorted(mapping) and len(all_edges) == 36, "端点集合有误")
    design = _signature([mapping[name] for name in labels], all_edges)
    rows = table["tests"]
    picks = [all_edges.index(tuple(row)) for row in rows]
    require([design[i] for i in picks] == table["expected"], "读数表设计位有误")
    n, errors = len(rows), table["errors"]
    distances: Counter[int] = Counter()
    total = accepted = wrong_accept = wrong_reject = incompatible = 0
    for code in partitions(len(mapping)):
        truth = _signature(code, all_edges)
        same = truth == design
        bits = [truth[i] for i in picks]
        distances[sum(a != b for a, b in zip(bits, table["expected"], strict=True))] += 1
        words = ["closed" if bit else "open" for bit in bits]
        for change in range(-1, n if errors else 0):
            if change >= 0:
                words[change] = "open" if bits[change] else "closed"
            answer = review(table, words)
            if change >= 0:
                words[change] = "closed" if bits[change] else "open"
            total += 1
            match = answer["status"] == "match"
            accepted += match
            wrong_accept += match and not same
            wrong_reject += not match and same
            incompatible += answer["status"] not in ("match", "different") or not answer["complete"]
            if "explanation" in answer:
                reason = answer["explanation"]
                example = reason["example"]
                require(
                    example is not None and _signature(example, all_edges) != design,
                    "给出的解释与设计没有区别",
                )
                fit = _signature(example, rows)
                flip = reason["example_flip"]
                require(
                    all(
                        (val != (i == change)) == (fit[i] != (i + 1 == flip))
                        for i, val in enumerate(bits)
                    ),
                    "给出的示例分组无法解释读数",
                )
    require(total == 21147 * (1 + n * errors), "没有覆盖全部九点分组和可用的错误位置")
    require(wrong_accept == wrong_reject == incompatible == 0, "存在误判或错误拒绝")
    distance = min(x for x in distances if x)
    require(distance == 2 * errors + 1 and distances[0] == 1, "设计字与其它分组的间距不符")
    return {
        "partitions": sum(distances.values()),
        "all_pairs": len(all_edges),
        "tested_records": total,
        "single_flips": total - sum(distances.values()),
        "agreement_records": accepted,
        "false_agreements": wrong_accept,
        "false_rejections": wrong_reject,
        "spurious_conflicts": incompatible,
        "minimum_distance_from_design": distance,
        "histogram": {str(i): v for i, v in sorted(distances.items())},
        "deletions": _witnesses(table, all_edges, design),
    }


def readings_for(board, directory, table):
    raw = read_export(directory, board)
    data = audit(board, raw)
    words = from_artwork(table, data)
    result = review(table, words)
    baseline = data["status"] == "same_partition"
    require(result["status"] == ("match" if baseline else "different"), "制造图与端点核对有冲突")
    return {
        "values": words,
        "verdict": data["verdict"],
        "status": result["status"],
        "selected_disagreements": result["disagreements"],
        "all_disagreements": data["counts"]["open"] + data["counts"]["short"],
    }


def file_runs(table, board):
    output = {}
    updated = DATA.parent / "client148"
    other = load(updated / "board.json")
    newer = make_table(other, errors=table["errors"])
    for key in ("tests", "expected", "points", "sets", "bound"):
        require(newer[key] == table[key], "客户端升级改变了测量表")
    for name in SETTINGS:
        output[name] = readings_for(board, DATA / name, table)
        again = readings_for(other, updated / name, newer)
        require(again == output[name], f"{name} 的两个客户端结果不一致")
    require(output["K04"]["status"] == "different", "漏掉了同导通对数的混合变化")
    require(
        output["K05"]["status"] == "match" and output["K05"]["verdict"] == "changed_copper",
        "冗余缺铜不能由通断证明",
    )
    return output


def _require_paths(net, tests, capacity):
    """Independent edge-disjoint path test from one root to every other node."""
    members = set(net)
    links = {node: Counter() for node in net}
    for a, b in tests:
        if a in members and b in members:
            links[a][b] += 1
            links[b][a] += 1
    for target in net[1:]:
        residual = {node: counts.copy() for node, counts in links.items()}
        for _ in range(capacity):
            route = {net[0]: None}
            queue = deque([net[0]])
            while queue and target not in route:
                node = queue.popleft()
                for nxt, left in residual[node].items():
                    if left > 0 and nxt not in route:
                        route[nxt] = node
                        queue.append(nxt)
            require(target in route, "网内存在覆盖不足的切分")
            end = target
            while end != net[0]:
                start = route[end]
                residual[start][end] -= 1
                residual[end][start] += 1
                end = start


def check_structure(table):
    """A sufficiently covered split or whole-net merge catches every alternative."""
    require(not table["blocked"], "没有完整测量表")
    sets = table["sets"]
    owner = {node: group for group, net in enumerate(sets) for node in net}
    demand = 2 * table["errors"] + 1
    for net in sets:
        _require_paths(net, table["tests"], demand)
    cross = Counter(
        tuple(sorted((owner[a], owner[b]))) for a, b in table["tests"] if owner[a] != owner[b]
    )
    require(
        all(cross[pair] >= demand for pair in combinations(range(len(sets)), 2)),
        "网间存在覆盖不足的合并",
    )


def larger():
    """Do not enumerate large partitions. Check all cuts via integer flows instead."""
    samples = {}
    for name in ("pulse", "pulse-ground", "practice"):
        board = load(REFERENCE.parent / (name + ".json"))
        source = "practice-cam" if name == "practice" else "cam/" + name
        isolated = name != "practice"
        art = read_export(REFERENCE.parent / source, board)
        actual = audit(
            board, art, fine_um=20 if name == "practice" else 10, isolate_unnamed=isolated
        )
        same = actual["status"] == "same_partition"
        checks = []
        for errors in (0, 1):
            table = make_table(board, errors=errors, isolate_unnamed=isolated)
            check_structure(table)
            values = from_artwork(table, actual)
            looked = review(table, values)
            require(looked["status"] == ("match" if same else "different"), "较大样板结果不符")
            n = len(table["tests"])
            for i in range(1, n + 1):
                alternative(table, i)
            checks.append(
                {
                    "errors": errors,
                    "bound": table["bound"],
                    "table": table["id"],
                    "checks": n,
                    "selected_changes": len(looked["disagreements"]),
                }
            )
        samples[name] = {
            "verdict": actual["verdict"],
            "counts": actual["counts"],
            "isolated": actual["isolated_by_request"],
            "tables": checks,
        }
    return samples


def run():
    board = load(REFERENCE)
    out = {
        "schema": "probesplit.netcheck-score/1",
        "physical_test": False,
        "data": "SplitLab",
        "sources": ["4.1.140", "4.1.148"],
        "results": [],
    }
    for errors in (0, 1):
        table = make_table(board, errors=errors)
        check_structure(table)
        blocked = make_table(board, errors=errors, access=Access("same"))
        require(blocked["blocked"] is not None, "不能忽略同面限制")
        proof = exhaust(board, table)
        require(len(table["tests"]) == (23 if errors else 9), "不符合预定笔数")
        out["results"].append(
            {
                "table": table,
                "exhaustive": proof,
                "exports": file_runs(table, board),
                "same_face_limit": alternative(blocked),
            }
        )
    out["additional_boards"] = larger()
    return out


def main():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--out", type=Path, help="保存新文件。不指定时对照仓库的复算记录")
    args = ap.parse_args()
    result = run()
    for row in result["results"]:
        table, proof = row["table"], row["exhaustive"]
        print(
            f"{len(table['tests'])} 笔 / {proof['tested_records']} 份记录 / "
            f"{len(proof['deletions'])} 个删行反例 / "
            f"最小差 {proof['minimum_distance_from_design']} 笔"
        )
    if args.out:
        save_json(args.out, result)
    else:
        require(result == read_json(PROOF), "复算记录与本地文件不同")
        print("两版导出、全分组与现有记录一致")


if __name__ == "__main__":
    main()
