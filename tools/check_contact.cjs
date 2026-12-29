/* Run the offline contact planner from board files, not from stored radii. */
"use strict";
const fs = require("node:fs");
const assert = require("node:assert/strict");
const G = require("../probesplit/static/contact-geometry.js");
const T = require("../probesplit/static/zipopen-geometry.js");
const P = require("../probesplit/static/contact-plan.js");
const PRESETS = [100, 200, 400, 600];

function examine(model, pads, mode) {
  const plan = P.profile(model.matrix, pads, mode);
  const routes = PRESETS.map((d) => {
    const r = P.radius(d, 50),
      state = P.status(plan, r);
    const leaves = [];
    function walk(rows, steps) {
      const branch = P.route(model, plan, r, rows);
      if (!branch.next) {
        assert.equal(branch.reachable.length, 1);
        assert(branch.remaining.length > 0);
        const extra = P.supplement(model, plan, { diameter: d, offset: 50, fault: null }, branch);
        leaves.push({ steps, remaining: branch.remaining, extra });
        return;
      }
      assert(steps.length < model.matrix.hypotheses.length);
      assert(!steps.some((t) => t[0] === branch.index));
      for (const value of ["open", "closed"]) {
        walk(
          rows.concat({ pair: branch.next.pair, value }),
          steps.concat([[branch.index, Number(value === "closed")]]),
        );
      }
    }
    walk([], []);
    return { diameter: d, ...state, leaves };
  });
  const weights = plan.edges.map((e) => [e.index, e.low, e.high, e.poses[0].faces]);
  return { weights, critical: plan.critical, curve: plan.curve, possible: plan.possible, routes };
}

async function inspect(bytes) {
  const { board: b, masks } = await G.read(bytes);
  // Validate registration independently, including the faces of rejected inputs.
  // For the interactive product the catalogue must pass before any use of a site.
  const contacts = G.contacts(
    b,
    masks,
    b.pins.map((_, i) => i),
  );
  const pins = b.pins.map((p) => ({ face: p.face, label: p.label, x_mm: p.xy[0], y_mm: p.xy[1] }));
  let nets;
  try {
    nets = T.catalog(b);
  } catch (e) {
    assert.match(e.message, /飞线|开路或短接/);
    return { contacts, pins, stop: true };
  }
  const models = nets
    .filter((n) => !n.stop)
    .map((net) => {
      const model = T.model(b, net.name);
      const pads = model.pins.map((i) => contacts[i]);
      const modes = Object.fromEntries(P.modes.map((mode) => [mode, examine(model, pads, mode)]));
      return { model, modes };
    });
  return { pins, contacts, models };
}
async function main() {
  const all = JSON.parse(fs.readFileSync(0, "utf8"));
  const report = {};
  for (const [name, src] of Object.entries(all)) {
    report[name] = await inspect(Buffer.from(src, "base64"));
  }
  process.stdout.write(JSON.stringify(report));
}
if (require.main === module)
  main().catch((e) => {
    console.error(e);
    process.exitCode = 1;
  });
module.exports = { inspect };
