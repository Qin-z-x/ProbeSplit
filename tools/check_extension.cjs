/* Run from the Python verifier. All design inputs are public files. The
   editor below is a test double, not a substitute for the native manual test. */
"use strict";
const fs = require("node:fs"),
  path = require("node:path");
const assert = require("node:assert/strict");
const editor = require("../extension/host.js");
const core = require("../extension/core.js");
const files = JSON.parse(fs.readFileSync(0, "utf8"));
const zip = (k) => Uint8Array.from(Buffer.from(files[k], "base64"));
const ipc = (k) =>
  new Uint8Array(fs.readFileSync(path.resolve(__dirname, "../examples/ipc/" + k + ".356a")));
const options = (net, mode = "both") => ({ net, mode, diameter: 200, offset: 50 });
const pair = (state) => state.targets.map((x) => x.name);
const tips = (state) => state.contacts.map((x) => x.terminal);

async function validateEditor(points) {
  const doc = { documentType: 3, tabId: "active", uuid: "board", parentProjectUuid: "sample" };
  const bytes = zip("K01");
  let count = 0,
    zoomed = null,
    allow = true,
    swap = false,
    ready = true;
  const components = points.map((p, i) => ({
    getState_PrimitiveId: () => i,
    getState_Designator: () => p.name.split("_")[0],
  }));
  const api = {
    dmt_SelectControl: { getCurrentDocumentInfo: async () => ({ ...doc }) },
    dmt_Pcb: { getCurrentPcbInfo: async () => ({ ...doc, name: "demo" }) },
    dmt_EditorControl: {
      waitForDocumentReady: async (tab) => tab === "active" && ready,
      zoomToRegion: async (...args) => {
        zoomed = args;
        return allow;
      },
    },
    pcb_ManufactureData: {
      getGerberFile: async (name, dialog, unit) => {
        assert.deepEqual([name, dialog, unit], ["ProbeSplit", false, "mm"]);
        count++;
        if (swap) doc.tabId = "another";
        return new Blob([bytes]);
      },
    },
    pcb_PrimitiveComponent: {
      getAll: async () => components,
      getAllPinsByPrimitiveId: async (i) => [
        {
          getState_PadNumber: () => points[i].name.split("_")[1],
          getState_Net: () => points[i].net,
          getState_Layer: () => points[i].face,
          getState_X: () => points[i].xy[0] / 0.0254,
          getState_Y: () => points[i].xy[1] / 0.0254,
        },
      ],
    },
  };
  const h = editor.create(api);
  const capture = await h.snapshot();
  assert.deepEqual(capture.bytes, bytes);
  const id = capture.id;
  const pins = await h.inspectPins(id);
  await h.locate(id, points, pins);
  assert.equal(zoomed[4], "active");
  for (const p of pins)
    assert(zoomed[0] < p.x && zoomed[1] > p.x && zoomed[2] < p.y && zoomed[3] > p.y);
  allow = false;
  await assert.rejects(h.locate(id, points, pins), /缩放/);
  allow = true;
  zoomed = null;
  for (const delta of [
    { net: "alien" },
    { name: "alias" },
    { layer: 2 },
    { x: pins[0].x + 0.08 },
    { y: NaN },
  ]) {
    await assert.rejects(h.locate(id, points, [{ ...pins[0], ...delta }, pins[1]]), /唯一匹配/);
  }
  await assert.rejects(h.locate(id, points, pins.concat(pins[1])), /唯一匹配/);
  await assert.rejects(h.locate(id, [points[0], points[0]], pins), /重合/);
  for (const field of ["tabId", "parentProjectUuid", "uuid", "documentType"]) {
    const old = doc[field];
    doc[field] = "different";
    await assert.rejects(h.snapshot(id));
    await assert.rejects(h.locate(id, points, pins));
    doc[field] = old;
  }
  ready = false;
  await assert.rejects(h.snapshot(id), /载入/);
  assert.equal(count, 1);
  ready = true;
  swap = true;
  await assert.rejects(h.snapshot(id), /切换/);
  assert.equal(count, 2);
  assert.equal(zoomed, null);
}
async function run() {
  const s = core.create();
  const info = await s.load(zip("K01"), "probe");
  assert.deepEqual(
    info.catalog.map((n) => [n.name, n.count]),
    [
      ["LINK", 4],
      ["LOOP", 2],
      ["STAR", 3],
    ],
  );
  for (const [mode, n] of [
    ["both", 6],
    ["same", 2],
    ["top", 1],
    ["bottom", 1],
  ]) {
    const c = s.configure(options("LINK", mode));
    assert.equal(c.state.allowed, n);
  }
  assert.equal(s.configure({ ...options("LINK"), diameter: 3000 }).state.allowed, 0);
  assert.throws(() => s.configure({ ...options("LINK"), diameter: 0 }));
  assert.throws(() => s.configure(options("STAR", "unknown")));
  let r = s.configure(options("STAR")).state;
  assert.deepEqual(pair(r), ["A1_1", "B1_1"]);
  await validateEditor(s.terminals());
  assert.throws(() => s.enter("undo", 0));
  r = s.enter("open", 0);
  assert.deepEqual(pair(r), ["A1_1", "C1_1"]);
  assert.throws(() => s.enter("closed", 0));
  assert.throws(() => s.enter("other", 1));
  assert.deepEqual(tips(r), ["A1_1", "B1_1"]);
  assert(await s.revalidate(zip("repacked")));
  r = s.enter("closed", 1);
  assert.equal(r.route.state, "unique");
  assert.deepEqual(r.remaining, ["T02"]);
  assert.deepEqual(tips(r), ["B1_1"]);
  assert.throws(() => s.terminals());
  assert.throws(() => s.enter("open", 2));
  assert.deepEqual(pair(s.enter("undo", 2)), ["A1_1", "C1_1"]);
  r = s.enter("open", 1);
  assert.deepEqual(r.remaining, ["T01"]);
  assert.deepEqual(tips(r), ["A1_1"]);
  s.enter("undo", 2);
  assert.deepEqual(pair(s.enter("skip", 1)), ["B1_1", "C1_1"]);
  r = s.configure(options("LOOP")).state;
  assert.equal(r.route.state, "indistinguishable");
  // Six individual CAM intervals plus intact. The tutorial instead uses two paths.
  assert.deepEqual(r.remaining, ["OK", "T01", "T02", "T03", "T04", "T05", "T06"]);
  assert.equal(pair(r).length, 0);
  // Only the opening on A2 changes, so the old *copper* comparison would miss this.
  await assert.rejects(s.revalidate(zip("K01M")), /锁定/);
  assert.throws(() => s.terminals());
  assert.throws(() => s.configure(options("LINK")));
  assert.throws(() => s.enter("open", 0));
  await assert.rejects(s.revalidate(zip("K01")));
  const narrow = await s.load(zip("K01M"), "probe");
  assert.equal(narrow.state.allowed, 3);
  assert(!pair(narrow.state).includes("A2_1"));
  r = (await s.load(zip("Pulse"), "probe")).state;
  assert.deepEqual(pair(r), ["C2_1", "J2_1"]);
  r = s.enter("open", 0);
  assert.deepEqual(pair(r), ["JP1_1", "U1_3"]);
  r = s.enter("open", 1);
  assert.equal(r.route.state, "indistinguishable");
  assert.deepEqual(r.remaining, ["T03", "V01"]);
  await assert.rejects(s.load(new Uint8Array(22), "probe"));
  assert.throws(() => s.enter("undo", 2));
  assert.throws(() => s.terminals());
  const c = core.create();
  assert.equal((await c.load(zip("K01"), "compare")).pins, 9);
  assert(await c.revalidate(zip("repacked")));
  assert.throws(() => c.enter("open", 0));
  const results = {};
  for (const [name, [status, changed, opens, shorts]] of Object.entries({
    SplitLab: ["agree", 0, 0, 0],
    SplitLabNames: ["agree", 9, 0, 0],
    SplitLabSwap: ["check-design", 2, 5, 5],
    SplitLabFork: ["check-design", 4, 0, 4],
  })) {
    const d = c.compare(ipc(name));
    const v = d.designCopper;
    assert.deepEqual(
      [d.status, d.changed, v.pairs, v.opens, v.shorts],
      [status, changed, 36, opens, shorts],
    );
    assert.equal(d.flyCopper.opens + d.flyCopper.shorts, 0);
    assert.equal(d.contradictions.length, opens + shorts);
    d.contradictions.forEach((row, i) =>
      assert.deepEqual(
        c.terminals(i).map((t) => t.label),
        row.pair,
      ),
    );
    assert.throws(() => c.terminals(d.contradictions.length));
    results[name] = [v.pairs, v.opens, v.shorts];
  }
  assert.throws(() => c.compare(ipc("Pulse")));
  assert.throws(() => c.terminals());
  await assert.rejects(c.revalidate(zip("Pulse")), /锁定/);
  assert.throws(() => c.compare(ipc("SplitLab")));
  return {
    manual_readings: "simulated",
    editor: "test double",
    design_copper: results,
    mask_limit: [info.state.allowed, narrow.state.allowed],
    stale_rejected: true,
  };
}
run()
  .then((v) => console.log(JSON.stringify(v)))
  .catch((e) => {
    console.error(e.stack);
    process.exitCode = 1;
  });
