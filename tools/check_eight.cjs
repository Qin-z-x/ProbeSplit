/* Replay the public task directly from the ZIP. Check the JS optimizer on
   small, completely enumerable coverage matrices as well as the fixture. */
"use strict";
const fs = require("node:fs");
const assert = require("node:assert/strict");
const E = require("../probesplit/static/eight-core.js");
const D = require("../probesplit/static/fab-gap.js");
const G = require("../probesplit/static/fab-geometry.js");

function enumerate(masks, k) {
  let upper = 0;
  function visit(i, slots, covered) {
    if (!slots || i === masks.length) {
      const size = covered.toString(2).split("1").length - 1;
      upper = Math.max(upper, size);
      return;
    }
    visit(i + 1, slots - 1, covered | masks[i]);
    visit(i + 1, slots, covered);
  }
  visit(0, k, 0n);
  return upper;
}
function controls() {
  const cases = [
    [15n, 19n, 44n], // greedy covers 5 cases, but the last two cover 6
    [0n, 0n, 0n, 0n],
    [1n, 1n, 9n, 8n, 7n],
    [1n << 100n, 1n, 1n << 90n],
    [1n, 2n, 4n, 8n, 16n, 32n, 64n, 128n, 256n],
  ];
  let seed = 8517;
  function next() {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed;
  }
  for (let c = 0; c < 72; c++) {
    const count = 3 + (c % 9);
    const rows = 3 + (c % 21);
    const opts = Array.from({ length: count }, () => 0n);
    for (let i = 0; i < count; i++)
      for (let j = 0; j < rows; j++)
        if (next() >>> 24 < 35 + (c % 5) * 23) opts[i] |= 1n << BigInt(j);
    cases.push(opts);
  }
  let comparisons = 0;
  for (const list of cases) {
    for (let k = 0; k <= Math.min(8, list.length); k++) {
      const r = E.optimize(list, k),
        expected = enumerate(list, k);
      assert.equal(r.maximum, expected);
      assert.ok(r.chosen.length <= k);
      E.validate(r.chosen, list.length);
      assert.equal(
        r.chosen
          .reduce((v, i) => v | list[i], 0n)
          .toString(2)
          .split("1").length - 1,
        expected,
      );
      comparisons++;
    }
  }
  assert.deepEqual(E.greedy(cases[0], 2), [0, 1]);
  assert.equal(E.optimize(cases[0], 2).maximum, 6);
  for (const bad of [[0, 0], [-1], [0.7], [105], [null], ["9"], {}, new Array(9).fill(3)])
    assert.throws(() => E.validate(bad, 105));
  assert.throws(() => E.optimize([3n], 2));
  assert.throws(() => E.optimize([-1n], 1));
  assert.throws(() => E.validate(new Array(1), 105));
  assert.throws(() => E.optimize(new Array(12).fill(1n), 9));
  assert.throws(() => E.swap([1, 2], 1, 1, 105));
  assert.throws(() => E.swap([1, 2], 2, 1, 105));
  assert.throws(() => E.replacements([1n, 2n], [0, 1], -1));
  assert.throws(() => E.columns([{ affected: [1, 2] }], 2));
  assert.equal(G.isUncertain(new Error("铜边内缩与外扩")), false);
  return { small: cases.length, enumerated: comparisons };
}
function names(plan, id) {
  const r = plan.rows[id];
  return [plan.nets[r.a].name, plan.nets[r.b].name];
}
function swaps(events, n, chosen) {
  const columns = E.columns(events, n);
  let checked = 0;
  for (let slot = 0; slot < chosen.length; slot++) {
    const list = E.replacements(columns, chosen, slot);
    for (let id = 0; id < n; id++) {
      if (id === chosen[slot]) continue;
      if (chosen.includes(id)) {
        assert.equal(list[id], null);
        continue;
      }
      const replaced = E.swap(chosen, slot, id, n);
      const result = E.score(events, n, replaced);
      assert.equal(result.detected, list[id]);
      assert.deepEqual(E.swap(replaced, slot, chosen[slot], n), chosen);
      checked++;
    }
  }
  return checked;
}
function checkFollowups(events, sequence, items) {
  const { signature } = E.score(events, sequence.length, items);
  let checked = 0;
  for (const [index, code] of signature.entries()) {
    const result = E.followup(events, sequence, signature, index);
    if (code === null) {
      assert.equal(result, null);
      continue;
    }
    const block = events.map((_, i) => i).filter((i) => signature[i] === code);
    assert.deepEqual(result.same, block);
    assert.equal(result.clean, !code);
    assert.equal(result.size, block.length + Number(!code));
    const choices = sequence
      .filter((id) => !items.includes(id))
      .map((id) => {
        const connected = block.filter((i) => events[i].affected.includes(id));
        const open = block.filter((i) => !connected.includes(i));
        return {
          id,
          connected,
          open,
          worst: Math.max(connected.length, open.length + Number(!code)),
        };
      });
    const best = choices.sort((a, b) => a.worst - b.worst)[0];
    if (best.worst >= result.size) {
      assert.equal(result.pair, null);
      assert.deepEqual(result.open, []);
      assert.deepEqual(result.connected, []);
    } else {
      assert.equal(result.pair, best.id);
      assert.deepEqual(result.connected, best.connected);
      assert.deepEqual(result.open, best.open);
    }
    checked++;
  }
  return checked;
}
async function verify(zip) {
  const progress = [];
  const data = await E.study(zip, (n) => progress.push(n));
  const { plan, board, sequence, preset, runs, curve } = data;
  assert.deepEqual(progress, [1, 2, 3, 4, 5]);
  assert.deepEqual(
    curve.map((t) => t.maximum),
    [0, 34, 48, 53, 58, 62, 65, 68, 71],
  );
  assert.equal(E.conditions.length, 5);
  const n = plan.rows.length;
  for (const cond of E.conditions)
    for (const items of Object.values(preset))
      for (const index of [0, 8, 42, 104]) {
        const hash = E.replayKey(sequence, cond.key, index, items);
        assert.deepEqual(E.decode(sequence, hash), { condition: cond.key, index, items });
      }
  for (const token of [
    "",
    "#base-9-9.2.3.4.5.6.7.7",
    "#base-01-1.2.3.4.5.6.7.8",
    "#base-106-1.2.3.4.5.6.7.8",
    "#base-1-1.2.3.4.5.6.7.106",
    "#base-1-0.2.3.4.5.6.7.8",
    "#other-1-1.2.3.4.5.6.7.8",
    "#base-1-1.2.3.4.5.6.7.8?a",
    "x".repeat(5000),
  ]) {
    assert.equal(E.decode(sequence, token), null);
  }
  const tables = {},
    methods = Object.entries(preset);
  for (const [key, events] of Object.entries(runs)) {
    const stable = events.filter((v) => v.affected);
    assert.equal(events.length, n);
    assert.deepEqual(
      events.map((v) => v.id),
      sequence,
    );
    for (const item of stable) {
      assert.ok(item.affected.includes(item.id));
      assert.ok(item.touched.length >= 2);
      assert.equal(item.affected.length, (item.touched.length * (item.touched.length - 1)) / 2);
    }
    tables[key] = {
      uncertain: events.filter((e) => e.uncertain).map((e) => e.rank),
      records: events,
      scores: Object.fromEntries(
        methods.map(([name, selected]) => [name, E.score(events, n, selected)]),
      ),
    };
  }
  assert.throws(() => D.stroke(board, plan, plan.rows[0], "layer", 0.06));
  assert.throws(() => D.stroke(board, plan, plan.rows[0], "all", 0.0001));
  assert.deepEqual(names(plan, preset.all[0]), ["GND", "RED"]);
  assert.deepEqual(names(plan, sequence[8]), ["BAT", "GND"]);
  const first = E.swap(preset.all, 0, sequence[8], n);
  const initial = E.score(runs.base, n, preset.all),
    after = E.score(runs.base, n, first);
  const diff = E.diff(initial, after);
  assert.deepEqual(diff.lost, [0]);
  assert.deepEqual(diff.gained, [8, 41, 47, 62, 66, 68, 79, 80, 86]);
  assert.equal(initial.detected, 50);
  assert.equal(after.detected, 58);
  const next = E.followup(runs.base, sequence, after.signature, 8);
  assert.deepEqual(names(plan, next.pair), ["GND", "RAMP"]);
  assert.deepEqual(
    next.connected.map((i) => i + 1),
    [48, 63, 67, 80],
  );
  assert.deepEqual(
    next.open.map((i) => i + 1),
    [9, 42, 69, 81, 87],
  );
  assert.equal(E.followup(runs.base, sequence, after.signature, 0).size, 45);
  assert.throws(() => E.followup(runs.base, sequence, after.signature, 105));
  assert.equal(E.followup([{ affected: [0] }, { affected: [0] }], [0, 1], [1, 1], 0).pair, null);
  assert.equal(tables.base.scores.pads.detected, 59);
  assert.equal(tables.base.scores.fixed.detected, 71);
  for (const [_, choice] of methods) {
    const test = E.score(runs.ideal, n, choice);
    assert.equal(test.detected, 8);
    assert.equal(test.patterns, 8);
    assert.equal(test.unique, 8);
  }
  let changes = 0,
    followups = 0;
  for (const events of Object.values(runs)) {
    for (const [_, chosen] of methods) changes += swaps(events, n, chosen);
    for (const chosen of [...Object.values(preset), first])
      followups += checkFollowups(events, sequence, chosen);
  }
  const control = controls();
  assert.equal(changes, 3 * 5 * 8 * (105 - 8));
  return {
    doc: D.documentFor(board, plan, D.summarize(plan, 200)),
    sequence,
    curve,
    preset,
    tables,
    first,
    controls: { ...control, changes, followups },
  };
}
async function main() {
  const page = process.argv[2] === "--page";
  const zip = page
    ? Buffer.from(
        fs
          .readFileSync("docs/eight.html", "utf8")
          .match(/<script id="zip" type="application\/json">"([^"]+)"<\/script>/)[1],
        "base64",
      )
    : fs.readFileSync(0);
  const out = await verify(zip);
  if (page) {
    const { controls, tables, curve } = out;
    console.log(
      JSON.stringify({
        controls,
        maximum: curve[8].maximum,
        stable: Object.values(tables).map((t) => t.scores.fixed.stable),
      }),
    );
  } else process.stdout.write(JSON.stringify(out));
}
if (require.main === module)
  main().catch((e) => {
    console.error(e);
    process.exitCode = 1;
  });
module.exports = { verify };
