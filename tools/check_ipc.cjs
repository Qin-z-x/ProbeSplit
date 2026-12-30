"use strict";
const fs = require("node:fs");
const assert = require("node:assert/strict");
const check = require("../probesplit/static/ipc-check.js");
const { prove, test } = require("./check_ipc_review.cjs");
const { edges } = require("./check_ipc_edges.cjs");

function decode(table) {
  return Object.fromEntries(Object.entries(table).map(([k, s]) => [k, Buffer.from(s, "base64")]));
}
async function trial(ipc, zips, left, right) {
  const reference = left === "SplitLab" && right !== "148-K01" ? zips["148-K01"] : null;
  const data = await check.run(ipc[left], zips[right], { isolate: left === "Pulse", reference });
  const doc = check.documentFor(data);
  prove(data.design, data.board.classes, doc.review);
  const labels = (ids) => ids.map((i) => doc.pads[i].name).sort();
  const group = (x, field) => doc.pads.map((p) => p[field] === x).filter(Boolean).length;
  for (const i of doc.isolated_nc) assert.equal(group(doc.pads[i].design_group, "design_group"), 1);
  if (left === "SplitLab") {
    if (right === "SplitLabSwap") {
      const d = doc.diffs.designCopper;
      assert.deepEqual([d.opens, d.shorts, d.actualClosed, d.declaredClosed], [5, 5, 10, 10]);
      assert.deepEqual(labels(doc.review.always), ["A2_1", "B1_1"]);
      assert.equal(doc.status, "check-design");
      assert.equal(doc.review.minimum, 2);
      const [a, b] = doc.review.one;
      assert.notEqual(data.design[a], data.design[b]);
      assert.notEqual(data.board.classes[a], data.board.classes[b]);
    }
    if (right === "SplitLabNames") {
      assert.equal(doc.changed_labels.length, 9);
      assert.equal(doc.status, "agree");
    }
    if (right === "SplitLabFork") {
      assert.equal(doc.diffs.designCopper.opens, 4);
      assert.equal(doc.diffs.designCopper.shorts, 0);
      assert.deepEqual(doc.review.always, []);
      assert.deepEqual([labels(doc.review.one), labels(doc.review.other)].sort(), [
        ["A2_1", "B2_1"],
        ["C2_1", "D2_1"],
      ]);
    }
    if (right === "148-K04") assert.equal(doc.status, "check-copper");
    if (right === "148-K05") assert.equal(doc.status, "agree");
    if (right === "K03X") {
      assert.equal(doc.diffs.flyCopper.shorts, 0);
      assert.equal(doc.diffs.designCopper.shorts, 12);
    }
  }
  if (left === right) assert.equal(doc.status, "agree");
  return doc;
}
async function run(payload, page = false) {
  const { ipc: designs, zips: jobs, examples } = payload;
  const ipc = decode(designs),
    zips = decode(jobs);
  const rows = [];
  const demo = Object.entries(examples).map(([tag, [i, z]]) => ({ tag, i, z }));
  if (page) {
    for (const { tag, i, z } of demo) rows.push({ tag, doc: await trial(ipc, zips, i, z) });
  } else {
    for (const i of Object.keys(ipc))
      for (const z of Object.keys(zips)) {
        if (i.startsWith("SplitLab") ? ["Pulse", "Practice"].includes(z) : i !== z) continue;
        rows.push({ i, z, doc: await trial(ipc, zips, i, z) });
      }
  }
  const result = {
    jobs: Object.keys(jobs).length,
    inputs: Object.keys(ipc).length,
    comparisons: rows.length,
    pairs: rows.reduce((a, x) => a + x.doc.diffs.designCopper.pairs, 0),
    via_pairs: rows.reduce((a, x) => a + x.doc.viaCheck.pairs, 0),
    refused: await edges(ipc, zips),
  };
  if (page) return result;
  return { result, review: test(), rows };
}
async function main() {
  const page = process.argv.includes("--page");
  let raw;
  if (page) {
    const html = fs.readFileSync("docs/ipc.html", "utf8");
    const m = /<script type="application\/json" id="samples">([^<]+)<\/script>/.exec(html);
    assert.ok(m);
    raw = m[1];
  } else {
    let chunks = [];
    for await (const chunk of process.stdin) chunks.push(chunk);
    raw = Buffer.concat(chunks).toString("utf8");
  }
  const result = await run(JSON.parse(raw), page);
  console.log(JSON.stringify(result));
}
if (require.main === module)
  main().catch((e) => {
    console.error(e);
    process.exitCode = 1;
  });
module.exports = { run, trial, decode };
