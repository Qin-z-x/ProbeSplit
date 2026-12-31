/* No install, no server. Run from any directory against the published data. */
"use strict";
const fs = require("node:fs");
const path = require("node:path");
const assert = require("node:assert/strict");
const engine = require("../probesplit/static/engine.js");
const trials = require("../probesplit/static/trials.js");
const page = fs.readFileSync(path.join(__dirname, "../docs/index.html"), "utf8");
const data = JSON.parse(
  page.match(/<script type="application\/json" id="data">([^<]+)<\/script>/)[1],
);
const run = (key, rows = [], revised = false) => trials.run(data, engine, key, rows, revised);
const names = ["star", "bat", "loop"],
  all = {};
const args = process.argv.slice(2).filter((s) => s !== "--json");
assert(
  args.length <= 1 && (!args.length || names.includes(args[0])),
  "usage: node tools/three.cjs [star|bat|loop] [--json]",
);
function read(key, rows = [], flip = false, revised = false) {
  const { pair, sample } = run(key, rows, revised);
  assert(pair && sample);
  return [...rows, { pair, value: flip ? (sample === "open" ? "closed" : "open") : sample }];
}
function verify(name, readings, state, remaining, revised = false, conflict = []) {
  const { result, badge } = run(name, readings, revised);
  if (state === "conflict") assert.equal(badge, "读数冲突");
  if (state === "continue") assert.equal(badge, "");
  if (state === "indistinguishable") assert.equal(badge, "无法区分");
  if (state === "unique")
    assert.equal(badge, name === "star" ? "模型内唯一 · 请复测接触" : "模型内唯一");
  const actual = {
    readings,
    state: result.state,
    remaining: result.remaining,
    conflict: result.conflict,
  };
  assert.deepEqual(actual, { readings, state, remaining, conflict });
  all[name].push(actual);
}
for (const name of args.length ? args : names) {
  const check = (...params) => verify(name, ...params);
  all[name] = [];
  const first = read(name);
  if (name === "star") {
    const story = trials.lesson(data, engine, "demo-star");
    assert.deepEqual(story, { key: "star", rows: first, revised: false });
    story.rows[0].value = "closed";
    assert.deepEqual(trials.lesson(data, engine, "demo-star").rows, first);
    for (const invalid of ["star", "demo-star-open", "__proto__", "demo-t2?via", ""])
      assert.equal(trials.lesson(data, engine, invalid), null);
    check(first, "continue", ["T01", "T03"]);
    assert.deepEqual(run(name).contacts, []);
    assert.deepEqual(run(name, first).contacts, ["A1.1", "B1.1"]);
    assert.deepEqual(run(name, read(name, first)).contacts, ["B1.1"]);
    assert.deepEqual(run(name, read(name, first, true)).contacts, ["A1.1"]);
    check(read(name, first), "unique", ["T03"]);
    check(read(name, first, true), "unique", ["T01"]);
  } else if (name === "bat") {
    const second = read(name, first);
    const seed = (chapter) => trials.lesson(data, engine, "demo-" + chapter);
    assert.deepEqual(seed("pairs"), { key: name, rows: second, revised: false });
    assert.deepEqual(seed("ps1"), { key: name, rows: second, revised: true });
    assert.deepEqual(seed("t2"), {
      key: name,
      rows: read(name, second, true, true),
      revised: true,
    });
    const { model } = run(name);
    for (const k of ["T", "V"]) assert.equal(model.matrix.signature[k], "100001");
    check(second, "indistinguishable", ["T", "V"]);
    assert.deepEqual(run(name, second).contacts, []);
    check(second, "continue", ["T", "V"], true);
    check(read(name, second, false, true), "unique", ["T"], true);
    check(read(name, second, true, true), "unique", ["V"], true);
    assert.equal(run(name, read(name, second, false, true), true).boundary, null);
    const { boundary } = run(name, read(name, second, true, true), true);
    assert.deepEqual(boundary.result.remaining, ["V", "T2"]);
    assert.equal(boundary.result.state, "indistinguishable");
    assert.equal(boundary.model.matrix.signature.T2, "1001001100");
    assert.equal(trials.label(boundary.model, "T2"), "测点与过孔之间");
    assert.equal(trials.label(model, "V"), "过孔失联");
  } else {
    assert.deepEqual(trials.lesson(data, engine, "demo-loop"), {
      key: name,
      rows: first,
      revised: false,
    });
    check(first, "indistinguishable", ["OK", "T01", "T02"]);
    assert.deepEqual(run(name, first).contacts, []);
    assert.deepEqual(run(name, read(name, [], true)).contacts, ["A3.1", "B3.1"]);
    check(read(name, [], true), "conflict", [], false, [1]);
  }
}
if (process.argv.includes("--json")) console.log(JSON.stringify(all));
else {
  for (const [name, results] of Object.entries(all)) {
    console.log("PASS  " + name.toUpperCase());
    for (const r of results)
      console.log(
        "  " +
          r.readings.map((t) => t.pair.join("-") + "=" + t.value).join("  ") +
          "  -> " +
          r.state +
          " " +
          (r.remaining.join("/") || "check #" + r.conflict[0]),
      );
  }
  const n = Object.keys(all).length;
  console.log(n + "/" + n + " passed | public matrices + simulated readings");
}
