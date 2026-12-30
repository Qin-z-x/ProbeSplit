/* Execute only the repository's own Worker, never a script from a supplied HTML file. */
"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { webcrypto } = require("node:crypto");
const read = (name) =>
  fs
    .readFileSync(path.join(__dirname, "../probesplit/static", name), "utf8")
    .replaceAll("\r\n", "\n");
const logic = [
  "engine.js",
  "fab-zip.js",
  "fab-parse.js",
  "fab-geometry.js",
  "zipopen-geometry.js",
  "contact-geometry.js",
  "contact-plan.js",
  "contact-review.js",
  "contact-notes.js",
]
  .map(read)
  .join("\n");
const job = read("contact-worker.js");
const compiled = new vm.Script(logic + "\n" + job);
const config = { diameter: 300, offset: 50, mode: "both", fault: null };
function fresh(crypto = webcrypto) {
  const posts = [];
  const self = { postMessage: (m) => posts.push(structuredClone(m)) };
  const context = vm.createContext(
    {
      self,
      crypto,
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
  compiled.runInContext(context, { timeout: 5000 });
  return async (data, error) => {
    await self.onmessage({ data: structuredClone(data) });
    const result = posts.pop();
    if (error) {
      assert.equal(result.type, "error");
      assert.match(result.message, error);
      assert.equal(posts.length, 0);
    } else {
      assert.equal(result.type, "result", result.message);
      if (data.type === "begin") {
        const catalog = posts.shift();
        assert.equal(catalog.type, "catalog");
        assert(catalog.nets.some((n) => !n.stop && n.name === result.net));
      }
      assert.equal(posts.length, 0);
    }
    return result;
  };
}
async function test(input) {
  const html = fs.readFileSync(input, "utf8").replaceAll("\r\n", "\n");
  function value(id) {
    const re = new RegExp('<script id="' + id + '"[^>]*>([\\s\\S]*?)</script>');
    const text = html.match(re);
    assert(text, "missing slot");
    return text[1];
  }
  // Never execute text extracted from the input, including on mismatches.
  assert(value("logic") === logic && value("job") === job, "stale build");
  assert(html.includes('<body class="project">'));
  assert(!/\bhref="(?:https?:)?\/\//i.test(html));
  const { capture, packet } = JSON.parse(value("zips"));
  const bytes = Uint8Array.from(Buffer.from(packet, "base64")).buffer;
  const begin = { type: "begin", bytes, capture, config, run: false };
  const run = fresh();
  const ok = await run(begin);
  assert(ok.plan && ok.pads.length > 1 && ok.candidates.some((c) => c.key === "OK"));
  const simulation = await run({
    type: "configure",
    config: { ...config, fault: "OK" },
    run: true,
  });
  assert(simulation.route.remaining.includes("OK"));
  assert.equal(simulation.notes.capture.packet_sha256, capture.packet);
  assert.equal(simulation.notes.reference_sha256, capture.packet);
  assert.equal(simulation.notes.sample, null);
  const continued = await fresh()({ ...begin, notes: JSON.stringify(simulation.notes) });
  assert.deepEqual(continued.notes, simulation.notes);
  const mismatched = structuredClone(continued.notes);
  mismatched.capture.project_sha256 = "0".repeat(64);
  await fresh()({ ...begin, notes: JSON.stringify(mismatched) }, /工程或样板/);
  // A plain user ZIP must still fail if any layer's clock differs.
  const mixed = new Set(Object.values(capture.times)).size > 1;
  await fresh()({ ...begin, capture: undefined }, mixed ? /版本、时间或配置/ : null);
  await fresh(null)(begin, /不支持本机文件校验/);
  const damaged = bytes.slice(0);
  new Uint8Array(damaged)[0] ^= 1;
  await fresh()({ ...begin, bytes: damaged }, /摘要/);
  async function reject(changes, re) {
    await fresh()({ ...begin, capture: { ...capture, ...changes } }, re);
  }
  const times = { ...capture.times, top: "2000-01-02 00:00:00" };
  await reject({ times }, /时间/);
  await reject({ editor: "4.1.1" }, /版本/);
  await reject({ grid_um: [10, 30] }, /不完整/);
  await reject({ isolated: -1 }, /不完整/);
  await reject({ project: "unknown" }, /不完整/);
  await reject({ physical_test: true }, /不完整/);
  await reject({ masks: capture.masks + 1 }, /开窗/);
  await reject({ counts: { ...capture.counts, both_separate: 0 } }, /复算/);
  process.stdout.write(
    JSON.stringify({
      pairs: capture.counts.pairs,
      windows: capture.masks,
      mixed,
      isolated: capture.isolated,
    }) + "\n",
  );
}
async function main() {
  const pages = process.argv.slice(2);
  assert(pages.length, "Pass a freshly generated project page.");
  for (const input of pages) await test(input);
}
main().catch((e) => {
  console.error(
    e.name,
    String(e.message).slice(0, 150),
    String(e.stack)
      .split("\n")
      .find((x) => x.includes("check_bench.cjs")),
  );
  process.exitCode = 1;
});
