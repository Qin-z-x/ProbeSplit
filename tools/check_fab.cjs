/* Pure Node.js verification of the exact engines included in the offline inspector. */
"use strict";
const fs = require("node:fs"),
  assert = require("node:assert/strict");
const Z = require("../probesplit/static/fab-zip.js");
const A = require("../probesplit/static/fab-parse.js");
const G = require("../probesplit/static/fab-geometry.js");
const C = require("../probesplit/static/fab-compare.js");
const F = require("../probesplit/static/fab-facts.js");
const { options, summary } = require("./fab_cli.cjs");

function graphCheck(board) {
  const { objects, bridges, graph, classes, pins } = board;
  for (const [i, neighbors] of graph.entries()) {
    for (const [other, hole] of neighbors) {
      assert.ok(graph[other].some(([j, k]) => j === i && k === hole));
      if (hole !== null) {
        assert.ok(
          bridges.some(
            (b) =>
              b.hole === hole &&
              ((b.top === i && b.bottom === other) || (b.top === other && b.bottom === i)),
          ),
        );
        assert.notEqual(objects[i].face, objects[other].face);
      } else assert.equal(objects[i].face, objects[other].face);
    }
  }
  let connected = 0,
    crossings = 0;
  for (let i = 0; i < pins.length; i++)
    for (let j = i + 1; j < pins.length; j++) {
      const answer = C.trace(board, i, j);
      assert.equal(answer.closed, classes[i] === classes[j]);
      if (answer.closed) {
        const route = answer.red;
        assert.equal(route[0], pins[i].object);
        assert.equal(route.at(-1), pins[j].object);
        assert.equal(new Set(route).size, route.length);
        for (const pad of answer.collars) {
          assert.ok(!route.includes(pad));
          assert.equal(board.roots[pad], board.roots[route[0]]);
        }
        const holes = [];
        for (let k = 1; k < route.length; k++) {
          const next = graph[route[k - 1]].find(([id]) => id === route[k]);
          assert.ok(next);
          if (next[1] !== null) holes.push(next[1]);
        }
        assert.deepEqual(holes, answer.holes);
        connected++;
        if (holes.length) crossings++;
      } else {
        const first = new Set(answer.red),
          second = new Set(answer.blue);
        assert.ok(first.has(pins[i].object) && second.has(pins[j].object));
        for (const id of second) assert.ok(!first.has(id));
        for (const island of [first, second])
          for (const id of island) assert.ok(graph[id].every(([n]) => island.has(n)));
      }
    }
  assert.throws(() => C.trace(board, 0, 0));
  return { connected, crossings };
}

