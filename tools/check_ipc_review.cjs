"use strict";
// Independent oracle: enumerate terminal subsets, never match components.
const assert = require("node:assert/strict");
const { solve } = require("../probesplit/static/ipc-review.js");
function partitions(n, seq = [0], cap = 0, out = []) {
  if (seq.length === n) out.push(seq.slice());
  else
    for (let k = 0; k <= cap + 1; k++) {
      seq.push(k);
      partitions(n, seq, Math.max(cap, k), out);
      seq.pop();
    }
  return out;
}
function mask(list) {
  let seen = 0;
  for (const i of list) {
    assert.ok(!(seen & (1 << i)));
    seen |= 1 << i;
  }
  return seen;
}
function weights(a, b) {
  const encode = (x) => {
    const map = new Map([...new Set(x)].map((v, i) => [v, i]));
    return x.map((v) => map.get(v));
  };
  const rows = encode(a),
    cols = encode(b);
  const n = Math.max(...rows, ...cols) + 1,
    m = Array.from({ length: n }, () => Array(n).fill(0));
  for (let k = 0; k < a.length; k++) m[rows[k]][cols[k]]++;
  return { rows, cols, m };
}
function prove(a, b, report) {
  const { rows, cols, m } = weights(a, b);
  const p = report.proof;
  assert.equal(m.length, p.rows.length);
  assert.equal(m.length, p.cols.length);
  assert.equal(m.length, new Set(p.selected).size);
  const keep = [];
  let ub = 0;
  for (let i = 0; i < m.length; i++) {
    ub += p.rows[i] + p.cols[i];
    for (let j = 0; j < m.length; j++) {
      assert.ok(p.rows[i] + p.cols[j] >= m[i][j]);
      if (p.selected[i] === j) assert.equal(p.rows[i] + p.cols[j], m[i][j]);
    }
  }
  for (let k = 0; k < a.length; k++) if (p.selected[rows[k]] === cols[k]) keep.push(k);
  assert.equal(ub, keep.length);
  assert.equal(ub, a.length - report.minimum);
  const included = new Set(report.one);
  assert.equal(keep.length + included.size, a.length);
  assert.ok(keep.every((k) => !included.has(k)));
  for (const dropped of [report.one, report.other].filter(Boolean)) {
    const skip = new Set(dropped);
    assert.equal(skip.size, report.minimum);
    for (let i = 0; i < a.length; i++)
      for (let j = 0; j < i; j++)
        if (!skip.has(i) && !skip.has(j)) assert.equal(a[i] === a[j], b[i] === b[j]);
  }
}
function brute(a, b) {
  const n = a.length;
  const problems = [];
  for (let i = 0; i < n; i++)
    for (let j = 0; j < i; j++)
      if ((a[i] === a[j]) !== (b[i] === b[j])) problems.push((1 << i) | (1 << j));
  let best = n,
    plans = [];
  for (let subset = 0; subset < 1 << n; subset++) {
    let count = 0;
    for (let k = subset; k; k &= k - 1) count++;
    if (count > best || problems.some((edge) => !(edge & subset))) continue;
    if (count < best) {
      plans = [];
      best = count;
    }
    plans.push(subset);
  }
  const report = solve(a, b);
  prove(a, b, report);
  const { always, sometimes, one, other, minimum } = report;
  const all = plans.reduce((x, y) => x & y),
    any = plans.reduce((x, y) => x | y);
  assert.equal(minimum, best);
  assert.equal(mask(always), all);
  assert.equal(mask(sometimes), any ^ all);
  assert.ok(plans.includes(mask(one)));
  assert.equal(plans.length === 1, other === null);
  if (other) {
    assert.ok(plans.includes(mask(other)));
    assert.notEqual(mask(one), mask(other));
  }
  return Number(plans.length > 1);
}
function test() {
  let cases = 0,
    ties = 0;
  const bell = [1, 1, 2, 5, 15, 52, 203];
  for (let n = 1; n <= 6; n++) {
    const groups = partitions(n);
    assert.equal(groups.length, bell[n]);
    for (const a of groups)
      for (const b of groups) {
        ties += brute(a, b);
        cases++;
      }
  }
  // Noncanonical group IDs, repeated and private names, unequal block counts.
  let seed = 14329746;
  const random = (n) => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return Math.floor((seed / 2 ** 32) * n);
  };
  for (let n = 7; n <= 12; n++)
    for (let trial = 0; trial < 48; trial++) {
      const cap = 1 + random(n),
        cap2 = 1 + random(n);
      const a = Array.from({ length: n }, () => random(cap) * -11 - 3);
      const b = Array.from({ length: n }, () => "__proto__" + random(cap2));
      brute(a, b);
    }
  const a = Array.from({ length: 512 }, (_, i) => i);
  const huge = solve(
    a,
    a.map(() => 0),
  );
  prove(
    a,
    a.map(() => 0),
    huge,
  );
  assert.equal(huge.minimum, 511);
  assert.equal(huge.always.length, 0);
  assert.equal(huge.sometimes.length, 512);
  const randomBoard = a.map(() => random(90)),
    other = a.map(() => random(77));
  prove(randomBoard, other, solve(randomBoard, other));
  assert.throws(() => solve([], []));
  assert.throws(() => solve([1], [1, 2]));
  assert.throws(() => solve([...a, 1], [...a, 2]));
  return { exhaustive_boards: cases, equal_optima: ties, seeded_boards: 288, max_pads: 512 };
}
if (require.main === module) console.log(JSON.stringify(test()));
module.exports = { test, prove };
