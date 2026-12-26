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
for(const group of data){
  const runner=engine.create(group.model);
  for(const test of group.trials)result.push(runner.analyze(test.rows,test.blocked));
  const {matrix,model,net}=group.model;
  const readings=[{pair:matrix.tests[0],value:"open",source:"simulation"}];
  const record={schema:"probesplit.log/1",model,net,blocked:[],readings};
  if(runner.parse(record).rows[0].source!=="simulation")throw Error("lost evidence source");
  for(const invalid of [{model:"bad"},{blocked:["invalid"]},{readings:[null]},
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


def main(bench=None):
    if bench is None:
        bench = build()
    rng = random.Random(5577)
    expected = []
    data = []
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
        trials = []
        for rows, blocked in scenarios(study, rng):
            expected.append(study.analyze(rows, blocked))
            trials.append(
                {
                    "rows": [{"pair": row.pair, "value": row.value} for row in rows],
                    "blocked": blocked,
                }
            )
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
    return {"decisions": len(expected), "models": len(data)}


if __name__ == "__main__":
    main()
