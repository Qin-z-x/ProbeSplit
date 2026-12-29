/* Execute the exact packaged worker with no document, network, timers or storage. */
"use strict";
const fs = require("node:fs");
const vm = require("node:vm");
const assert = require("node:assert/strict");
const path = require("node:path");
const html = fs.readFileSync(path.join(__dirname, "../docs/open.html"), "utf8");
function script(id) {
  const hit = html.match(new RegExp('<script id="' + id + '"[^>]*>([\\s\\S]*?)</script>'));
  assert.ok(hit?.[1].length);
  return hit[1];
}
const source = new vm.Script(script("logic") + "\n" + script("job"), {
  filename: "open.html/worker",
});
const files = JSON.parse(script("zips"));
const zip = (key) => new Uint8Array(Buffer.from(files[key], "base64"));
let requests = 0;
function fresh(withDigest = true) {
  const queue = [],
    self = { postMessage: (v) => queue.push(structuredClone(v)) };
  const globals = {
    self,
    TextEncoder,
    TextDecoder,
    Uint8Array,
    ReadableStream,
    DecompressionStream,
  };
  if (withDigest) globals.crypto = require("node:crypto").webcrypto;
  source.runInContext(
    vm.createContext(globals, { codeGeneration: { strings: false, wasm: false } }),
    { timeout: 5000 },
  );
  return async (type, values = {}, expect = "state") => {
    requests++;
    const payload = structuredClone({ type, ...values });
    await self.onmessage({ data: payload });
    const last = queue.pop();
    assert.equal(last.type, expect, last.error);
    if (type === "begin" && expect !== "error") {
      const meta = queue.shift();
      assert.equal(meta.type, "catalog");
      if (meta.partner) assert.deepEqual(Object.keys(meta.partner).sort(), ["fly", "version"]);
    }
    assert.equal(queue.length, 0);
    return last;
  };
}
async function run() {
  const begin = { baseline: zip("K01"), second: zip("K02"), net: "LINK" };
  const ask = fresh();
  const first = await ask("begin", begin);
  assert.ok(first.saveable);
  assert.equal(first.result.suggested, 1);
  assert.equal(first.state.fault, "@comparison");
  assert.equal(first.audit, undefined);
  assert.equal(first.model.matrix.hypotheses.length, 7);
  const once = await ask("read", { index: 1, action: "measure" });
  assert.equal(once.result.suggested, 4);
  assert.equal(once.state.rows[0].value, "open");
  const end = await ask("run");
  assert.deepEqual(end.result.remaining, ["T02"]);
  assert.deepEqual(
    end.state.rows.map((r) => r.value),
    ["open", "closed", "open"],
  );
  const original = (await ask("save", {}, "file")).doc;
  assert.ok(!/K01|K02|\.zip"|\.GTL/.test(JSON.stringify(original)));
  assert.equal(original.origin, "comparison");
  const audit = (await ask("reveal", {}, "audit")).audit;
  const loss = audit.missing.find((q) => q.key === "T02");
  assert.equal(loss.at, "present");
  assert.ok(Math.abs(loss.lost[0].length - 0.508) < 1e-8);
  for (const index of [0, 2, 3, 4, 5]) {
    const swap = await ask("swap", { index });
    assert.deepEqual(swap.result.remaining, ["T02"]);
    assert.equal(swap.state.rows.length, [0, 3].includes(index) ? 2 : 3);
  }
  await ask("swap", { index: 1 }, "error");
  const again = await ask("restore", { text: JSON.stringify(original) });
  assert.deepEqual(again.state, end.state);
  assert.equal((await ask("undo")).result.remaining.length, 2);
  const clean = await ask("restart");
  assert.deepEqual(clean.state.rows, []);
  const hand = await ask("source", { fault: null });
  assert.equal(hand.result.suggested, first.result.suggested);
  await ask("run", {}, "error");
  await ask("read", { index: 1, action: "closed" });
  assert.deepEqual((await ask("read", { index: 1, action: "open" })).result.conflict, [1, 2]);
  const saved = (await ask("save", {}, "file")).doc;
  assert.equal(saved.origin, "entered");
  const settings = { mode: "same", blocked: [], recheck: true };
  const tolerant = await ask("settings", settings);
  assert.equal(tolerant.state.rows.length, 2);
  assert.equal(tolerant.result.poses.size, 2);
  assert.notEqual(tolerant.result.state, "conflict");
  await ask("settings", { ...settings, blocked: ["A2_1", "C2_1"] });
  await ask("read", { index: 0, action: "open" }, "error");
  const n = await ask("net", { net: "LOOP" });
  assert.equal(n.result.witness.needed, 1);
  assert.equal(n.state.rows.length, 0);
  await ask("restore", { text: JSON.stringify(original) }, "error");
  const loop = fresh();
  await loop("begin", { ...begin, second: zip("K05"), net: "LOOP" });
  const response = await loop("run");
  assert.equal(response.state.rows[0].value, "closed");
  assert.equal(response.result.remaining.length, 7);
  assert.equal(response.result.witness.known, 1);
  const sample = await loop("reveal", {}, "audit");
  const gap = sample.audit.missing.find((x) => x.lost.length);
  assert.equal(gap.key, "T03");
  assert.ok(Math.abs(gap.lost[0].length - 9.2072) < 1e-6);
  const changed = fresh();
  await changed("begin", { ...begin, second: zip("K07") });
  await changed("restore", { text: JSON.stringify(original) }, "error");
  for (const tag of ["K03", "K03X", "K04", "K06", "K08"]) {
    const error = await fresh()("begin", { ...begin, second: zip(tag) }, "error");
    assert.ok(error.error.includes("跨网"));
  }
  await fresh()("begin", { baseline: zip("K02") }, "error");
  await fresh()("begin", { baseline: new Uint8Array(5) }, "error");
  const noHash = fresh(false);
  assert.equal((await noHash("begin", { baseline: zip("K01") })).saveable, false);
  await noHash("save", {}, "error");
  await noHash("restore", { text: JSON.stringify(original) }, "error");
  const pulse = fresh();
  const bat = await pulse("begin", { baseline: zip("Pulse"), net: "BAT", fault: "V01" });
  assert.equal(bat.state.fault, "V01");
  assert.deepEqual((await pulse("run")).result.remaining, ["T03", "V01"]);
  await pulse("net", { net: "NET_1" }, "error");
  await pulse("net", { net: "GND" });
  const gnd = await pulse("study", {}, "cost");
  assert.deepEqual(gnd.cost.totals, [509, 272, 164]);
  assert.deepEqual(gnd.cost.changes, [26, 7, 6]);
  await pulse("source", { fault: "T13" });
  assert.equal((await pulse("run")).state.rows.length, 5);
  console.log(JSON.stringify({ requests }));
}
run().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
