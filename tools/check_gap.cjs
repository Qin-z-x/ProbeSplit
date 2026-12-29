/* Use the same separation code as the browser. Python also checks the compact
   result against a different geometric representation, see gap_score.py. */
"use strict";
const fs = require("node:fs"),
  assert = require("node:assert/strict");
const Z = require("../probesplit/static/fab-zip.js");
const A = require("../probesplit/static/fab-parse.js");
const G = require("../probesplit/static/fab-geometry.js");
const C = require("../probesplit/static/fab-compare.js");
const D = require("../probesplit/static/fab-gap.js");
const cli = require("./gap_cli.cjs");

function geometry(rows) {
  const results = [];
  for (const pair of rows) {
    const [a, b] = pair.map((m) => G.primitive(m));
    if (G.intersects(a, b)) {
      assert.throws(() => D.nearest(a, b));
      results.push(null);
      continue;
    }
    const out = D.nearest(a, b),
      reverse = D.nearest(b, a);
    assert.ok(Math.abs(reverse.distance - out.distance) < 1e-8);
    assert.ok(Math.abs(G.clearance(a, out.p)) < 1e-8);
    assert.ok(Math.abs(G.clearance(b, out.q)) < 1e-8);
    assert.ok(Math.abs(Math.hypot(out.p[0] - out.q[0], out.p[1] - out.q[1]) - out.distance) < 1e-8);
    results.push(out);
  }
  return results;
}
function edgeCases() {
  const rect = (p, w = 2, h = 2) => ({ shape: "R", a: p, b: p, w, h });
  const circle = (p, w = 2) => ({ ...rect(p, w, w), shape: "C" });
  const segment = (a, b) => ({ shape: "L", a, b, w: 2, h: 2 });
  const regular = [
    [rect([-2, -2]), rect([2, 2]), Math.sqrt(8)],
    [circle([-2, -2]), rect([2, 2]), Math.sqrt(18) - 1],
    [circle([-3, 0]), circle([3, 0]), 4],
    [circle([1, 3]), segment([-1, 0], [12, 0]), 1],
    [segment([-2, 5], [2, 5]), segment([5, 1], [1, 1]), 2],
    [segment([2, -2], [0, -2]), segment([5, -2], [7, -2]), 1],
    [segment([2, 2], [2, 2]), rect([-2, 2]), 2],
    [segment([7, 11], [-11, 11]), rect([3, 7]), 2],
    [{ ...rect([0, 0], 4, 2), shape: "O" }, circle([-4, 0]), 1],
    [circle([0, 4]), { ...rect([0, 0], 2, 4), shape: "O" }, 1],
    [segment([-1, 2], [2, -1]), segment([4, 0], [2, 2]), 3 / Math.SQRT2 - 2],
  ];
  for (const [a, b, d] of regular) {
    const [found] = geometry([[a, b]]);
    assert.ok(Math.abs(found.distance - d) < 1e-9);
  }
  assert.equal(geometry([[rect([2, 3]), circle([4, 3])]])[0], null);
  assert.equal(D.microns(0.200499), 200);
  assert.equal(D.microns(0.2005), 201);
  const rootOnly = (n) => ({
    pins: Array.from({ length: n }, (_, i) => ({ net: "N" + i, object: i })),
    objects: [],
    roots: Array.from({ length: n }, (_, i) => i),
  });
  for (const n of [1, 129]) assert.throws(() => D.measure(rootOnly(n)));
  const island = rootOnly(2);
  island.objects.push({ id: 2 });
  assert.throws(() => D.measure(island), /孤立/);
  for (const argv of [
    [],
    ["x.zip", "--bridge", "-1"],
    ["x.zip", "--bridge", "0"],
    ["x.zip", "--limit-um", "2e2"],
    ["x.zip", "--limit-um", "1000001"],
    ["x.zip", "--json", "--json"],
    ["--pads", "--pads"],
    ["x.zip", "--bridge", "9", "--bridge", "1"],
    ["x.zip", "y.zip"],
    ["x.zip", "--limit-um"],
  ])
    assert.throws(() => cli.options(argv));
  assert.deepEqual(cli.options(["--pads", "x.zip", "--limit-um", "0"]), {
    input: "x.zip",
    limit: 0,
    pads: true,
  });
  assert.equal(cli.options(["x.zip"]).limit, 200);
  const noCommon = { rows: [{ id: 0, all: null, pads: null }] };
  const filtered = D.summarize(noCommon, 1000000);
  assert.equal(filtered.noFace, 1);
  assert.equal(filtered.inside.length, 0);
  assert.equal(D.firstVisible(noCommon, filtered, { affected: [0] }), null);
  assert.throws(() => D.bridge({}, noCommon, noCommon.rows[0]), /没有同面/);
  return regular.length;
}
function checkRows(board, plan) {
  assert.equal(plan.rows.length, (plan.nets.length * (plan.nets.length - 1)) / 2);
  const ids = plan.nets.flatMap((n) => n.metal).sort((a, b) => a - b);
  assert.deepEqual(
    ids,
    board.objects.map((o) => o.id),
  );
  for (const row of plan.rows) {
    for (const key of ["all", "pads"]) {
      const h = row[key];
      if (!h) continue;
      assert.equal(h.marks.length, 2);
      const [a, b] = h.marks.map((i) => board.objects[i]);
      assert.equal(a.face, h.face);
      assert.equal(b.face, h.face);
      assert.equal(board.roots[a.id], plan.nets[row.a].root);
      assert.equal(board.roots[b.id], plan.nets[row.b].root);
      if (key === "pads") {
        assert.ok(row.all.distance <= h.distance + 1e-9);
        assert.equal(a.group, "Pad");
        assert.equal(b.group, "Pad");
      }
      for (const [i, p] of [h.p, h.q].entries()) {
        const own = plan.nets[i === 0 ? row.a : row.b].metal
          .map((id) => board.objects[id])
          .filter((o) => o.face === h.face);
        const d = Math.max(
          ...own
            .filter((m) => key !== "pads" || m.group === "Pad")
            .map((m) => G.clearance(G.primitive(m), p)),
        );
        assert.ok(Math.abs(d) < 1e-7);
        assert.ok(board.holes.every((hole) => G.clearance(G.primitive(hole), p) < 0));
      }
    }
  }
  for (const kind of ["all", "pads"]) {
    for (const limit of [0, 169, 200, 222, 250, 500, 1000, 1270, 1000000]) {
      const batch = D.summarize(plan, limit, kind);
      assert.equal(batch.outside + batch.inside.length, plan.rows.length);
      assert.equal(batch.sorted.length + batch.noFace, plan.rows.length);
      if (batch.firstOutside)
        assert.equal(D.merged(plan, batch, batch.firstOutside).detected, false);
      for (const r of batch.inside) assert.equal(D.merged(plan, batch, r).detected, true);
    }
  }
  for (const bad of [-0.1, 0.2, 1e6 + 1, Infinity, "200", null])
    assert.throws(() => D.summarize(plan, bad));
  assert.throws(() => D.summarize(plan, 200, "none"));
}
function testBridges(art, board, plan) {
  const batch = D.summarize(plan, 200);
  const source = structuredClone(board),
    results = [];
  for (const row of batch.sorted) {
    let out;
    try {
      out = D.bridge(board, plan, row);
    } catch (e) {
      assert.match(e.message, /铜边内缩与外扩/);
      results.push({ id: row.id, uncertain: true });
      continue;
    }
    // Independent replay from the parsed raw file, not the UI's reconstructed
    // hole lists. This is an injected instruction, never an original capture.
    const copy = structuredClone(art);
    copy.layers[row.all.face - 1].push({
      group: "Track",
      shape: "L",
      a: row.all.p,
      b: row.all.q,
      w: 0.06,
      h: 0.06,
    });
    const fresh = G.solve(copy);
    const report = C.compare(fresh, board).report;
    assert.equal(report.actualGroups, plan.nets.length - out.touched.length + 1);
    assert.equal(report.shorts, out.different);
    assert.equal(report.opens, 0);
    assert.ok(out.affected.includes(row.id));
    const detected = D.visibility(batch, out);
    const expected = batch.inside.filter((x) => {
      const i = plan.nets[x.a].pins[0],
        j = plan.nets[x.b].pins[0];
      return fresh.classes[i] === fresh.classes[j];
    });
    assert.deepEqual(
      detected,
      expected.map((r) => r.id),
    );
    const wide = D.visibility(D.summarize(plan, 250), out);
    for (const kind of ["all", "pads"]) {
      const threshold = D.firstVisible(plan, D.summarize(plan, 0, kind), out);
      assert.ok(threshold > 0);
      const below = D.summarize(plan, threshold - 1, kind),
        at = D.summarize(plan, threshold, kind);
      assert.equal(D.visibility(below, out).length, 0);
      assert.ok(D.visibility(at, out).length > 0);
      const doc = D.documentFor(board, plan, at, out);
      assert.equal(doc.synthetic.source_pair, row.id);
      assert.equal(doc.synthetic.first_visible_um, threshold);
      assert.equal(doc.synthetic.changed_pin_pairs, report.shorts);
      assert.equal(doc.physical_test, false);
      assert.deepEqual(doc.synthetic.inside_pairs, D.visibility(at, out));
      assert.ok(doc.pairs.every((p) => p.in_window === p.rank <= doc.inside));
    }
    results.push({
      id: row.id,
      nets: out.touched.map((i) => plan.nets[i].name),
      different: out.different,
      at200: detected,
      at250: wide,
      atPads500: D.visibility(D.summarize(plan, 500, "pads"), out),
      minimum: ["all", "pads"].map((kind) =>
        D.firstVisible(plan, D.summarize(plan, 200, kind), out),
      ),
    });
  }
  assert.deepEqual(board, source);
  return results;
}
async function verify(input) {
  const examples = {},
    refused = [],
    controls = edgeCases();
  let bridges = null,
    cross = null,
    base,
    short;
  for (const [key, value] of Object.entries(input.samples)) {
    const name = key.replace(/^1(40|48)-/, "");
    if (name === "K03X") continue;
    const archive = await Z.read(Buffer.from(value, "base64"));
    const art = A.parse(archive);
    const board = G.solve(art);
    if (name === "K01") base = board;
    if (name === "K03") short = board;
    if (!["K01", "K05", "K07", "Pulse", "Practice"].includes(name)) {
      assert.ok(D.available(board));
      assert.throws(() => D.measure(board));
      refused.push(key);
      continue;
    }
    assert.equal(D.available(board), "");
    const plan = D.measure(board);
    checkRows(board, plan);
    const r = D.summarize(plan, 200);
    const doc = D.documentFor(board, plan, r);
    assert.deepEqual(doc, cli.run(board, { limit: 200 }));
    assert.equal(Object.hasOwn(doc, "synthetic"), false);
    assert.ok(
      doc.pairs.every((p) =>
        p.rank === null ? !p.all && !p.in_window : r.sorted[p.rank - 1].id === p.index,
      ),
    );
    assert.throws(() => cli.run(board, { limit: 200, bridge: r.sorted.length + 1 }));
    assert.equal(doc.physical_test, false);
    examples[key] = { doc, shared: r.shared };
    if (name === "Pulse") {
      assert.equal(r.inside.length, 8);
      assert.equal(r.shared, 0);
      assert.equal(r.outside, 97);
      assert.equal(D.summarize(plan, 200, "pads").inside.length, 0);
      assert.equal(D.summarize(plan, 250).inside.length, 10);
      bridges = testBridges(art, board, plan);
      const dropped = bridges[8];
      assert.deepEqual(dropped.nets, ["BAT", "GND"]);
      assert.equal(dropped.at200.length, 0);
      assert.equal(dropped.at250.length, 1);
      assert.equal(dropped.different, 80);
      const bridge = cli.run(board, { limit: 200, bridge: 9 });
      assert.equal(bridge.synthetic.first_visible_um, 222);
      assert.ok(cli.summary(bridge).includes("80 对端点"));
      const pads = cli.run(board, { limit: 200, pads: true, bridge: 14 });
      const all = cli.run(board, { limit: 200, bridge: 20 });
      assert.equal(pads.synthetic.source_pair, all.synthetic.source_pair);
      assert.equal(pads.synthetic.first_visible_um, 320);
      assert.equal(all.synthetic.first_visible_um, 192);
      assert.deepEqual(all.synthetic.joined, ["CC1", "GND", "VBUS"]);
      assert.equal(all.synthetic.changed_pin_pairs, 150);
      assert.equal(all.synthetic.inside_pairs.length, 2);
      assert.equal(pads.synthetic.inside_pairs.length, 0);
      assert.ok(cli.summary(pads).includes("范围内没有网对"));
      assert.equal(
        cli.run(board, { limit: 320, pads: true, bridge: 14 }).synthetic.inside_pairs.length,
        1,
      );
      assert.throws(
        () => D.bridge({ ...board, objects: new Array(2048) }, plan, plan.rows[0]),
        /超过/,
      );
    }
    if (name === "Practice") assert.equal(r.noFace, 38);
  }
  const order = D.ranked(D.measure(base), "all"),
    nets = D.measure(base).nets;
  cross = order.map((row) => {
    const a = nets[row.a],
      b = nets[row.b];
    return { nets: [a.name, b.name], short: short.classes[a.pins[0]] === short.classes[b.pins[0]] };
  });
  assert.deepEqual(
    cross.map((p) => p.short),
    [false, false, true],
  );
  return { examples, refused, controls, bridges, cross, geometry: geometry(input.shapes || []) };
}
async function main() {
  if (process.argv[2] === "--page") {
    const page = fs.readFileSync("docs/inspect.html", "utf8");
    const json = page.match(/<script id="zips" type="application\/json">([^<]+)<\/script>/u);
    const out = await verify({ samples: JSON.parse(json[1]) });
    console.log(
      JSON.stringify({
        eligible: Object.keys(out.examples).length,
        refused: out.refused.length,
        injections: out.bridges.length,
        firstFiveShared: out.examples.Pulse.shared,
        syntheticExcluded: "K03X",
      }),
    );
    return;
  }
  process.stdout.write(JSON.stringify(await verify(JSON.parse(fs.readFileSync(0, "utf8")))));
}
if (require.main === module)
  main().catch((e) => {
    console.error(e);
    process.exitCode = 1;
  });
module.exports = { verify };
