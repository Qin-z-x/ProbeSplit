"""Exhaustively check contact re-tests against independent, face-specific truth tables."""

from __future__ import annotations

import argparse
import json
import subprocess
from collections import Counter
from dataclasses import dataclass
from functools import lru_cache
from itertools import combinations, product

from probesplit.board import read_json, require, save_json
from tools.contact_samples import examples
from tools.contact_score import PROOF as CONTACT
from tools.contact_score import can, compare, limits
from tools.fab_samples import ROOT, encode
from tools.zipopen_policy import MODES

PROOF = ROOT / "evidence/touch.json"
DIAMETERS = (100, 200, 300, 400, 600)
BOARDS = ("148-K01", "148-K05", "148-K07", "Pulse", "Practice")
Pose = tuple[int, int, int]
Loss = tuple[str, int | None]
Case = str | Loss


def minimum(patterns):
    """Try complete trees by increasing height. Rows may be indistinguishable."""
    rows = tuple(sorted(set(patterns)))
    if len(rows) <= 1:
        return 0
    require(len({len(row) for row in rows}) == 1 and len(rows) <= 5, "复核分组数量或长度错误")
    # Consider every distinct bipartition, including complements only once.
    all_rows = frozenset(range(len(rows)))
    splits = {frozenset(i for i, x in enumerate(col) if x == col[0]) for col in zip(*rows)}

    @lru_cache(None)
    def possible(group, h):
        if len(group) <= 1:
            return True
        if len(group) > 2**h:
            return False
        for side in splits:
            yes = group & side
            if yes and yes != group and possible(yes, h - 1) and possible(group - yes, h - 1):
                return True
        return False

    for height in range(1, len(rows)):
        if possible(all_rows, height):
            return height
    raise ValueError("复核真值表存在无法分开的独立分组")


def possibilities(pads, mode, d):
    table = {}
    for j, (a, b) in enumerate(combinations(pads, 2)):
        for x, y in product(a["faces"], b["faces"]):
            faces = x["face"], y["face"]
            if can(*faces, mode):
                low, _ = limits(x, y)
                if low >= d * 500 + 55000:
                    table[(j, *faces)] = low
    return table


def losses(pads):
    contact = []
    for p in pads:
        sides = {f["face"] for f in p["faces"]}
        contact.append((p["name"], None))
        if len(sides) > 1:
            contact.extend((p["name"], s) for s in sorted(sides))
    return tuple(contact)


def value(case, position, mx):
    j, a, b = position
    if isinstance(case, str):
        return mx["signature"][case][j] == "1"
    terminal, face = case
    # A perfect network, with every measurement through this contact forced open.
    used = set(zip(mx["tests"][j], (a, b)))
    return not any((terminal, s) in used for s in ([face] if face else [1, 2]))


def members(report, board, lost):
    require(type(report["board"]) is bool, "复测分组没有表明铜路假设")
    indices = report["loss"]
    require(
        len(indices) == len(set(indices))
        and all(type(i) is int and 0 <= i < len(lost) for i in indices),
        "接触解释索引有误",
    )
    return frozenset([*(board if report["board"] else []), *(lost[i] for i in indices)])


def by_readings(actual, cols):
    groups = {}
    for k, values in actual.items():
        bits = tuple(values[pos] for pos in cols)
        groups.setdefault(bits, set()).add(k)
    return {frozenset(group) for group in groups.values()}


def depth_after(actual, query, cols):
    return 1 + max(
        minimum(tuple(v[q] for q in cols) for v in actual.values() if v[query] == side)
        for side in (False, True)
    )


