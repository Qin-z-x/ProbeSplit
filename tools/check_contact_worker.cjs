/* Test the exact strings shipped to Web Workers. Only run the repository's own build. */
"use strict";
const fs = require("node:fs"),
  vm = require("node:vm"),
  assert = require("node:assert/strict"),
  path = require("node:path");
const html = fs.readFileSync(path.join(__dirname, "../docs/contact.html"), "utf8");
function extract(name) {
  return html.match(new RegExp('<script id="' + name + '"[^>]*>([\\s\\S]*?)</script>'))[1];
}
const zips = JSON.parse(extract("zips"));
const zip = (k) => Uint8Array.from(Buffer.from(zips[k], "base64")).buffer;
const code = new vm.Script(extract("logic") + "\n" + extract("job"));
let requests = 0;
function worker() {
  const posted = [];
  const self = { postMessage: (d) => posted.push(structuredClone(d)) };
  const sandbox = vm.createContext(
    {
      self,
      crypto: require("node:crypto").webcrypto,
      TextDecoder,
      TextEncoder,
      DecompressionStream,
      ReadableStream,
      Blob,
      Uint8Array,
      DataView,
      ArrayBuffer,
    },
    { codeGeneration: { strings: false, wasm: false } },
  );
  code.runInContext(sandbox, { timeout: 5000 });
  return async (type, payload = {}, error = false) => {
    requests++;
    await self.onmessage({ data: structuredClone({ type, ...payload }) });
    const result = posted.pop();
    assert.equal(result.type, error ? "error" : "result", result.message);
    if (type === "begin" && !error) assert.equal(posted.shift().type, "catalog");
    assert.equal(posted.length, 0);
    return result;
  };
}
const config = (diameter = 300, fault = "T04", mode = "both", offset = 50) => ({
  diameter,
  fault,
  mode,
  offset,
});
async function main() {
  const send = worker();
  const bat = { bytes: zip("Pulse"), net: "BAT", config: config(), run: true };
  const first = await send("begin", bat);
  assert.equal(first.status.count, 4);
  assert.deepEqual(
    first.route.rows.map((r) => r.value),
    ["closed", "closed"],
  );
  assert.deepEqual(first.route.remaining, ["OK", "T04"]);
  assert.equal(first.plan.critical.open, "T04");
  assert.equal(first.plan.critical.closed, "OK");
  assert.deepEqual(first.extra, {
    diameter: 200,
    index: 0,
    pair: ["C2_1", "J2_1"],
    open: ["T04"],
    closed: ["OK"],
  });
  const next = { diameter: 200, index: 0 };
  await send("supplement", { diameter: 100, index: 0 }, true);
  await send("supplement", { diameter: 200, index: 3 }, true);
  const one = await send("supplement", next);
  assert.equal(one.config.diameter, 200);
  assert.deepEqual(one.route.rows.slice(0, 2), first.route.rows);
  assert.deepEqual(
    one.route.rows.map((r) => r.diameter),
    [300, 300, 200],
  );
  assert.equal(one.route.rows[2].value, "open");
  assert.deepEqual(one.route.remaining, ["T04"]);
  assert.equal(one.extra, null);
  const request = (s, value) => ({
    revision: s.revision,
    faces: s.review.next.faces,
    index: s.review.next.index,
    value,
  });
  const j2 = { terminal: "J2_1", face: null },
    top = { terminal: "J2_1", face: 1 };
  assert.equal(first.review, null);
  assert.deepEqual(one.review.contacts, [j2, top]);
  assert.deepEqual(one.review.groups, [
    { board: true, loss: [0] },
    { board: false, loss: [1] },
  ]);
  assert.equal(one.review.poses, 13);
  assert.equal(one.review.pairs, 6);
  assert.equal(one.review.depth, 1);
  assert.deepEqual(one.review.next.faces, [1, 2]);
  assert.deepEqual(one.review.next.pair, ["C2_1", "J2_1"]);
  assert.deepEqual(one.review.next.closed, { board: false, loss: [1] });
  await send("review", request(one, "open"), true);
  await send("review", { ...request(one, "simulate"), faces: [1, 1] }, true);
  const measured = await send("review", request(one, "simulate"));
  assert.deepEqual(measured.review.board, ["T04"]);
  assert.deepEqual(measured.review.contacts, [j2]);
  assert.equal(measured.review.controls[0].value, "open");
  assert.equal(measured.review.next, null);
  await send("review", request(one, "simulate"), true);
  await send("run", {}, true);
  await send("supplement", next, true);
  const rewind = await send("undo");
  assert.deepEqual(rewind.review, one.review);
  await send("review", request(one, "simulate"), true);
  await send("supplement", next, true);
  const normal = await send("configure", { config: config(300, "OK"), run: true });
  assert.deepEqual(normal.route.rows, first.route.rows);
  assert.deepEqual(normal.extra, first.extra);
  const clear = await send("supplement", next);
  assert.deepEqual(clear.route.remaining, ["OK"]);
  assert.equal(clear.route.rows[2].value, "closed");
  const low = await send("configure", { config: config(200), run: true });
  assert.equal(low.status.count, 6);
  assert.equal(low.route.rows.length, 3);
  assert.deepEqual(low.route.remaining, ["T04"]);
  const fix = await send("undo");
  assert.equal(fix.route.rows.length, 2);
  const reject = await send("step", { index: fix.route.index, value: "closed" }, true);
  assert.match(reject.message, /来源/);
  assert.equal(
    (await send("step", { index: fix.route.index, value: "simulate" })).route.state,
    "unique",
  );
  const high = await send("configure", { config: config(600), run: true });
  assert.equal(high.status.count, 1);
  assert.equal(high.route.rows.length, 0);
  assert.equal(high.route.state, "blocked");
  assert.equal((await send("configure", { config: config(400), run: true })).status.count, 2);
  const back = await send("configure", { config: config(200, "T04", "bottom"), run: true });
  assert.equal(back.plan.groups.length, 2);
  assert.equal(back.plan.all, 6);
  assert.equal(back.status.count, 2);
  assert.deepEqual(back.plan.edges[0].poses[0].faces, [2, 2]);
  for (const cfg of [
    config(0),
    config(3000.1),
    config(NaN),
    config(300, "bad"),
    config(100, "T03", "else"),
    config(300, null, "top", -1),
  ])
    await send("configure", { config: cfg }, true);
  const start = await send("configure", { config: config(300, null), run: false });
  assert.equal(start.route.index, 1);
  assert.equal(start.route.rows.length, 0);
  await send("run", {}, true);
  await send("step", { index: 0, value: "closed" }, true);
  await send("step", { index: 1, value: "simulate" }, true);
  assert.equal((await send("step", { index: 1, value: "closed" })).route.index, 2);
  const two = await send("step", { index: 2, value: "closed" });
  assert.deepEqual(two.route.remaining, ["OK", "T04"]);
  assert.deepEqual(two.extra, first.extra);
  const manual = await send("supplement", next);
  assert.deepEqual(manual.route.rows, two.route.rows);
  assert.equal(manual.route.index, 0);
  assert.equal(manual.route.outcome, null);
  assert.equal(manual.config.fault, null);
  assert.equal(manual.extra, null);
  const reading = await send("step", { index: 0, value: "closed" });
  assert.deepEqual(
    reading.route.rows.map((r) => r.diameter),
    [300, 300, 200],
  );
  assert.deepEqual(reading.route.remaining, ["OK"]);
  const saved = await send("undo");
  assert.deepEqual(saved.route.rows, two.route.rows);
  assert.equal(saved.route.index, 0);
  const redo = await send("step", { index: 0, value: "open" });
  assert.deepEqual(redo.route.remaining, ["T04"]);
  assert.deepEqual(redo.review, one.review);
  await send("review", request(redo, "simulate"), true);
  await send("review", { ...request(redo, "closed"), index: 1 }, true);
  const flip = await send("review", request(redo, "closed"));
  assert.deepEqual(flip.review.contacts, [top]);
  assert.deepEqual(flip.review.board, []);
  assert.deepEqual(flip.route.rows, redo.route.rows);
  assert.equal(flip.review.controls[0].diameter, 200);
  assert.equal(flip.review.next, null);
  const retry = await send("undo");
  const omit = await send("review", request(retry, "skip"));
  assert.equal(omit.review.skipped, 1);
  assert.equal(omit.review.pairs, 5);
  assert.equal(omit.review.poses, 11);
  assert.deepEqual(omit.review.contacts, [j2, top]);
  assert.deepEqual(omit.review.next.pair, ["J2_1", "JP1_1"]);
  assert.deepEqual(omit.review.next.faces, [2, 2]);
  const bottom = await send("review", request(omit, "open"));
  assert.deepEqual(bottom.review.contacts, [j2]);
  assert.deepEqual(bottom.review.board, ["T04"]);
  assert.equal(bottom.review.next, null);
  assert.deepEqual((await send("undo")).review, omit.review);
  assert.deepEqual((await send("undo")).review, redo.review);
  const reset = await send("start");
  assert.equal(reset.route.rows.length, 0);
  assert.equal(reset.config.diameter, 200);
  assert.equal(reset.route.index, 0);
  assert.equal(
    (await send("step", { index: reset.route.index, value: "skip" })).route.rows[0].value,
    "skip",
  );
  assert.equal((await send("undo")).route.rows.length, 0);
  const restricted = await send("configure", { config: config(200, "T04", "top"), run: true });
  assert.equal(restricted.review.next, null);
  assert.equal(restricted.review.depth, 0);
  assert.equal(restricted.review.poses, 6);
  assert.deepEqual(restricted.review.groups, [{ board: true, loss: [0, 1] }]);
  const same = await send("configure", { config: config(200, "T04", "same"), run: true });
  assert.deepEqual(same.review.next.faces, [2, 2]);
  assert.deepEqual(same.review.next.pair, ["J2_1", "JP1_1"]);
  const blank = await send("configure", { config: config(200, null, "both") });
  assert.equal(blank.review, null);
  await send("review", request(same, "closed"), true);
  const slots = await send("net", { net: "GND", config: config(200, "T02"), run: true });
  assert.equal(slots.status.count, 18);
  assert.equal(slots.plan.all, 22);
  assert.equal(
    (await send("configure", { config: config(100, "T02"), run: true })).status.count,
    22,
  );
  for (const [k, n, expected] of [
    ["K01", "LINK", 6],
    ["K01M", "LINK", 4],
    ["Practice", "R01A", 7],
  ]) {
    const ask = worker();
    const row = await ask("begin", { bytes: zip(k), net: n, config: config(200, null) });
    assert.equal(row.status.count, expected);
    if (k === "K01M") {
      assert.equal(row.pads[0].faces[0].mask.w, 0.3);
      assert.equal(row.plan.critical.open, "T02");
      assert.equal(
        (await ask("configure", { config: config(100, "T02"), run: true })).status.count,
        6,
      );
    }
    if (k === "K01") {
      const loop = await ask("net", { net: "LOOP", config: config(200, "T03"), run: true });
      assert.equal(loop.plan.critical, null);
      assert.equal(loop.route.state, "indistinguishable");
    }
  }
  // Restore only freshly computed rows, including a change of diameter, a
  // skipped pair, a simulation and a manual reading that rules out copper.
  for (const result of [
    first,
    one,
    measured,
    manual,
    redo,
    flip,
    omit,
    bottom,
    restricted,
    blank,
    slots,
  ]) {
    const again = worker();
    const restored = await again("begin", {
      bytes: zip("Pulse"),
      notes: JSON.stringify(result.notes),
    });
    assert.deepEqual(restored.notes, result.notes);
    assert.deepEqual(restored.route, result.route);
    assert.deepEqual(restored.review, result.review);
    assert.deepEqual(restored.config, result.config);
  }
  assert.deepEqual(flip.notes.remaining, []);
  assert.deepEqual(flip.notes.primary_remaining, ["T04"]);
  assert.equal(flip.notes.rechecks[0].points[1].face, 2);
  assert.equal(flip.notes.readings[2].points[1].face, 1);
  assert.equal(flip.notes.source, "manual");
  assert.equal(measured.notes.source, "simulation");
  assert.match(redo.notes.reference_sha256, /^[\da-f]{64}$/);
  const change = async (fn, original = flip.notes) => {
    const doc = structuredClone(original);
    fn(doc);
    return worker()("begin", { bytes: zip("Pulse"), notes: JSON.stringify(doc) }, true);
  };
  for (const fn of [
    (x) => (x.schema = "probesplit.contact.notes/1"),
    (x) => (x.reference_sha256 = "1".repeat(64)),
    (x) => (x.sample = "Pulse"),
    (x) => (x.mode = "top"),
    (x) => (x.source = "simulation"),
    (x) => (x.assumption = "T04"),
    (x) => (x.diameter_um = 100),
    (x) => (x.net = "unlisted"),
    (x) => (x.net = "GND"),
    (x) => (x.remaining = ["OK"]),
    (x) => (x.primary_remaining = []),
    (x) => (x.alternative_contacts = []),
    (x) => (x.readings[0].points[0].xy_mm[0] += 0.001),
    (x) => (x.readings[1].points[1].face = 2),
    (x) => (x.readings[0].points[0].terminal = "fake"),
    (x) => (x.readings[1].value = "open"),
    (x) => x.readings.reverse(),
    (x) => (x.readings[1].diameter_um = 301),
    (x) => (x.rechecks[0].points[1].face = 1),
    (x) => (x.rechecks[0].value = "open"),
    (x) => x.rechecks.push(x.rechecks[0]),
    (x) => (x.readings = Array(101).fill(x.readings[0])),
    (x) => (x.review.minimum_worst_case = 9),
    (x) => (x.review.classes = []),
    (x) => (x.extra = "<b>unauthorised</b>"),
    (x) => (x.capture = {}),
  ])
    await change(fn);
  await change((x) => (x.rechecks[0].value = "closed"), measured.notes);
  await change((x) => (x.readings[0].value = "skip"), measured.notes);
  await worker()("begin", { bytes: zip("K01"), notes: JSON.stringify(flip.notes) }, true);
  for (const notes of ["", "{", "null", "x".repeat(512 * 1024 + 1)]) {
    await worker()("begin", { bytes: zip("Pulse"), notes }, true);
  }
  const replay = worker();
  const after = await replay("begin", { bytes: zip("Pulse"), notes: JSON.stringify(redo.notes) });
  assert.deepEqual((await replay("review", request(after, "closed"))).notes, flip.notes);
  const fourth = await worker()("begin", {
    bytes: zip("Practice"),
    net: "R01A",
    config: config(200, "T02"),
    run: true,
  });
  assert.equal(fourth.route.rows.length, 3);
  assert(fourth.route.rows.every((row) => row.value === "open"));
  assert.deepEqual(fourth.review.next.pair, ["A1_1", "X1_1"]);
  assert.deepEqual(fourth.review.next.closed, { board: true, loss: [] });
  assert.deepEqual(fourth.review.next.open, { board: false, loss: [0] });
  const damaged = zip("K01");
  new Uint8Array(damaged)[1234] ^= 1;
  assert.equal((await worker()("begin", { ...bat, bytes: damaged }, true)).reset, true);
  console.log("worker requests", requests);
}
main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
