/* Synthetic double-sided two-pad example. It exercises a two-step re-test
   not found among the public samples and never enters the published counts. */
"use strict";
const assert = require("node:assert/strict");
const N = require("../probesplit/static/contact-notes.js");
const P = require("../probesplit/static/contact-plan.js");
const R = require("../probesplit/static/contact-review.js");
const pads = ["A", "B"].map((name, i) => ({
  name,
  faces: [1, 2].map((face) => ({
    face,
    point: [i * 4, 1],
    low: 300000,
    high: 300000,
    pad: { a: [i * 4, 1], w: 1, h: 1 },
  })),
}));
const model = {
  matrix: {
    terminals: ["A", "B"],
    tests: [["A", "B"]],
    hypotheses: ["OK", "T01"],
    signature: { OK: "1", T01: "0" },
  },
};
const mode = "both",
  cfg = { diameter: 200, offset: 50, mode, fault: null },
  plan = P.profile(model.matrix, pads, mode);
const route = P.route(model, plan, 155000, [{ pair: ["A", "B"], diameter: 200, value: "open" }]);
let go = (ctrl = []) => R.analyze(model, pads, plan, cfg, route, ctrl);
const q = go();
const row = (value) => ({
  index: q.next.index,
  pair: q.next.pair,
  faces: q.next.faces,
  value,
  diameter: 200,
});

assert.equal(q.depth, 2);
assert.deepEqual(q.next.faces, [1, 2]);
assert.equal(q.groups.length, 3);
assert.equal(q.pairs, 1);
assert.equal(q.poses, 4);
assert.equal(q.contacts.length, 4);
assert.deepEqual(q.groups[0], { board: true, loss: [0, 2] });
const c1 = go([row("closed")]);
assert.deepEqual(c1.contacts, [{ terminal: "B", face: 1 }]);
assert.deepEqual(c1.board, []);
assert.equal(c1.depth, 0);
const o1 = go([row("open")]);
assert.equal(o1.depth, 1);
assert.deepEqual(o1.next.faces, [2, 1]);
const row2 = (value) => ({ ...row(value), faces: [2, 1] });
const o2 = go([row("open"), row2("open")]);
assert.equal(o2.depth, 0);
assert.deepEqual(o2.contacts, [
  { terminal: "A", face: null },
  { terminal: "B", face: null },
]);
assert.deepEqual(o2.board, ["T01"]);
const c2 = go([row("open"), row2("closed")]);
assert.deepEqual(c2.contacts, [{ terminal: "A", face: 1 }]);
assert.deepEqual(c2.board, []);
const skipped = go([row("skip")]);
assert.equal(skipped.poses, 0);
assert.equal(skipped.depth, 0);
assert.deepEqual(skipped.contacts, q.contacts);
assert.throws(() => go([row("open"), row("closed")]), /已经量过/);
assert.throws(() => go([row("skip"), row2("closed")]), /跳过/);
assert.throws(() => go([{ ...row("open"), diameter: 199 }]), /条件/);
assert.throws(() => go([{ ...row("open"), faces: [1, 3] }]), /接触圆/);
assert.throws(() => go(Array(100).fill(row("open"))), /100/);
const cfgTop = { ...cfg, mode: "top" };
const top = P.profile(model.matrix, pads, "top");
assert.throws(() => R.analyze(model, pads, top, cfgTop, route, [row("open")]), /接触圆/);
assert.equal(R.analyze(model, pads, top, cfgTop, route).next, null);
const normal = P.route(model, plan, 155000, [{ pair: ["A", "B"], diameter: 200, value: "closed" }]);
assert.equal(R.analyze(model, pads, plan, cfg, normal), null);
assert.throws(() => R.analyze(model, pads, plan, cfg, normal, [row("open")]), /没有断/);
const noRead = P.route(model, plan, 155000, [{ pair: ["A", "B"], diameter: 200, value: "skip" }]);
assert.equal(R.analyze(model, pads, plan, cfg, noRead), null);
for (const end of [q, c1, o1, c2, o2, skipped]) {
  const ref = { reference_sha256: "1".repeat(64), sample: "synthetic" };
  const saved = N.make(ref, "test", "S", pads, plan, cfg, route, end);
  const back = N.replay(
    N.read(JSON.stringify(saved), ref),
    ref,
    "test",
    { ...model, net: "S" },
    pads,
    plan,
  );
  assert.deepEqual(back, { rows: route.rows, controls: end.controls });
}
const pinched = structuredClone(pads);
pinched[1].faces[1].low = 154999;
const small = P.profile(model.matrix, pinched, "both");
const limited = R.analyze(model, pinched, small, cfg, route);
assert.equal(limited.poses, 2);
assert.equal(limited.depth, 1);
assert.deepEqual(limited.next.faces, [2, 1]);
console.log("two-step followup, restricted faces, margin, skip and notes checked");
