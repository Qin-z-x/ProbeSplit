/* Verify the same code that runs in the portable page, without a browser. */
"use strict";
const C = require("../probesplit/static/motion-core.js");
const fs = require("node:fs");
const assert = require("node:assert/strict");
const input =
  process.argv[2] === "--page"
    ? fs
        .readFileSync("docs/move.html", "utf8")
        .match(/<script id="motion-data" type="application\/json">([^<]*)<\/script>/u)[1]
    : fs.readFileSync(0, "utf8");
const batch = JSON.parse(input);
let guided = 0,
  custom = 0,
  measurements = 0,
  kept = 0,
  profiles = 0;
for (const model of batch.cases) {
  const m = model.matrix;
  for (const profile of Object.values(model.profiles)) {
    for (const p of [profile, profile.fixed].filter(Boolean)) {
      profiles++;
      const all = C.actions(model, p);
      for (const truth of m.hypotheses) {
        const end = m.hypotheses.filter((x) =>
          all.every((a) => m.signature[x][a.test] === m.signature[truth][a.test]),
        );
        assert.deepEqual(
          end,
          p.groups.find((group) => group.includes(truth)),
        );
        for (const [kind, plan] of Object.entries(p.plans)) {
          const run = C.replay(model, p, kind, truth);
          assert(run.done);
          assert.deepEqual(run.remaining, end);
          assert.deepEqual([run.rows.length, run.landings, run.mixed], plan.costs[truth]);
          let last = [],
            fresh = 0;
          const records = C.log(model, p, run.rows);
          assert.equal(records.schema, "probesplit.log/1");
          assert.deepEqual(records.blocked, p.blocked);
          for (const [index, r] of run.rows.entries()) {
            const pair = m.tests[r.test],
              value = m.signature[truth][r.test] === "1" ? "closed" : "open";
            assert.deepEqual(records.readings[index], { pair, value, source: "simulation" });
            const now = r.tips.map((t) => JSON.stringify([t.name, t.face]));
            assert.equal(new Set(now).size, 2);
            for (const [j, t] of r.tips.entries()) {
              assert.equal(t.kept, last.includes(now[j]));
              if (t.kept) {
                kept++;
                assert.equal(last[j], now[j]);
              } else fresh++;
              assert(!p.blocked.includes(t.name));
              assert.deepEqual(t.xy, model.contacts[t.name][t.face].xy);
              assert(t.radius * 2 >= p.min_diameter);
            }
            if (p.hold) assert(now.includes(JSON.stringify(p.hold)));
            if (p.mode === "same") assert.equal(r.faces[0], r.faces[1]);
            if (p.mode === "top") assert.deepEqual(r.faces, [1, 1]);
            if (p.mode === "bottom") assert.deepEqual(r.faces, [2, 2]);
            assert.equal(r.landings, now.filter((u) => !last.includes(u)).length);
            assert(r.before > r.count);
            measurements++;
            last = now;
          }
          const steps = run.rows.map((r) => ({ ...r, pair: m.tests[r.test] }));
          const cascade = C.state(model, p, kind, C.fromRun(model, steps), all);
          assert.deepEqual(cascade.remaining, end);
          assert.equal(fresh, run.landings);
          guided++;
        }
        const rows = [];
        for (;;) {
          const st = C.state(model, p, "custom", rows, all);
          if (st.done) {
            assert.deepEqual(st.remaining, end);
            break;
          }
          // Deliberately ignore the suggested policy. Try actual fingers
          // in reverse placement order, retaining every physical restriction.
          const choice = st.possible.at(-1);
          rows.push(C.event(choice, C.observe(model, truth, choice), "simulation"));
          assert(rows.length < m.hypotheses.length);
        }
        custom++;
      }
    }
  }
}
console.log(JSON.stringify({ profiles, guided, custom, measurements, kept }));
