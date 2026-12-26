"""Cross-check the standalone JavaScript engine without a browser or network."""

from __future__ import annotations

import json
import random
import subprocess

from probesplit.board import canonical
from probesplit.copper import Copper, Site, Topology
from probesplit.decision import Reading, Study
from probesplit.session import study_for
from tools.demo import ROOT, build

HARNESS = """
const fs = require("node:fs");
const engine = require("./probesplit/static/engine.js");
const data=JSON.parse(fs.readFileSync(0,"utf8"));
const result=[];
const sameMember = '{"x":1,"' + String.fromCharCode(92) + 'u0078":2}';
for(const bad of ['{"x":1,"x":2}', sameMember,'{"readings":[{"pair":[],"pair":[]}]}',"[".repeat(65)+"]".repeat(65)]){
  let rejected=false;
  try{engine.decodeLog(bad);}catch{rejected=true;}
  if(!rejected)throw Error("duplicate or too deeply nested log accepted");
}
const quoted=JSON.stringify({note:'} { "x": ["readings"]',values:[{x:1},{x:2}]});
if(JSON.stringify(engine.decodeLog(quoted))!==quoted)throw Error("valid nested log rejected");
for(const group of data){
  const runner=engine.create(group.model);
  for(const test of group.trials)result.push(runner.analyze(test.rows,test.blocked,test.recheck));
  const {matrix,model,net}=group.model;
  const readings=[{pair:matrix.tests[0],value:"open",source:"simulation"}];
  const record={schema:"probesplit.log/1",model,net,blocked:[],readings};
  if(runner.parse(engine.decodeLog(JSON.stringify(record))).rows[0].source!=="simulation")throw Error("lost evidence source");
  const guarded={...record,schema:"probesplit.log/2",policy:"one-error",
    readings:[{...readings[0],inverted:true}]};
  if(!runner.parse(guarded).recheck||!runner.parse(guarded).rows[0].inverted)
    throw Error("lost simulation or recheck flag");
  for(const invalid of [{model:"bad"},{blocked:["invalid"]},{readings:[null]},
      {schema:"probesplit.log/2"},{policy:"one-error"},
      {readings:[{...readings[0],source:"manual",inverted:true}]},
      {readings:[{...readings[0],value:"invented"}]}, {readings:Array(513).fill(readings[0])}]){
    let caught=false;
    try{runner.parse({...record,...invalid});}catch{caught=true;}
    if(!caught)throw Error("accepted malformed log");
  }
}
process.stdout.write(JSON.stringify(result));
"""


def scenarios(study, rng):
    yield [], []
    for key in study.keys:
        rows = []
        while n := study.analyze(rows)["next"]:
            pair = n["pair"]
            rows.append(Reading(pair, study.simulate(key, pair)))
            yield list(rows), []
    for _ in range(80):
        blocked = rng.sample(study.labels, rng.randrange(len(study.labels) + 1))
        rows = [
            Reading(rng.choice(list(study.columns)), rng.choice(("closed", "open", "skip")))
            for _ in range(rng.randrange(8))
        ]
        yield rows, blocked


def model_trials(study, rng, expected):
    guarded = 0
    trials = []

    def compare_step(rows, blocked, recheck):
        expected.append(study.analyze(rows, blocked, allow_one_error=recheck))
        trials.append(
            {
                "rows": [{"pair": row.pair, "value": row.value} for row in rows],
                "blocked": blocked,
                "recheck": recheck,
            }
        )
        return expected[-1]

    for rows, blocked in scenarios(study, rng):
        compare_step(rows, blocked, False)
        compare_step(rows, blocked, True)
        guarded += 1
    for real in study.keys:
        rows = []
        status = study.analyze(allow_one_error=True)
        while status["next"]:
            pair = status["next"]["pair"]
            value = study.simulate(real, pair)
            if not rows:
                value = "open" if value == "closed" else "closed"
            rows.append(Reading(pair, value, "simulation"))
            status = compare_step(rows, [], True)
            guarded += 1
            if real not in status["remaining"] or len(rows) > 2 * len(study.keys):
                raise AssertionError("Guard lost truth or failed to stop")
    confirmations = 0
    for real in study.keys:
        rows = []
        status = study.analyze()
        while status["next"]:
            pair = status["next"]["pair"]
            rows.append(Reading(pair, study.simulate(real, pair), "simulation"))
            status = study.analyze(rows)
        while status["witness"]["checks"]:
            pair = status["witness"]["checks"][0]["pair"]
            value = study.simulate(real, pair)
            opposite = "open" if value == "closed" else "closed"
            invalid = compare_step([*rows, Reading(pair, opposite)], [], False)
            if invalid["state"] != "conflict":
                raise AssertionError("contrary partition check was not detected")
            confirmations += 1
            rows.append(Reading(pair, value, "simulation"))
            status = compare_step(rows, [], False)
            confirmations += 1
        if status["witness"]["needed"] or real not in status["remaining"]:
            raise AssertionError("the terminal table was not certified")
    return trials, guarded, confirmations


