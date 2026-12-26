"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const engine = require("../../probesplit/static/engine.js");
const bookModule = require("./record.js");
const data = JSON.parse(fs.readFileSync(0, "utf8"));
const test = bookModule.create(engine, data);
const out = { zones: 0, subsets: 0, steps: 0, conflicts: 0, manual: 0, contacts: 0 };
const terminals = [
  "OK",
  "T03",
  "",
  "T01",
  "OK,T01,T02",
  "OK,T01,T02",
  "OK,T01,T02",
  "",
  "OK",
  "T03,V01,T06",
  "T03,V01,T06",
  "T03,V01,T06",
  "OK",
  "T03",
  "V01,T06",
  "V01,T06",
];
for (const { key, n, checks, rect } of data.zones) {
  const ref = data.references[n - 1],
    model = data.models[key],
    { codes, matrix } = model;
  assert.equal(codes.length, ref.vector.length);
  const [x, y, w, h] = rect;
  for (const ch of new Set([...codes, ...checks].join(""))) {
    const [face, u, v] = data.points[ch + n];
    assert.equal(face, n > 8 && "CD".includes(ch) ? 2 : 1);
    assert(u > x + 0.76 && u < x + w - 0.76 && v > y + 0.76 && v < y + h - 0.76);
    const mirror = data.size[0] - u;
    assert(mirror > data.size[0] - x - w && mirror < data.size[0] - x);
    out.contacts++;
  }
  const states = [];
  for (let mask = 0; mask < 2 ** codes.length; mask++) {
    const rows = [];
    codes.forEach((code, j) => {
      if (mask & (1 << j)) rows.push({ code, value: ref.vector[j] === "1" ? "closed" : "open" });
    });
    const step = bookModule.assess(engine, model, checks, rows);
    const possible = matrix.hypotheses.filter((k) =>
      codes.every((code, j) => !(mask & (1 << j)) || matrix.signature[k][j] === ref.vector[j]),
    );
    assert.deepEqual(step.r.remaining, possible);
    if (step.suggested) assert(!rows.some((r) => r.code === step.suggested));
    else
      assert.deepEqual(
        possible,
        matrix.hypotheses.filter((k) => matrix.signature[k] === ref.vector),
      );
    out.subsets++;
  }
  let s = test.state("plot", n);
  while (s.suggested) {
    assert(states.length < codes.length);
    states.push(s);
    test.append("plot", n, s.suggested);
    s = test.state("plot", n);
    assert.equal(test.counts("manual")[n - 1], 0);
    out.steps++;
  }
  if (s.r.state === "conflict") out.conflicts++;
  assert.equal(s.r.remaining.join(","), terminals[n - 1]);
  const record = test.dump("plot");
  while (states.length) {
    test.undo("plot", n);
    assert.deepEqual(test.state("plot", n), states.pop());
  }
  test.restore(record);
  assert.deepEqual(test.state("plot", n), s);
  for (const code of [...codes, ...checks]) {
    const expected = test.expected(n, code);
    const flipped = expected === "closed" ? "open" : "closed";
    assert.throws(() => test.append("plot", n, code, flipped));
    test.append("manual", n, code, flipped);
    const copy = test.dump("manual");
    test.clear("manual", n);
    test.restore(copy);
    const current = test.state("manual", n);
    assert.equal(current.entries.at(-1).value, flipped);
    if (checks.includes(code)) {
      assert.equal(current.obstruction, code);
      test.append("manual", n, code, "closed");
      assert.equal(test.state("manual", n).obstruction, undefined);
    }
    out.manual++;
  }
  assert.deepEqual(test.state("plot", n), s);
  out.zones++;
}
assert.equal(out.contacts, 76);
assert.equal(out.manual, 100);
assert.equal(out.conflicts, 2);
assert.equal(out.subsets, 4392);
assert(test.csv("plot").includes("光绘演练,未经实物核验"));
assert(!test.csv("manual").includes("光绘演练"));
const clean = test.dump("plot"),
  src = JSON.parse(clean);
const changed = structuredClone(src);
changed.zones[2][0].value = "closed";
const cases = [
  changed,
  { ...src, verifiedPhysical: true },
  { ...src, identity: "wrong" },
  { ...src, source: "unknown" },
  { ...src, zones: [] },
  { ...src, title: "extra" },
];
for (const row of [
  { code: "XY", value: "open" },
  { code: "AA", value: "open" },
  { code: "AB", value: "1" },
  { code: "AB", value: "closed", note: "extra" },
  null,
]) {
  const input = structuredClone(src);
  input.zones[0] = [row];
  cases.push(input);
}
for (const text of [
  ...cases.map((v) => JSON.stringify(v)),
  clean.replace("{", '{"source":"plot",'),
  " ".repeat(262145),
]) {
  assert.throws(() => test.restore(text));
  assert.equal(test.dump("plot"), clean);
}
for (const mode of ["plot", "manual"]) assert.throws(() => test.append(mode, 0, "AB", "open"));
test.clear("manual", 3);
test.append("manual", 3, "AX", "closed");
test.append("manual", 3, "AB", "open");
test.append("manual", 3, "AC", "open");
assert.equal(test.state("manual", 3).suggested, "BC");
test.append("manual", 3, "BC", "open");
assert.deepEqual(test.state("manual", 3).conflict, [2, 3, 4]);
test.clear("manual", 3);
for (let j = 0; j < 96; j++) test.append("manual", 3, "AB", "skip");
assert(test.state("manual", 3).full);
assert.throws(() => test.append("manual", 3, "AB", "open"));
assert.notEqual(test.state("manual", 3).suggested, "AB");
process.stdout.write(JSON.stringify(out));
