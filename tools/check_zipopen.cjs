/* Rebuild single-open scenarios from the submitted copper, drill and flying
   probe members. No EDA snapshot or precomputed answer is sent to this code. */
"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const A = require("../probesplit/static/zipopen-geometry.js");
const S = require("../probesplit/static/zipopen-session.js");
const C = require("../probesplit/static/fab-compare.js");
const G = require("../probesplit/static/fab-geometry.js");

function walk(session, model, mode) {
  const initial = { ...S.start(), mode };
  const summary = [];
  function next(s, steps) {
    const r = session.analyze(s);
    assert.equal(r.conflict.length, 0);
    if (!r.next) {
      assert.ok(r.remaining.length && r.reachable.length === 1);
      summary.push({ steps, remaining: r.remaining, status: r.state });
      return;
    }
    assert.ok(r.poses.has(r.suggested) && !steps.some((row) => row[0] === r.suggested));
    assert.ok(steps.length < model.matrix.hypotheses.length);
    for (const v of ["closed", "open"]) {
      const branch = session.record(s, r.suggested, v);
      const here = session.analyze(branch);
      assert.deepEqual(here.remaining, r.next[v]);
      assert.ok(here.remaining.length && here.remaining.length < r.remaining.length);
      next(branch, steps.concat([[r.suggested, Number(v === "closed")]]));
    }
  }
  next(initial, []);
  const groups = summary.map((leaf) => leaf.remaining).flat();
  assert.deepEqual(groups.sort(), [...model.matrix.hypotheses].sort());
  return summary;
}
function play(session, initial, flipAt = -1) {
  let s = initial;
  for (let i = 0; i < 80; i++) {
    const r = session.analyze(s);
    if (!r.next) return { s, r };
    s = session.record(s, r.suggested, "measure", i === flipAt);
  }
  throw Error("Unexpectedly long test");
}
function simpleTrack(x, y, w = 0.35, face = 1) {
  return { group: "Track", shape: "L", a: x, b: y, w, h: w, face, id: 0 };
}
function geometryExamples() {
  const line = simpleTrack([0, 0], [12, 0]);
  const box = { shape: "R", w: 1, h: 1, a: [6, 0] };
  const make = (a, b, face) => simpleTrack([a, 0], [b, 0], 0.35, face);
  const low = [make(0, 4), make(5, 2), make(3, 5), make(5, 6), make(2, 0)];
  const merged = A.normalize(low);
  assert.equal(merged.length, 1);
  assert.equal(merged[0].sources.length, 5);
  assert.deepEqual(merged[0].b, [6, 0]);
  assert.equal(A.normalize([...low, make(6.00001, 9)]).length, 2);
  assert.equal(A.normalize([...low, make(0, 5, 2), simpleTrack([0, 0], [6, 0], 0.12)]).length, 3);
  const long = simpleTrack([-8999.99999, 8999.99999], [8999.99999, -8999.99999]);
  const aside = simpleTrack([-8999.99999, 8999.99998], [8999.99999, -9000]);
  assert.equal(A.normalize([long, aside]).length, 2);
  assert.throws(() => A.normalize([make(0, 0)]));
  assert.equal(A.windows(make(0, 0.12), []).reason, "short");
  assert.equal(A.windows(make(5.8, 6.2), [G.primitive(box)]).reason, "near");
  assert.equal(A.windows(line, [G.primitive(box)]).cuts.length, 2);
  const inside = A.windows(line, [G.primitive(simpleTrack([6, -2], [6, 2]))]).cuts;
  assert.equal(inside.length, 2);
  assert.ok(inside[0].at[0] < 6 && inside[1].at[0] > 6);
  // A drilling through a trace may remove copper on its centreline.
  const sample = {
    type: "track",
    face: 1,
    run: [
      [0, 0],
      [12, 0],
    ],
    at: [6, 0],
  };
  const hole = simpleTrack([6, 0], [6, 0], 0.8);
  const changed = { objects: [line], holes: [hole] };
  assert.equal(A.atPoint(changed, sample), "absent");
  assert.ok(Math.abs(A.lostAlong(changed, sample)[0].length - 0.8) < 1e-7);
  assert.equal(A.lostAlong({ objects: [{ ...line, face: 2 }], holes: [] }, sample)[0].length, 12);
  assert.equal(A.lostAlong({ ...changed, holes: [] }, sample).length, 0);
  assert.equal(A.atPoint({ ...changed, holes: [] }, sample), "present");
  assert.throws(() => A.lostAlong(changed, { type: "via" }));
}
function variations(board) {
  const net = "LINK",
    base = A.model(board, net);
  const layers = [1, 2].map((face) => board.objects.filter((o) => o.face === face));
  const viaList = board.bridges.filter((v) => v.via).map((v) => board.holes[v.hole]);
  function copy(change) {
    const a = layers.map((row) => row.slice());
    change(a);
    return G.solve({ ...board, layers: a, vias: viaList });
  }
  const mark = board.objects.find((o) => o.id === base.candidates[1].sources[0]);
  const sample = copy((arr) => {
    const l = arr[mark.face - 1],
      i = l.indexOf(mark);
    const mid = mark.a.map((n, k) => (n + mark.b[k]) / 2);
    l.splice(i, 1, { ...mark, a: mid }, { ...mark, b: mid });
  });
  const repeat = copy((arr) => arr[mark.face - 1].push({ ...mark, a: mark.b, b: mark.a }));
  const reverse = copy((arr) => arr.forEach((l) => l.reverse()));
  for (const b of [sample, repeat, reverse]) {
    const m = A.model(b, net);
    assert.deepEqual(m.matrix, base.matrix);
    assert.deepEqual(
      m.candidates.map((c) => c.at),
      base.candidates.map((c) => c.at),
    );
  }
  const extra = copy((arr) => arr[0].push(simpleTrack([28, 21], [28, 22])));
  assert.throws(() => A.catalog(extra), /已知端点/);
  assert.throws(() => A.model(board, "absent"));
  assert.throws(() => S.pairBoard(board, board));
  return { sample, repeat };
}
async function sessionExamples(board) {
  const m = A.model(board, "LINK"),
    session = S.create(board, m),
    id = await session.fingerprint();
  const modes = ["both", "same", "top", "bottom"];
  const results = modes.map((mode) => session.analyze({ ...S.start(), mode }));
  assert.deepEqual(
    results.map((s) => s.poses.size),
    [6, 2, 1, 1],
  );
  assert.deepEqual(
    results.map((s) => s.reachable.length),
    [6, 3, 2, 2],
  );
  const scenario = play(session, S.start("V01"));
  assert.deepEqual(scenario.r.remaining, ["T03", "V01"]);
  assert.equal(scenario.r.witness.checks.length, 2);
  assert.deepEqual(
    scenario.s.rows.map((v) => v.value),
    ["open", "open"],
  );
  const restricted = play(session, { ...S.start("V01"), mode: "same" });
  assert.equal(restricted.r.state, "blocked");
  assert.deepEqual(restricted.r.remaining, ["OK", "T03", "V01"]);
  assert.equal(session.analyze({ ...restricted.s, mode: "both" }).next.policy, "minimax");
  const first = results[0].suggested;
  const skip = session.record(S.start(), first, "skip");
  assert.notEqual(session.analyze(skip).suggested, first);
  const blocked = { ...S.start(), blocked: [m.matrix.terminals[0]] };
  assert.ok(!session.analyze(blocked).next.pair.includes(blocked.blocked[0]));
  assert.throws(() => session.record(blocked, first, "open"));
  assert.throws(() => session.record(S.start(), first, "measure"));
  assert.throws(() => session.record(S.start("V01"), first, "closed"));
  assert.throws(() => session.record(S.start("V01"), first, "skip", true));
  assert.throws(() => session.analyze({ ...S.start(), mode: "any" }));
  assert.throws(() => session.analyze({ ...S.start(), fault: S.FILE }));
  const repeated = session.record(session.record(S.start(), first, "open"), first, "closed");
  assert.deepEqual(session.analyze(repeated).conflict, [1, 2]);
  assert.notEqual(session.analyze({ ...repeated, recheck: true }).state, "conflict");
  const ok = session.output(scenario.s, id);
  assert.deepEqual(session.restore(JSON.stringify(ok), id), scenario.s);
  assert.throws(() => session.restore('{"schema":0,"schema":0}', id), /重复/);
  assert.throws(() => session.restore("x".repeat(524289), id));
  assert.throws(() => session.restore(JSON.stringify(ok), null));
  assert.throws(() => session.output(scenario.s, null));
  const bad = [
    (x) => (x.origin = "entered"),
    (x) => (x.model = "0".repeat(64)),
    (x) => (x.net = "STAR"),
    (x) => (x.session.rows[0].value = "closed"),
    (x) => (x.session.rows[1].source = "other"),
    (x) => (x.session.rows[1].faces = [2, 2]),
    (x) => (x.session.rows[0].flip = true),
    (x) => x.session.rows[0].pair.reverse(),
    (x) => (x.session.blocked = ["other"]),
    (x) => (x.session.blocked = [m.matrix.terminals[0], m.matrix.terminals[0]]),
    (x) => (x.session.rows = Array(201).fill(x.session.rows[0])),
    (x) => (x.session.fault = 0),
    (x) => (x.session.recheck = 1),
    (x) => (x.session.mode = 4),
  ];
  for (const alter of bad) {
    const x = structuredClone(ok);
    alter(x);
    assert.throws(() => session.restore(JSON.stringify(x), id));
  }
  let flips = 0;
  for (const fault of m.matrix.hypotheses) {
    const training = { ...S.start(fault), recheck: true };
    const ideal = play(session, training);
    for (let i = 0; i < ideal.s.rows.length; i++) {
      const trial = play(session, training, i);
      assert.ok(trial.r.remaining.includes(fault));
      assert.deepEqual(trial.r.remaining, ideal.r.remaining);
      assert.ok(trial.r.exceptions.some((v) => v.row === i + 1 && v.hypotheses.includes(fault)));
      const data = session.output(trial.s, id);
      assert.deepEqual(session.restore(JSON.stringify(data), id), trial.s);
      flips++;
    }
  }
  assert.deepEqual(S.sides({ kind: "DIP" }, { kind: "SMD", face: 2 }, "same"), [2, 2]);
  assert.equal(S.sides({ kind: "SMD", face: 1 }, { kind: "SMD", face: 2 }, "same"), null);
  return { flips, badLogs: bad.length };
}
async function replay(input, full = true) {
  const boards = new Map();
  const captures = {};
  for (const [tag, bytes] of Object.entries(input)) {
    const board = await C.solve(Buffer.from(bytes, "base64"));
    boards.set(tag, board);
    let nets;
    if (tag === "K03X") {
      // The deliberately edited netlist is internally self-consistent, and
      // not an independent authority for the intended design.
      assert.ok(A.catalog(board).length > 0);
      continue;
    }
    const bad = /K0[23468]$/.test(tag);
    if (bad) {
      assert.throws(() => A.catalog(board), /飞线|分组/);
      captures[tag] = { stop: true };
      continue;
    }
    nets = A.catalog(board);
    const doc = C.documentFor(C.compare(board));
    const entry = {
      pins: doc.pins,
      unavailable: nets.filter((g) => g.stop).map((g) => g.name),
      models: [],
    };
    for (const g of nets.filter((n) => !n.stop)) {
      const model = A.model(board, g.name);
      const service = S.create(board, model);
      const paths = Object.fromEntries(
        ["both", "same", "top", "bottom"].map((mode) => [mode, walk(service, model, mode)]),
      );
      const studies = Object.fromEntries(
        Object.keys(paths).map((mode) => {
          const { rows, ...summary } = S.study(board, model, mode);
          for (const r of rows) {
            const goal = paths[mode].find((q) => q.remaining.includes(r.key));
            assert.deepEqual(
              goal.steps.map(([i]) => i),
              r.adaptive,
            );
            let left = model.matrix.hypotheses;
            for (const i of r.skip) {
              const signatures = model.matrix.signature;
              const keep = left.filter((k) => signatures[k][i] === signatures[r.key][i]);
              assert.ok(keep.length < left.length);
              left = keep;
            }
            assert.deepEqual(left, goal.remaining);
          }
          return [mode, summary];
        }),
      );
      entry.models.push({ model, paths, studies });
    }
    captures[tag] = entry;
  }
  const pairTrials = {};
  for (const version of full ? ["140-", "148-"] : [""]) {
    const ref = boards.get(version + "K01");
    for (const end of ["K02", "K03", "K04", "K05", "K06", "K07", "K08"]) {
      const key = version + end,
        other = boards.get(key);
      if (!other) continue;
      if (!["K02", "K05", "K07"].includes(end)) {
        assert.throws(() => S.pairBoard(ref, other), /跨网/);
        pairTrials[key] = { stop: true };
        continue;
      }
      const source = S.pairBoard(ref, other);
      const tests = [];
      for (const net of ["LINK", "LOOP", "STAR"]) {
        const model = A.model(ref, net),
          session = S.create(ref, model, source);
        const data = play(session, S.start(S.FILE)),
          audit = session.audit();
        const id = await session.fingerprint();
        assert.deepEqual(session.restore(JSON.stringify(session.output(data.s, id)), id), data.s);
        assert.deepEqual(data.r.remaining, audit.matches);
        assert.deepEqual(
          session.analyze(S.start(S.FILE)).next,
          S.create(ref, model).analyze(S.start()).next,
        );
        const swap =
          end === "K02" && net === "LINK" ? S.secondChoices(ref, model, data.s.rows[0]) : null;
        if (swap) {
          assert.throws(() => S.secondChoices(ref, model, { ...data.s.rows[0], flip: true }));
          assert.throws(() => S.secondChoices(ref, model, { ...data.s.rows[0], value: "skip" }));
          assert.throws(() => S.secondChoices(ref, model, data.s.rows[1]));
        }
        tests.push({ net, rows: data.s.rows, remaining: data.r.remaining, audit, swap });
      }
      pairTrials[key] = { tests, opens: source.opens, sites: source.changes.examples };
    }
  }
  const original = boards.get((full ? "148-" : "") + "K01");
  if (boards.has("K03X")) assert.throws(() => S.pairBoard(original, boards.get("K03X")), /跨网/);
  geometryExamples();
  variations(original);
  const controls = await sessionExamples(original);
  const pulse = A.model(boards.get("Pulse"), "BAT");
  const pulseSession = S.create(boards.get("Pulse"), pulse);
  assert.deepEqual(play(pulseSession, S.start("V01")).r.remaining, ["T03", "V01"]);
  return { captures, pairTrials, controls };
}
async function main() {
  const page = process.argv[2] === "--page";
  const input = page
    ? JSON.parse(
        fs
          .readFileSync("docs/open.html", "utf8")
          .match(/<script id="zips" type="application\/json">([^<]+)<\/script>/)[1],
      )
    : JSON.parse(fs.readFileSync(0, "utf8"));
  const data = await replay(input, !page);
  if (page) {
    const stats = Object.values(data.captures).filter((q) => q.models);
    console.log(
      JSON.stringify({
        examples: Object.keys(input).length,
        allowed: stats.length,
        models: stats.reduce((s, q) => s + q.models.length, 0),
        ...data.controls,
      }),
    );
  } else process.stdout.write(JSON.stringify(data));
}
if (require.main === module)
  main().catch((e) => {
    console.error(e);
    process.exitCode = 1;
  });
module.exports = { replay };