def lab_checks(lab):
    from probesplit.board import read_json

    ordinary = read_json(ROOT / "evidence/omissions.json")["boards"]
    paired = read_json(ROOT / "evidence/pairs.json")["boards"]
    expected = {
        i: (ordinary[i]["nets"][item["model"]] if i in ordinary else paired[i]["link"])
        for i, item in lab["samples"].items()
    }
    process = subprocess.run(
        ["node", "tools/check_lab.cjs"],
        input=canonical(
            {"models": lab["models"], "samples": lab["samples"], "expected": expected}
        ).encode(),
        stdout=subprocess.PIPE,
        cwd=ROOT,
        check=True,
        timeout=120,
    )
    stats = json.loads(process.stdout)
    print(
        f"checked {stats['samples']} native replays and {stats['subsets']} reachable reading subsets"
    )
    return stats


def main(bench=None):
    if bench is None:
        bench = build()
    rng = random.Random(5577)
    expected = []
    data = []
    guarded = 0
    confirmations = 0
    for item in bench.cases:
        c = Copper(bench.boards[item["board"]], item["net"])
        study = study_for(
            c,
            {
                "schema": "probesplit.sites/1",
                "net": item["net"],
                "sites": item["sites"],
                "order": item["matrix"]["terminals"],
            },
        )
        trials, count, extra_count = model_trials(study, rng, expected)
        guarded += count
        confirmations += extra_count
        data.append({"model": {k: item[k] for k in ["net", "model", "matrix"]}, "trials": trials})
    # An independent larger graph exercises the fallback above 12 classes.
    labels = {f"P{i:02}": i for i in range(16)}
    edges = [(i, i + 1) for i in range(15)]
    sites = [Site(f"K{i:02}", "trace", 1, (i + 0.5, 0)) for i in range(15)]
    extra = Study(Topology("chain", sites, 16, edges, labels, {}, {}, []))
    trials = []
    for k in range(4):
        disabled = list(labels)[:k]
        step = extra.analyze([], disabled)
        assert step["next"]["policy"] == "balanced"
        expected.append(step)
        trials.append({"rows": [], "blocked": disabled})
    data.append(
        {
            "model": {"net": "chain", "model": "synthetic", "matrix": extra.summary()},
            "trials": trials,
        }
    )
    output = subprocess.run(
        ["node", "-e", HARNESS],
        input=canonical(data).encode(),
        stdout=subprocess.PIPE,
        cwd=ROOT,
        check=True,
        timeout=120,
    )
    got = json.loads(output.stdout)
    for idx, (a, b) in enumerate(zip(got, expected, strict=True)):
        if canonical(a) != canonical(b):
            raise AssertionError(f"JS/Python disagree on trial {idx}: {a!r} != {b!r}")
    print(f"matched {len(expected)} complete decisions across {len(data)} cases")
    drawing = subprocess.run(
        ["node", "tools/check_tips.cjs"],
        input=canonical(bench.data()).encode(),
        stdout=subprocess.PIPE,
        cwd=ROOT,
        check=True,
        timeout=60,
    )
    tips = json.loads(drawing.stdout)
    print(f"checked {tips['pairs']} probe combinations from both sides")
    return {
        "lab": lab_checks(bench.lab) if bench.lab else None,
        "decisions": len(expected),
        "models": len(data),
        "rechecks": guarded,
        "witness": confirmations,
        "tips": tips,
    }


if __name__ == "__main__":
    main()