@dataclass
class Trial:
    mx: dict
    viable: dict
    counts: Counter

    def walk(self, node, actual, *, observed=(), has_open=False, reviewing=False, initial=None):
        """Enumerate conditions compatible with this exact prefix, including silent ones."""
        c = self.counts
        c["states"] += 1
        require(actual, "复核出现不可达读数路径")
        board = {k for k in actual if isinstance(k, str)}
        bad = set(actual) - board
        frozen = set(node["board"])
        require(
            len(node["board"]) == len(frozen) and frozen == (initial if reviewing else board),
            "主记录铜路解释有误",
        )
        info = node["review"]
        require((info is not None) == has_open, "未严格按断读数启用复核")
        query = tuple(node["query"]) if "query" in node else None
        if query:
            require(
                query in self.viable and query not in observed, "复测使用不合法的落针面，或重复测量"
            )
            require("open" in node and "closed" in node, "复测分支不完整")
        else:
            require("open" not in node and "closed" not in node, "无测量项却带有分支")
        primary = len(by_readings({k: actual[k] for k in board}, self.viable)) > 1
        if info is not None:
            require(
                info["pending"] == primary and not info["limit"] and not info["skipped"],
                "复核启动或停止时机不当",
            )
            require(
                set(info["board"]) == board and len(info["board"]) == len(board),
                "复核错误排除了铜路可能",
            )
            lost = [(x["terminal"], x["face"]) for x in info["contacts"]]
            require(set(lost) == bad and len(lost) == len(bad), "复核误报或漏报接触可能")
            if primary:
                require(not info["next"] and not info["groups"], "主流程结束前另推了一笔")
        if primary:
            require(not reviewing and query is not None, "遗漏了能分开铜路的测量")
            require(len({actual[k][query] for k in board}) == 2, "主流程建议不产生新信息")
            require(
                self.viable[query] == max(v for q, v in self.viable.items() if q[0] == query[0]),
                "主流程未用该对已证实的最大半径",
            )
            c["primary_nodes"] += 1
        else:
            same = by_readings(actual, self.viable)
            if not reviewing:
                c["primary_leaves"] += 1
                c["copper_scenarios"] += len(board)
                c["contact_scenarios"] += len(bad)
                c["observed_contact_scenarios" if has_open else "silent_contact_scenarios"] += len(
                    bad
                )
                if has_open:
                    c["open_leaves"] += 1
                    if bad:
                        c["open_with_contact"] += 1
                    if len(board) == 1:
                        c["unique_open_leaves"] += 1
                        if bad:
                            c["unique_with_contact"] += 1
                            c["contact_mimics_unique"] += len(bad)
                            alias = any(g & board and g & bad for g in same)
                            c["unique_persistent_tie" if alias else "unique_separable"] += 1
                            if len(same) > 1:
                                c["unique_has_followup"] += 1
                if has_open and len(same) > 1:
                    c["followup_roots"] += 1
            if not has_open:
                require(query is None, "从全通记录错误引入失接复测")
            else:
                require(
                    info["pairs"] == len({q[0] for q in self.viable})
                    and info["poses"] == len(self.viable),
                    "可用面组合数量有误",
                )
                got = [members(g, board, lost) for g in info["groups"]]
                require(set(got) == same and len(got) == len(same), "同表判断不符合整个真值表")
                best = minimum(tuple(v.values()) for v in actual.values())
                require(
                    best == info["depth"] and bool(best) == bool(query) == bool(info["next"]),
                    "最坏复测深度不符",
                )
                c[f"depth_{best}"] += 1
                if query:
                    c["review_nodes"] += 1
                    p = info["next"]
                    require(
                        query == (p["index"], *p["faces"])
                        and p["pair"] == self.mx["tests"][query[0]]
                        and p["low"] == self.viable[query],
                        "板面组合与实际建议不符",
                    )
                    require(
                        depth_after(actual, query, self.viable) == best,
                        "复测首笔未达到最小最坏深度",
                    )
                    for v, name in [(False, "open"), (True, "closed")]:
                        expect = {k for k, s in actual.items() if s[query] == v}
                        require(
                            expect and members(p[name], board, lost) == expect,
                            "复测预告与实际分支不符",
                        )
        if not query:
            c["leaves"] += 1
            if has_open:
                require(len(same) == 1, "遗漏可区分的复测")
                if board and bad:
                    c["terminal_ties"] += 1
                if not board:
                    c["contact_only_leaves"] += 1
                    c["contact_only_scenarios"] += len(bad)
                elif bad:
                    c["contact_tied_scenarios"] += len(bad)
            return set(actual)
        passed = set()
        for v, name in [(False, "open"), (True, "closed")]:
            sub = {k: s for k, s in actual.items() if s[query] == v}
            out = self.walk(
                node[name],
                sub,
                observed=(*observed, query),
                has_open=has_open or not v,
                reviewing=not primary,
                initial=frozen,
            )
            require(not out & passed and out == set(sub), "路径重叠或遗漏")
            passed.update(out)
        return passed


