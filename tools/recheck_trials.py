"""Independent signature oracle and end-to-end single-misread stress tests."""

from __future__ import annotations

import json
from argparse import ArgumentParser
from collections import Counter
from pathlib import Path

from probesplit.board import read_json, require, save_json
from probesplit.decision import Reading
from tools.demo import ROOT, build
from tools.misreads import cases, follow


class Judge:
    """Check outputs using strings only. No bridge masks or planner in the oracle."""

    def __init__(self, case, study):
        self.matrix = case["matrix"]
        self.sig = self.matrix["signature"]
        self.index = {p: i for i, p in enumerate(self.matrix["tests"])}
        self.study = study
        self.cache = {}
        self.counts = Counter()
        self.extra = Counter()

    def inspect(self, rows):
        if rows not in self.cache:
            status = self.study.analyze(rows, allow_one_error=True)
            evidence = [(self.index[r.pair], "1" if r.value == "closed" else "0") for r in rows]
            errors = {}
            for key, signature in self.sig.items():
                bad = [i for i, (column, v) in enumerate(evidence, 1) if signature[column] != v]
                if len(bad) <= 1:
                    errors[key] = bad[0] if bad else 0
            by_index = {k: 0 for k in status["exact"]}
            for event in status["exceptions"]:
                by_index.update(dict.fromkeys(event["hypotheses"], event["row"]))
            require(
                status["remaining"] == list(errors) and by_index == errors, "复核与逐条对照不符"
            )
            if action := status["next"]:
                col = self.index[action["pair"]]
                for word, v in (("closed", "1"), ("open", "0")):
                    possible = [k for k, i in errors.items() if not i or self.sig[k][col] == v]
                    require(possible == action[word], "复核分支预告不符")
            self.cache[rows] = status
        return self.cache[rows]

    def trial(self, key, initial=(), *, flip=None):
        rows = tuple(initial)
        while True:
            status = self.inspect(rows)
            self.counts["checked_states"] += 1
            self.counts["false_unique"] += int(
                status["state"] == "unique" and status["remaining"] != [key]
            )
            require(key in status["remaining"], "复核丢失真值")
            action = status["next"]
            if not action:
                break
            pair = action["pair"]
            value = self.sig[key][self.index[pair]] == "1"
            if len(rows) == flip:
                value = not value
            rows += (Reading(pair, "closed" if value else "open", "simulation"),)
            require(len(rows) <= len(initial) + 2 * len(self.study.keys), "复核未收敛")
        target = [k for k, s in self.sig.items() if s == self.sig[key]]
        require(status["remaining"] == target, "没有恢复完整可辨类别")
        require(flip is None or flip < len(rows), "未触发预定误读")
        return len(rows) - len(initial)

    def run(self):
        for key in self.sig:
            _, ordinary = follow(self.study, self.matrix, key)
            self.counts["clean_strict_steps"] += len(ordinary)
            for i in range(len(ordinary)):
                strict, rows = follow(self.study, self.matrix, key, i)
                require(
                    strict["state"] in {"unique", "indistinguishable"}
                    and key not in strict["remaining"],
                    "严格模式状态意外",
                )
                self.counts["strict_" + strict["state"]] += 1
                extra = self.trial(key, rows)
                self.extra[extra] += 1
                self.counts["restored_after_strict"] += 1
                self.counts["extra_steps"] += extra
            steps = self.trial(key)
            self.counts["clean_guarded_steps"] += steps
            self.counts["clean_guarded_trials"] += 1
            for i in range(steps):
                self.counts["guarded_injected_steps"] += self.trial(key, flip=i)
                self.counts["guarded_injected_trials"] += 1
        self.counts["distinct_histories"] = len(self.cache)


def run(bundle):
    base = read_json(ROOT / "evidence/strict-flips.json")
    models = []
    total = Counter()
    extra = Counter()
    for (case, study), before in zip(cases(bundle), base["models"], strict=True):
        require(before["model"] == case["model"], "对照实验模型已改变")
        judge = Judge(case, study)
        judge.run()
        for field in ("strict_unique", "strict_indistinguishable"):
            require(judge.counts[field] == before.get(field, 0), "注错基线计数变化")
        total.update(judge.counts)
        extra.update(judge.extra)
        models.append({"model": case["model"], "name": case["title"], **judge.counts})
    require(total["restored_after_strict"] == base["total"]["injections"], "未遍历全部路径")
    return {
        "schema": "probesplit.recheck/1",
        "physical_test": False,
        "summary": dict(total),
        "extra_histogram": {str(n): v for n, v in sorted(extra.items())},
        "models": models,
    }


def main():
    p = ArgumentParser(description=__doc__)
    p.add_argument("--out", type=Path)
    args = p.parse_args()
    results = run(build())
    if args.out:
        save_json(args.out, results)
    print(json.dumps({k: v for k, v in results.items() if k != "models"}, indent=2))


if __name__ == "__main__":
    main()