async function controls(bytes) {
  const archive = await Z.read(bytes),
    art = A.parse(archive);
  const original = G.solve(art);
  let refused = 0;
  const invalid = (fn) => {
    assert.throws(fn);
    refused++;
  };
  const file = (key, fn) =>
    invalid(() =>
      G.solve(A.parse({ ...archive, text: { ...archive.text, [key]: fn(archive.text[key]) } })),
    );
  const pins = (fn) =>
    file("pins", (s) => {
      const d = JSON.parse(s);
      fn(d);
      return JSON.stringify(d);
    });
  const geometry = (fn) =>
    invalid(() => {
      const b = structuredClone(art);
      fn(b);
      G.solve(b);
    });
  // File format, layer order, controlled coordinates and tool state.
  for (const [from, to] of [
    ["MOMM", "MOIN"],
    ["FSLAX45Y45", "FSLAX46Y46"],
    ["G75*", "G75*\n%LPC*%"],
    ["G54D10*", "G54D999*"],
    ["M02*", ""],
    ["G01X", "G03X"],
    ["Copper Areas: 0", "Copper Areas: 1"],
    ["Rotated: No", "Rotated: Yes"],
    ["Layer Configs: 1,2", "Layer Configs: 1,2,15"],
    ["Pad,Via,Track", "Pad,Track"],
    ["G04 Pad End*", "G04 Track End*"],
    ["G01X", "G36*\nG01X"],
  ]) {
    file("top", (s) => s.replace(from, to));
  }
  file("bottom", () => archive.text.top);
  file("outline", (s) => s.replace("G04 Rect End*", "G01X0Y1000D01*\nG04 Rect End*"));
  file("outline", (s) => s.replaceAll("6096000", "1200000"));
  file("holes", () => undefined);
  file("holes", (s) => s.replace("PLATED", "NON_PLATED"));
  file("holes", (s) => s.replace("G90", "G91"));
  file("holes", (s) => s.replace("X54.102", "X54102"));
  file("vias", (s) => s.replace("X54.102", "X55.102"));
  file("pins", (s) => s.replace("{", '{ "length\\u0055nit":"mm",'));
  pins((d) => {
    d.lengthUnit = "inch";
  });
  pins((d) => {
    d.remark = ["unknown"];
  });
  pins((d) => {
    d.pins.fields[1] = "PIN_NO";
  });
  pins((d) => {
    d.pins.rows.pop();
  });
  pins((d) => {
    d.pins.rows[0][1] = "";
  });
  pins((d) => {
    d.pins.rows[0][6] += " ";
  });
  pins((d) => {
    d.pins.rows[0][1] = "A\u202e1";
  });
  pins((d) => {
    d.pins.rows[0][3] += 1;
  });
  pins((d) => {
    d.pins.rows[0][0] = d.pins.rows[1][0];
  });
  pins((d) => {
    d.pins.rows[0][5] = "DIP";
  });
  pins((d) => {
    d.pins.rows[0][4] = "B";
  });
  pins((d) => {
    d.pins.rows[0][9] = 9999;
  });
  pins((d) => {
    d.pins.rows.push([999, ...d.pins.rows[0].slice(1)]);
  });
  geometry((a) => a.holes.push(a.holes[0]));
  geometry((a) => {
    const m = a.layers[1].find((x) => x.group === "Via");
    m.h = m.w = 0.31;
  });
  geometry((a) => {
    a.layers[0] = a.layers[0].filter((x) => x.group !== "Via");
  });
  geometry((a) => {
    a.layers[1].find((x) => x.group === "Pad").a[0] = -1;
  });
  geometry((a) => {
    // A hairline that almost touches B1. Inner and outer groups disagree.
    a.layers[0].push({
      a: [33.782, 26.67],
      b: [24.689, 22.86],
      group: "Track",
      shape: "L",
      w: 0.2,
      h: 0.2,
    });
  });
  invalid(() => C.compare(original, { ...original, fly: true }));
  invalid(() => C.compare(original, { ...original, outline: [0, 0, 61, 33] }));
  invalid(() => C.compare(original, { ...original, pins: original.pins.slice(1) }));
  invalid(() => C.compare(original, { ...original, classes: original.pins.map((p, i) => i) }));
  // A repeated line or a reversed draw need not change any positive copper.
  const clone = structuredClone(art),
    t = clone.layers[0].find((m) => m.group === "Track");
  clone.layers[0].push({ ...t, a: t.b, b: t.a });
  const equal = C.compare(G.solve(clone), original);
  assert.deepEqual(equal.flags, []);
  const renamed = structuredClone(art);
  for (const p of renamed.pins) if (p.net === "STAR") p.net = "other";
  assert.deepEqual(C.compare(G.solve(renamed), original).flags, ["names"]);
  const split = structuredClone(art);
  const ix = split.layers[0].findIndex((m) => m.group === "Track");
  const segment = split.layers[0][ix],
    point = segment.a.map((v, i) => (v + segment.b[i]) / 2);
  split.layers[0].splice(ix, 1, { ...segment, b: point }, { ...segment, a: point });
  const result = C.compare(G.solve(split), original);
  assert.deepEqual(result.flags, ["instructions"]);
  assert.equal(result.changes.examples.length, 0);
  assert.equal(Z.crc32(Buffer.from("123456789")), 0xcbf43926);
  const reject = async (v) => {
    await assert.rejects(() => Z.read(v));
    refused++;
  };
  await reject(bytes.subarray(0, bytes.length - 1));
  await reject(Buffer.alloc(30));
  await reject(new Uint8Array(Z.MAX_BYTES + 1));
  for (const place of [0, 6, 14, 18, 22, 30, bytes.length - 8, bytes.length - 14]) {
    const changed = Buffer.from(bytes);
    changed[place] ^= 1;
    await reject(changed);
  }
  const broken = Buffer.from(bytes);
  const row = Z.directory(broken).values().next().value;
  row.bytes[0] ^= 1;
  await reject(broken);
  await assert.rejects(() => C.run(broken), /^Error: 待查包/);
  await assert.rejects(() => C.run(bytes, broken), /^Error: 参考包/);
  await assert.rejects(() => C.run(bytes, Buffer.from(bytes)), /内容完全相同/);
  refused += 3;
  assert.deepEqual(options(["a.zip", "--reference", "b.zip", "--json"]), {
    input: "a.zip",
    reference: "b.zip",
    json: true,
  });
  invalid(() => options(["--reference"]));
  invalid(() => options(["a.zip", "b.zip"]));
  invalid(() => options(["--json", "--json", "a.zip"]));
  assert.ok(summary(C.documentFor(equal)).includes("不能判定加工合格"));
  return refused;
}
function checkDisplay(data) {
  const { report, target } = data;
  const labels = F.labeler(target.pins, true);
  assert.equal(new Set(target.pins.map((_, i) => labels(i))).size, target.pins.length);
  assert.ok(F.notices(data).includes("未做实物电测"));
  const headline = F.headline(data);
  assert.ok(headline && !headline.includes("undefined"));
  const groups = F.categories(data);
  assert.ok(groups.some((g) => g.rows.length));
  for (const g of groups) {
    if (g.key === "copper") continue;
    for (const pair of g.rows) {
      const verdict = F.decision(data, pair);
      assert.equal(verdict.closed, C.trace(target, ...pair).closed);
      assert.equal(verdict.expected, g.key === "explore" ? verdict.closed : g.key === "open");
      if (g.key !== "explore") assert.notEqual(verdict.expected, verdict.closed);
      assert.ok(Number.isFinite(Number(verdict.distance)));
    }
  }
  if (report.opens + report.shorts === 0 && data.changes?.examples.length)
    assert.ok(headline.includes("铜区有变化"));
  if (report.opens + report.shorts > 0 && F.count(data.local) === 0)
    assert.ok(headline.includes("单包核对一致"));
}
async function verify(samples) {
  const zip = Object.fromEntries(
    Object.entries(samples).map(([id, s]) => [id, Buffer.from(s, "base64")]),
  );
  const all = !!zip["140-K01"];
  const baseKey = all ? "148-K01" : "K01",
    base = await C.solve(zip[baseKey]);
  const results = {};
  for (const [name, bytes] of Object.entries(zip)) {
    const board = await C.solve(bytes);
    const key = name.replace(/^1(40|48)-/, "");
    const input = key.startsWith("K") ? base : null;
    const data = C.compare(board, input);
    checkDisplay(data);
    if (input) checkDisplay(C.compare(board));
    const doc = C.documentFor(data);
    const stats = graphCheck(board);
    if (key === "K03X") {
      const alone = C.compare(board);
      assert.deepEqual(alone.flags, []);
      assert.equal(doc.local.shorts, 0);
      assert.equal(doc.report.shorts, 12);
      assert.equal(doc.renamed, 4);
      assert.ok(data.flags.includes("assignment"));
    }
    if (key === "K05" || key === "K07") {
      assert.deepEqual(doc.flags, ["copper"]);
      assert.ok(doc.changes.examples.length);
      if (key === "K05") assert.ok(C.contextSpan(data, doc.changes.examples[0]) >= 18);
    }
    if (key === "K04") {
      assert.deepEqual([doc.report.opens, doc.report.shorts], [3, 3]);
      assert.deepEqual(
        doc.report.open[0].map((i) => doc.pins[i].label),
        ["A2_1", "B2_1"],
      );
      assert.deepEqual(
        doc.report.short[0].map((i) => doc.pins[i].label),
        ["A2_1", "B1_1"],
      );
    }
    if (key === "K01") assert.deepEqual(doc.flags, []);
    if (name === "Pulse" || name === "Practice") {
      assert.equal(board.pins.length, name === "Pulse" ? 60 : 76);
      assert.deepEqual(doc.flags, []);
      assert.equal(board.repeats, name === "Pulse" ? 8 : 0);
    }
    results[name] = { doc, stats };
  }
  assert.equal(Object.keys(results).length, all ? 19 : 11);
  return { results, refused: await controls(zip[baseKey]) };
}
async function check() {
  if (process.argv[2] === "--page") {
    const html = fs.readFileSync("docs/inspect.html", "utf8");
    const source = html.match(/<script id="zips" type="application\/json">([^<]+)<\/script>/u);
    const { results, refused } = await verify(JSON.parse(source[1]));
    const pairs = Object.values(results).reduce((s, v) => s + v.doc.report.pairs, 0);
    console.log(JSON.stringify({ examples: Object.keys(results).length, pairs, refused }));
  } else {
    const input = JSON.parse(fs.readFileSync(0, "utf8"));
    const output = await verify(input.samples);
    if (input.geometry)
      output.overlaps = input.geometry.map(([a, b]) =>
        G.intersects(G.primitive(a), G.primitive(b)),
      );
    process.stdout.write(JSON.stringify(output));
  }
}
if (require.main === module)
  check().catch((err) => {
    console.error(err);
    process.exitCode = 1;
  });
module.exports = { verify };
