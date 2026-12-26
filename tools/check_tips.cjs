/* Pure coordinate and printed-card tests. No DOM, network or EDA required. */
"use strict";
const fs = require("node:fs");
const assert = require("node:assert/strict");
const tips = require("../probesplit/static/tips.js");
const data = JSON.parse(fs.readFileSync(0, "utf8"));
const zoomed = {
  layer: 2,
  flipped: true,
  whole: false,
  zoom: 4.7,
  pan: [61, 70],
  focusedPair: ["J1.7~1", "@PS1"],
};
assert.equal(tips.follow(zoomed, ["J1.7~1", "@PS1"]), zoomed);
assert.deepEqual(tips.follow(zoomed, ["D2.1", "J1.7~3"]), {
  layer: 0,
  flipped: true,
  whole: false,
  zoom: 1,
  pan: [0, 0],
});
assert.equal(tips.follow(zoomed, []).zoom, 1);
let pairs = 0,
  mixed = 0,
  through = 0,
  orientations = 0;
for (const model of data.cases) {
  const board = data.boards[model.board];
  const { contacts, matrix } = model;
  const samples = new Map();
  assert.equal(tips.plan(model, []), null);
  assert.equal(tips.plan(model, [matrix.terminals[0], matrix.terminals[0]]), null);
  for (const pair of matrix.tests) {
    const common = [1, 2].filter((k) => pair.every((n) => contacts[n][k]));
    ++pairs;
    if (common.length === 0) ++mixed;
    if (common.length === 2) ++through;
    for (const face of [1, 2]) {
      const plan = tips.plan(model, pair, face);
      assert.deepEqual(
        plan.points.map((p) => p.name),
        pair,
      );
      assert.equal(plan.points[0].side === plan.points[1].side, common.length > 0);
      for (const p of plan.points) {
        if (common.includes(face)) assert.equal(p.side, face);
        assert.deepEqual(p.xy, contacts[p.name][p.side].xy);
        assert.equal(p.radius, contacts[p.name][p.side].radius);
      }
      const order = plan.points.map((p) => p.side).join("-");
      if (!samples.has(order)) samples.set(order, plan);
    }
  }
  for (const [name, choices] of Object.entries(contacts)) {
    const pad = board.pads.find((p) => p.label === name);
    for (const loc of Object.values(choices)) {
      const [x, y] = loc.xy;
      if (pad.hole) assert.notDeepEqual([x, y], pad.xy);
      for (const scale of [0.65, 13.7, 112]) {
        const w = 377,
          h = 289,
          k = 6.2,
          dy = -14.1;
        const projection = (flipped) =>
          tips.transform(w, h, [flipped ? -k : k, dy], scale, { x: 8.63, y: 12.29 }, flipped);
        const a = projection(false),
          b = projection(true);
        assert.ok(Math.abs(a.X(x) + b.X(x) - w) < 1e-9);
        assert.equal(a.Y(y), b.Y(y));
        for (const q of [a, b]) {
          const [i, j] = q.xy(q.X(x), q.Y(y));
          assert.ok(Math.hypot(i - x, j - y) < 1e-9);
        }
      }
    }
  }
  for (const plan of samples.values()) {
    ++orientations;
    const raw = tips.card(
      { ...board, name: 'A & </title><script>alert(1)</script><title>"' },
      model,
      plan,
    );
    assert.match(raw, /&amp; &lt;\/title&gt;&lt;script&gt;/);
    assert.doesNotMatch(raw, /<script|<foreignObject|\son\w+=|href=|NaN|undefined|Infinity/i);
    assert.match(raw, /^<svg [^>]+>/);
    assert.ok(raw.endsWith("</svg>"));
    for (const spot of plan.points) {
      assert.ok(raw.includes(spot.side === 2 ? "底面 · X ←" : "顶面 · X →"));
      assert.ok(raw.includes(spot.xy[0].toFixed(4)) && raw.includes(spot.xy[1].toFixed(4)));
    }
  }
}
const gnd = data.cases.find((c) => c.net === "GND" && c.contacts["@PS1"]);
for (const [first, filename] of [
  ["J1.7~1", "gnd-slot"],
  ["C1.2", "gnd-mixed"],
]) {
  const stored = fs
    .readFileSync("examples/cards/" + filename + ".svg", "utf8")
    .replaceAll("\r\n", "\n")
    .trim();
  const generated = tips.card(data.boards[gnd.board], gnd, tips.plan(gnd, [first, "@PS1"], 2));
  assert.equal(stored, generated);
}
process.stdout.write(JSON.stringify({ pairs, mixed, through, orientations }));
