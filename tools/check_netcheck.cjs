/* Audit the public page's answers with an independent set-partition enumerator.
   Only read the embedded JSON; the JS engine is imported from the checkout. */
"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const C = require("../probesplit/static/netcheck-core.js");
const parser = require("../probesplit/static/engine.js");
const input =
  process.argv[2] === "--page"
    ? fs
        .readFileSync("docs/netcheck.html", "utf8")
        .match(/<script id="nettable" type="application\/json">([^<]*)<\/script>/u)[1]
    : fs.readFileSync(0, "utf8");
const packet = JSON.parse(input);
assert.equal(packet.public, true);
const proof = JSON.parse(fs.readFileSync("evidence/netcheck.json", "utf8"));
const source = JSON.parse(fs.readFileSync("examples/splitlab.json", "utf8"));
const ref = new Map(source.pads.map((p) => [p.label, p.net]));
const codes = [];
function partitions(index, groups) {
  if (index === ref.size) {
    const code = Array(ref.size);
    groups.forEach((set, k) =>
      set.forEach((id) => {
        code[id] = k;
      }),
    );
    codes.push(code);
    return;
  }
  for (let i = 0; i < groups.length; i++) {
    groups[i].push(index);
    partitions(index + 1, groups);
    groups[i].pop();
  }
  groups.push([index]);
  partitions(index + 1, groups);
  groups.pop();
}
partitions(0, []);
assert.equal(codes.length, 21147);
function same(a, b) {
  for (let i = 0; i < a.length; i++)
    for (let j = 0; j < i; j++) if ((a[i] === a[j]) !== (b[i] === b[j])) return false;
  return true;
}
const result = { tables: 0, records: 0, flipped: 0, omissions: 0, file_replays: 0, prefixes: 0 };
for (const [idx, entry] of packet.entries.entries()) {
  const t = entry.table;
  const n = t.tests.length;
  if (t.blocked) {
    assert.equal(idx, 2);
    assert.equal(t.access.mode, "same");
    assert.equal(n, 0);
    assert.equal(C.assess(t, []).status, "blocked");
    continue;
  }
  const oracle = proof.results[idx];
  assert.deepEqual(t, oracle.table);
  assert.deepEqual(entry.files, oracle.exports);
  const design = t.points.map((p) => ref.get(p.label));
  const signature = (code) => t.tests.map(([a, b]) => (code[a] === code[b] ? "closed" : "open"));
  const expected = signature(design);
  assert.deepEqual(t.expected.map(C.word), expected);
  assert.equal(n, idx === 0 ? 9 : 23);
  assert.throws(() => C.omission(t, 0));
  assert.throws(() => C.omission(t, n + 1));
  for (let row = 1; row <= n; row++) {
    const change = C.omission(t, row);
    assert.deepEqual(change, oracle.exhaustive.deletions[row - 1]);
    const left = expected.slice(),
      right = signature(change.other);
    assert.equal(same(change.other, design), false);
    for (const id of change.flip_design) left[id - 1] = C.opposite(left[id - 1]);
    for (const id of change.flip_other) right[id - 1] = C.opposite(right[id - 1]);
    left.splice(row - 1, 1);
    right.splice(row - 1, 1);
    assert.deepEqual(left, right);
    result.omissions++;
  }
  const log = C.encode(t, expected);
  assert.deepEqual(C.decode(t, parser.decodeLog(JSON.stringify(log))), expected);
  assert.throws(() => C.decode(t, { ...log, source: "artwork" }));
  assert.throws(() => C.decode(t, { ...log, table: "other" }));
  assert.throws(() => C.decode(t, { ...log, extra: true }));
  assert.throws(() => C.decode(t, { ...log, readings: [0] }));
  assert.throws(() => C.decode(t, { ...log, readings: [...expected, "open"] }));
  assert.throws(() => parser.decodeLog('{"table":"a","tabl\\u0065":"b"}'));
  for (const [name, file] of Object.entries(entry.files)) {
    const raw = C.fileValues(t, file);
    assert.deepEqual(C.assess(t, raw).disagreements, file.selected_disagreements);
    for (let cut = 0; cut <= n; cut++) {
      const state = C.assess(t, raw.slice(0, cut));
      assert.equal(state.complete, cut === n);
      if (cut === n) assert.equal(state.status, file.status);
      else assert.notEqual(state.status, "match");
      result.prefixes++;
    }
    if (name === "K02") {
      const contact = t.tests.findIndex(
        ([a, b]) => t.points[a].label === "A2.1" && t.points[b].label === "B2.1",
      );
      assert.equal(contact + 1, idx === 0 ? 3 : 4);
      assert.equal(
        C.assess(t, C.fileValues(t, file, [contact + 1])).status,
        idx === 0 ? "match" : "different",
      );
    }
    result.file_replays++;
  }
  let scored = 0,
    changes = 0;
  let min = n;
  for (const code of codes) {
    const ok = same(code, design);
    const words = signature(code);
    if (!ok)
      min = Math.min(
        min,
        words.reduce((s, v, i) => s + Number(v !== expected[i]), 0),
      );
    for (let i = -1; i < (t.errors ? n : 0); i++) {
      if (i >= 0) {
        words[i] = C.opposite(words[i]);
        changes++;
      }
      const verdict = C.assess(t, words);
      if (verdict.status !== (ok ? "match" : "different") || !verdict.complete)
        throw Error("Wrong verdict");
      if (!ok) {
        const fit = verdict.example;
        if (same(fit, design)) throw Error("Invalid witness");
        for (let j = 0; j < n; j++) {
          const [a, b] = t.tests[j];
          const disagrees = (fit[a] === fit[b]) !== (words[j] === "closed");
          if (disagrees !== (verdict.flip === j + 1)) throw Error("Witness does not fit");
        }
      }
      scored++;
      if (i >= 0) words[i] = C.opposite(words[i]);
    }
  }
  assert.equal(scored, oracle.exhaustive.tested_records);
  assert.equal(changes, oracle.exhaustive.single_flips);
  assert.equal(min, oracle.exhaustive.minimum_distance_from_design);
  result.tables++;
  result.records += scored;
  result.flipped += changes;
}
assert.deepEqual(result, {
  tables: 2,
  records: 528675,
  flipped: 486381,
  omissions: 32,
  file_replays: 16,
  prefixes: 272,
});
process.stdout.write(JSON.stringify(result) + "\n");
