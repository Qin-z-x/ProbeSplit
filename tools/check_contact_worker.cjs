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
  const reset = await send("start");
  assert.equal(reset.route.rows.length, 0);
  assert.equal(reset.config.diameter, 200);
  assert.equal(reset.route.index, 0);
  assert.equal(
    (await send("step", { index: reset.route.index, value: "skip" })).route.rows[0].value,
    "skip",
  );
  assert.equal((await send("undo")).route.rows.length, 0);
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
  const damaged = zip("K01");
  new Uint8Array(damaged)[1234] ^= 1;
  assert.equal((await worker()("begin", { ...bat, bytes: damaged }, true)).reset, true);
  console.log("worker requests", requests);
}
main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
