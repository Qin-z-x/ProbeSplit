/* No browser injection. Require the source modules and parse only the inert data array. */
"use strict";
const fs = require("node:fs"),
  path = require("node:path"),
  crypto = require("node:crypto"),
  assert = require("node:assert/strict");
const Lab = require("./blind/bench.js"),
  Solver = require("./blind/strategy.js"),
  Inspect = require("./blind/inspect.js");
const Source = require("../probesplit/static/contact-geometry.js");
const root = path.join(__dirname, "..");
const read = (p) => fs.readFileSync(path.join(root, p), "utf8");
const totals = {
  boards: 0,
  pairs: 0,
  oldPairs: 0,
  geometries: 0,
  tables: 0,
  guided: 0,
  states: 0,
  manualChoices: 0,
  replays: 0,
  summaries: 0,
  deletions: 0,
  variants: 0,
  flips: 0,
  packetRejections: 0,
  invalidLinks: 0,
};
function pageData(filename) {
  const html = fs.readFileSync(filename, "utf8");
  assert.match(html, /connect-src 'none'/);
  assert.doesNotMatch(
    html,
    /^.*(?:<script\s+src|<iframe|localStorage|sendBeacon|\.innerHTML\s*=).*$/im,
  );
  for (const [, body] of html.matchAll(/<(?:script|style)>([\s\S]*?)<\/(?:script|style)>/g)) {
    const hash = crypto.createHash("sha256").update(body).digest("base64");
    assert.ok(html.includes("'sha256-" + hash + "'"));
  }
  const found = html.match(/<script>const BlindSamples=(\[\[.*?\]\]);<\/script>/);
  assert.ok(found);
  return JSON.parse(found[1]);
}
function verifySample(sample, ok, observed) {
  assert.deepEqual(sample.all, observed[sample.id]);
  totals.boards++;
  totals.pairs += Object.keys(sample.all).length;
  const diff = Inspect.difference(ok.board, sample.board);
  const centres = {
    L: [43.7769, 16.51],
    M: [51.308, 16.51],
    R: [53.3908, 16.51],
    S: [54.102, 17.653],
  };
  if (sample.fault === "OK") assert.equal(diff.kind, "ok");
  else if (sample.fault === "V") {
    assert.equal(diff.kind, "via");
    assert.deepEqual(diff.xy, [54.102, 16.51]);
    assert.equal(diff.width, 0.3048);
  } else {
    assert.equal(diff.kind, "gap");
    assert.ok(Math.abs(diff.width - 0.508) < 1e-8);
    assert.ok(diff.xy.every((v, i) => Math.abs(v - centres[sample.fault][i]) < 1e-8));
    assert.equal(diff.vertical, sample.fault === "S");
  }
  totals.geometries++;
}
function solutions(layout, table, expected) {
  for (const [kind, scopes] of Object.entries(expected)) {
    const keys = kind === "common" ? Lab.common : Lab.conditions(layout);
    for (const [mode, row] of Object.entries(scopes)) {
      const tests = Lab.available(layout, mode);
      assert.equal(tests.length, row.available);
      assert.deepEqual(Solver.groups(table, keys, tests), row.groups);
      const tree = Solver.plan(table, keys, tests);
      assert.deepEqual(tree, row.tree);
      for (const [index, name] of ["fixed", "detect_one", "correct_one"].entries()) {
        const batch = Solver.fixed(table, keys, tests, index + 1);
        assert.deepEqual(batch, row[name]);
        if (!batch) continue;
        for (const key of keys) {
          const group = row.groups.find((g) => g.includes(key));
          const bits = batch.map((p) => table[key].read[p]);
          assert.deepEqual(Solver.interpret(table, keys, batch, bits), group);
          if (!index) continue;
          for (let i = 0; i < bits.length; i++) {
            const seen = bits.map((v, j) => v ^ Number(i === j));
            const left = Solver.interpret(table, keys, batch, seen, index - 1);
            assert.deepEqual(left, index === 2 ? group : []);
            totals.flips++;
          }
        }
      }
      for (const key of keys) {
        let node = tree,
          remaining = [...keys];
        while (node.pair) {
          const p = node.pair,
            b = table[key].read[p];
          remaining = remaining.filter((k) => table[k].read[p] === b);
          node = node[b];
          assert.deepEqual(node.left, remaining);
        }
        assert.deepEqual(
          node.left,
          row.groups.find((g) => g.includes(key)),
        );
        totals.guided++;
      }
      totals.tables++;
    }
  }
}
// Independent baseline. Try combinations of the actual rows in order of size,
// test equality of the full candidate sets, then minimize opposite-face use.
function checkSufficient(state) {
  const keys = Lab.conditions(state.truth.layout),
    rows = state.log;
  const out = Solver.sufficient(state.table, keys, rows);
  const apply = (ix) =>
    keys.filter((k) => ix.every((i) => state.table[k].read[rows[i].pair] === rows[i].bit));
  assert.deepEqual(out.left, state.left);
  let best = null;
  function enumerate(need, start, ix) {
    if (need === 0) {
      if (apply(ix).join(",") !== state.left.join(",")) return;
      const n = ix.filter((i) => /[CD]/.test(rows[i].pair) && /[ABEFG]/.test(rows[i].pair)).length;
      if (!best || n < best.n) best = { n, ix };
      return;
    }
    for (let i = start; i <= rows.length - need; i++) enumerate(need - 1, i + 1, [...ix, i]);
  }
  for (let n = 0; !best && n <= rows.length; n++) enumerate(n, 0, []);
  assert(best);
  assert.deepEqual(
    out.evidence.map((r) => r.index),
    best.ix,
  );
  assert.equal(out.across, best.n);
  for (const r of out.evidence) {
    assert.equal(r.bit, rows[r.index].bit);
    assert.equal(r.pair, rows[r.index].pair);
    const added = apply(best.ix.filter((i) => i !== r.index)).filter(
      (k) => !state.left.includes(k),
    );
    assert(added.length > 0);
    assert.deepEqual(r.returns, added);
    totals.deletions++;
  }
  totals.summaries++;
}
function operations(bench, sample, mode, items) {
  const { id, fault, layout } = sample;
  const active = Lab.state(bench, id, mode);
  assert(!Lab.code(active).endsWith("."));
  assert.equal(Lab.decode(bench, Lab.code(active)).mode, mode);
  assert.equal(Lab.decode(bench, "#" + id + "." + mode + ".").mode, mode);
  const seen = new Set();
  const walk = (state) => {
    const left = state.left.join(",");
    if (seen.has(left)) return;
    seen.add(left);
    checkSufficient(state);
    totals.states++;
    assert.ok(state.left.includes(fault));
    const decoded = Lab.decode(bench, Lab.code(state));
    assert.deepEqual(decoded.log, state.log);
    assert.deepEqual(decoded.left, state.left);
    totals.replays++;
    const pick = Solver.plan(state.table, state.left, state.tests);
    let hasSplit = false;
    for (const p of state.tests) {
      if (state.history.includes(p)) continue;
      const next = Lab.state(bench, id, mode, [...state.history, p]);
      const expected = state.left.filter((k) => items[k].read[p] === sample.read[p]);
      assert.deepEqual(next.left, expected);
      const undo = Lab.state(bench, id, mode, next.history.slice(0, -1));
      assert.deepEqual(undo.left, state.left);
      assert.deepEqual(undo.log, state.log);
      totals.manualChoices++;
      if (next.left.length < state.left.length) {
        hasSplit = true;
        walk(next);
      }
    }
    assert.equal(Boolean(pick.pair), hasSplit);
    if (hasSplit) {
      const sub = Lab.state(bench, id, mode, [...state.history, pick.pair]);
      assert.ok(sub.left.length < state.left.length);
    }
  };
  walk(active);
  const all = Lab.state(bench, id, mode, active.tests);
  checkSufficient(all);
  checkSufficient(Lab.state(bench, id, mode, [...active.tests].reverse()));
  const old = Lab.state(
    bench,
    id,
    mode,
    active.tests.filter((p) => /^[ABCD]{2}$/.test(p)),
  );
  checkSufficient(old);
  if (layout && mode === "both") totals.oldPairs += old.history.length;
  assert.deepEqual(Lab.decode(bench, Lab.code(all)).history, all.history);
  assert.equal(Solver.plan(all.table, all.left, all.tests).worst, 0);
  for (const next of Lab.layouts) {
    for (const side of Lab.modes) {
      if (fault === "S" && !next.includes("G")) {
        assert.throws(() => Lab.variant(bench, all, next, side), /没有 G/);
      } else {
        const variant = Lab.variant(bench, all, next, side);
        assert.equal(variant.truth.fault, fault);
        assert.equal(variant.truth.layout, next);
        assert.deepEqual(
          variant.history,
          all.history.filter((p) => Lab.available(next, side).includes(p)),
        );
        for (const { pair, bit } of variant.log) assert.equal(bit, items[fault].read[pair]);
      }
      totals.variants++;
    }
  }
}
async function main() {
  const records = pageData(process.argv[2] || path.join(root, "docs/blind.html"));
  const bench = await Lab.load(records);
  const observations = JSON.parse(read("evidence/blind-readings.json")).pairs;
  const evidence = JSON.parse(read("evidence/blind.json"));
  for (const sample of bench.byId.values()) {
    const { id, layout, fault } = sample;
    const rows = bench.rows.get(layout);
    verifySample(sample, rows.OK, observations);
    const predicted = evidence.layouts[layout][fault];
    assert.equal(id, predicted.sample);
    assert.deepEqual(sample.read, predicted.read);
    const raw = Lab.bytes(sample.payload);
    // No blind-reader exception must change how user-supplied ZIPs are treated.
    if (id === "B41") await assert.rejects(() => Source.read(raw), /时间/);
    const edited = raw.slice();
    edited[edited.length >> 1] ^= 1;
    await assert.rejects(() => Lab.measure(edited, sample.fingerprint), /摘要/);
    totals.packetRejections++;
    for (const mode of Lab.modes) operations(bench, sample, mode, evidence.layouts[layout]);
  }
  for (const [layout, rows] of bench.rows) solutions(layout, rows, evidence.strategies[layout]);
  assert.equal(totals.pairs, evidence.counts.pairs);
  assert.equal(totals.boards, evidence.counts.boards);
  assert.equal(
    totals.flips,
    evidence.verification.corrected_flips + evidence.verification.detected_flips,
  );
  assert.throws(() => Solver.interpret(bench.rows.get(""), ["OK"], ["AD"], [2]), /读数/);
  assert.throws(() => Solver.interpret(bench.rows.get(""), ["OK"], ["AD", "AD"], [1, 1]), /读数/);
  assert.throws(
    () => Solver.sufficient(bench.rows.get(""), ["OK"], [{ pair: "AD", bit: 0 }]),
    /矛盾/,
  );
  const hard = Lab.decode(bench, "#B39.both.AB-AC-AD-BC-BD-CD-AF-FG");
  assert.deepEqual(hard.left, ["R"]);
  checkSufficient(hard);
  const kept = Solver.sufficient(hard.table, Lab.conditions("EFG"), hard.log);
  assert.deepEqual(
    kept.evidence.map((r) => r.pair),
    ["AC", "FG"],
  );
  assert.deepEqual(
    kept.evidence.map((r) => r.returns),
    [["S"], ["L", "M", "V"]],
  );
  for (const bad of [
    "#B00",
    "#B45",
    "#B39.top.AC",
    "#B39.both.AF-AF",
    "#B01.both.AG",
    "#B39.both.XA",
    "#B39.top.AA",
    "#B39.same.AC",
    "#B39.both.CA",
    "#B39.top.AB?user",
    "#B39.both." + "AB-".repeat(32),
  ]) {
    assert.throws(() => Lab.decode(bench, bad));
    totals.invalidLinks++;
  }
  assert.equal(Lab.decode(bench, "#B39").truth.fault, "R");
  process.stdout.write(JSON.stringify(totals));
}
main().catch((e) => {
  console.error(e.message.slice(0, 180));
  process.exitCode = 1;
});
