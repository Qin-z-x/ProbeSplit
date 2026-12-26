/* Exercise every reachable measured subset, including manual probe choices. */
"use strict";
const fs = require("node:fs");
const assert = require("node:assert/strict");
const ProbeEngine = require("../probesplit/static/engine.js");
const ProbeLab = require("../probesplit/static/lab.js");
const { models, samples, expected } = JSON.parse(fs.readFileSync(0, "utf8"));
const report = { samples: 0, subsets: 0, transitions: 0, terminal: 0, recommended: 0 };
for (const [id, sample] of Object.entries(samples)) {
  const model = models[sample.model];
  const table = model.matrix;
  const answers = sample.readings;
  let calls = 0;
  function read(i) {
    assert(Number.isInteger(i) && i >= 0 && i < table.tests.length);
    calls++;
    return answers[i];
  }
  // One mechanical observation per request. Build and state() cannot peek.
  const runner = ProbeLab.create(ProbeEngine, model, read);
  let step = runner.state();
  assert.equal(calls, 0);
  assert.equal(answers.length, table.tests.length);
  while (!step.done) step = runner.measure(step.suggested);
  assert.equal(calls, step.steps.length);
  report.samples++;
  report.recommended += calls;
  assert.deepEqual(
    step.steps.map((s) => [...s.pair, s.value]),
    expected[id].path,
    id,
  );
  assert.deepEqual(step.r.remaining, expected[id].candidates, id);
  assert.deepEqual(step.r.conflict, expected[id].conflict, id);
  assert.throws(() => runner.measure(0));
  runner.reset();
  const visited = new Set();
  function visit(mask) {
    if (visited.has(mask)) return;
    visited.add(mask);
    const initialCalls = calls;
    const status = runner.state();
    const rows = status.steps;
    const possible = table.hypotheses.filter((h) =>
      table.tests.every((p, i) => !(mask & (1 << i)) || table.signature[h][i] === answers[i]),
    );
    assert.deepEqual(status.r.remaining, possible, id);
    assert.equal(calls, initialCalls);
    assert.equal(status.left.length + rows.length, answers.length);
    report.subsets++;
    if (status.done) {
      report.terminal++;
      assert.deepEqual(
        possible,
        table.hypotheses.filter((h) => table.signature[h] === answers),
        id,
      );
      if (possible.length) assert.equal(status.r.witness.known, answers.length);
      return;
    }
    assert(status.left.includes(status.suggested));
    for (const i of status.left) {
      assert(!(mask & (1 << i)));
      const n = calls;
      const next = runner.measure(i);
      report.transitions++;
      assert.equal(calls, n + 1);
      assert(!next.left.includes(i));
      assert.throws(() => runner.measure(i));
      assert.equal(calls, n + 1);
      visit(mask | (1 << i));
      runner.undo();
      assert.deepEqual(runner.state().steps, rows);
    }
  }
  visit(0);
  const empty = ProbeLab.create(ProbeEngine, model, () => "?");
  assert.throws(() => empty.measure(0));
  assert.deepEqual(empty.state().steps, []);
}
process.stdout.write(JSON.stringify(report));
