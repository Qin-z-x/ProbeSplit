"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const { createHash } = require("node:crypto");
const { model, trialText } = require("../probesplit/static/audit-core.js");
const expected = require("../evidence/cross.json");
const packet = JSON.parse(fs.readFileSync(0, "utf8"));
assert.equal(packet.public, true);
assert.deepEqual(Object.keys(packet.cases), Object.keys(expected.samples));
let pairs = 0,
  witnesses = 0;
for (const [id, sample] of Object.entries(packet.cases)) {
  const r = sample.report;
  const m = model(packet.pads, r);
  const bits = {};
  assert.equal(m.rows.length, 36);
  assert.equal(m.filter("changed").length, m.filter("open").length + m.filter("short").length);
  for (const row of m.rows) {
    bits[row.a + "|" + row.b] = Number(row.got);
    assert.equal(m.pair(row.b, row.a).kind, row.kind);
    assert.equal(m.pair(row.b, row.a).want, row.want);
    pairs++;
  }
  const sorted = JSON.stringify(bits, Object.keys(bits).sort());
  assert.equal(createHash("sha256").update(sorted).digest("hex"), expected.samples[id].pair_sha256);
  assert.deepEqual(r.counts, expected.samples[id].counts);
  assert.equal(r.verdict, expected.samples[id].verdict);
  const trial = trialText(id, m.witnesses, r);
  assert.ok(trial.includes(id) && trial.includes("未做实物电测"));
  assert.ok(!/sha256|[a-z]:\\|https?:/i.test(trial));
  witnesses += m.witnesses.length;
  assert.throws(() => trialText("LOCAL", m.witnesses, r));
  assert.throws(() => trialText(id, [{ a: "private", b: "B2.1" }], r));
  assert.throws(() => m.pair("A1.1", "A1.1"));
  assert.throws(() => model(packet.pads, { ...r, physical_test: true }));
  assert.throws(() => model(packet.pads, { ...r, artwork: { bad: ["A1.1", "A1.1"] } }));
  assert.throws(() => model(packet.pads, { ...r, counts: { ...r.counts, short: r.counts.short + 1 } }));
  if (id === "K04") {
    assert.equal(m.pair("A2.1", "B2.1").kind, "open");
    assert.equal(m.pair("A2.1", "B1.1").kind, "short");
    assert.equal(m.filter("changed").length, 6);
  }
}
assert.equal(pairs, 288);
console.log(JSON.stringify({ samples: Object.keys(packet.cases).length, pairs, witnesses }));