def audit(item, pads, run):
    mx = item["model"]["matrix"]
    require(run["net"] == item["model"]["net"], "网络与记录不符")
    variants = {(v["mode"], v["d"]): v["tree"] for v in run["variants"]}
    require(
        set(variants) == set(product(MODES, DIAMETERS)) and len(variants) == len(run["variants"]),
        "板面和直径组合不完整",
    )
    cases = tuple(mx["hypotheses"]) + losses(pads)
    total = Counter()
    per_mode = {}
    for (mode, d), node in variants.items():
        available = possibilities(pads, mode, d)
        data = {k: {p: value(k, p, mx) for p in available} for k in cases}
        totals = Counter(trees=1)
        found = Trial(mx, available, totals).walk(node, data)
        require(found == set(cases) and len(found) == len(cases), "存在未走到的真值")
        require(
            totals["copper_scenarios"] == len(mx["hypotheses"])
            and totals["contact_scenarios"] == len(losses(pads)),
            "真值计数不符",
        )
        require(
            totals["contact_only_scenarios"] + totals["contact_tied_scenarios"]
            == totals["observed_contact_scenarios"],
            "接触情形遗漏",
        )
        total.update(totals)
        per_mode.setdefault(mode, []).append(
            [
                d,
                len(available),
                totals["unique_open_leaves"],
                totals["unique_with_contact"],
                totals["unique_persistent_tie"],
                totals["followup_roots"],
            ]
        )
    return total, per_mode


def verify_data(data):
    # Validate the input on its own terms first, including both releases of
    # the exporter. Then deduplicate and independently rebuild all pose tables.
    ref = compare(data["report"])
    require(ref == read_json(CONTACT), "复测输入不符合原始落针记录")
    require(set(data["trees"]) == set(BOARDS), "样板集与约定不同")
    result = {}
    summary = Counter()
    for key in BOARDS:
        record = data["report"][key]
        runs = data["trees"][key]
        require(len(runs) == len(record["models"]), "漏掉了可分析网络")
        info = {}
        for item, run in zip(record["models"], runs):
            model = item["model"]
            pads = [record["contacts"][i] for i in model["pins"]]
            counts, modes = audit(item, pads, run)
            summary.update(counts)
            summary["nets"] += 1
            summary["copper"] += len(model["matrix"]["hypotheses"])
            summary["contact"] += len(losses(pads))
            info[model["net"]] = modes
        result[key] = info
    require(
        (summary["nets"], summary["copper"], summary["trees"]) == (50, 299, 1000), "复核分母变动"
    )
    require(data["replays"] == summary["states"], "续测记录未覆盖全部状态")
    summary["note_replays"] = data["replays"]
    return {
        "schema": "probesplit.contact_review/1",
        "scope": "Files and binary model only. No hardware. One board fault OR one persistently missed terminal / terminal face. No skipped rows in this census.",
        "diameter_um": list(DIAMETERS),
        "offset_um": 50,
        "reserve_um": 5,
        "inputs": {
            "exports": ref["summary"]["exports"],
            "rejected": ref["summary"]["rejected"],
            "deduplicated": list(BOARDS),
        },
        "summary": dict(sorted(summary.items())),
        "columns": [
            "diameter_um",
            "poses",
            "unique_open_leaves",
            "unique_with_contact",
            "unique_persistent_tie",
            "followup_roots",
        ],
        "cases": result,
    }


def compute():
    reply = subprocess.run(
        ["node", "tools/check_touch.cjs"],
        input=json.dumps(encode(examples(all_clients=True))).encode(),
        stdout=subprocess.PIPE,
        check=True,
        cwd=ROOT,
        timeout=180,
    )
    return verify_data(json.loads(reply.stdout))


def replay():
    data = compute()
    require(data == read_json(PROOF), "接触复测结果与归档不同")
    return data


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--write", action="store_true", help="生成新的复测证据")
    args = parser.parse_args()
    doc = compute() if args.write else replay()
    if args.write:
        save_json(PROOF, doc)
    print(json.dumps(doc["summary"], ensure_ascii=False))


if __name__ == "__main__":
    main()
