/* Emit the entire no-skip decision tree, without telling the planner which
   copper or missed-contact hypothesis generated a reading. Python enumerates
   those possibilities independently on every branch. */
"use strict";
const fs = require("node:fs");
const assert = require("node:assert/strict");
const { inspect } = require("./check_contact.cjs");
const P = require("../probesplit/static/contact-plan.js");
const R = require("../probesplit/static/contact-review.js");
const G = require("../probesplit/static/contact-geometry.js");
const N = require("../probesplit/static/contact-notes.js");
const { createHash } = require("node:crypto");
let replays = 0;
function trace(model, pads, plan, diameter, reference, version) {
  const cfg = { mode: plan.mode, diameter, offset: 50, fault: null };
  const r = P.radius(diameter, 50);
  function walk(rows, controls) {
    const primary = P.route(model, plan, r, rows);
    const audit = R.analyze(model, pads, plan, cfg, primary, controls);
    const notes = N.make(reference, version, model.net, pads, plan, cfg, primary, audit);
    const saved = N.read(JSON.stringify(notes), reference);
    assert.deepEqual(N.replay(saved, reference, version, model, pads, plan), { rows, controls });
    replays++;
    const node = { board: primary.remaining, review: null };
    if (audit) {
      const { controls: record, ...info } = audit;
      assert.deepEqual(record, controls);
      node.review = info;
    }
    const edge = primary.next ? plan.edges.find((e) => e.index === primary.index) : null;
    const choice = edge
      ? { index: edge.index, pair: edge.pair, faces: edge.poses[0].faces }
      : audit?.next;
    if (!choice) return node;
    assert.ok(rows.length + controls.length < 100);
    const { index, pair, faces } = choice;
    node.query = [index, ...faces];
    for (const value of ["open", "closed"]) {
      const row = { pair, value, diameter };
      node[value] = edge
        ? walk(rows.concat(row), controls)
        : walk(rows, controls.concat({ ...row, index, faces }));
    }
    return node;
  }
  return walk([], []);
}
async function main() {
  const all = JSON.parse(fs.readFileSync(0, "utf8"));
  const report = {},
    trees = {};
  for (const [key, source] of Object.entries(all)) {
    const rec = await inspect(Buffer.from(source, "base64"));
    report[key] = rec;
    if (rec.stop || key.startsWith("140-")) continue;
    const bytes = Buffer.from(source, "base64");
    const reference = {
      sample: key,
      reference_sha256: createHash("sha256").update(bytes).digest("hex"),
    };
    const { board } = await G.read(bytes);
    trees[key] = [];
    for (const item of rec.models) {
      const m = item.model,
        p = m.pins.map((i) => rec.contacts[i]);
      const variants = [];
      for (const mode of P.modes) {
        const plan = P.profile(m.matrix, p, mode);
        for (const d of P.presets)
          variants.push({ mode, d, tree: trace(m, p, plan, d, reference, board.version) });
      }
      trees[key].push({ net: m.net, variants });
    }
  }
  process.stdout.write(JSON.stringify({ report, trees, replays }));
}
if (require.main === module)
  main().catch((e) => {
    console.error(e);
    process.exitCode = 1;
  });
