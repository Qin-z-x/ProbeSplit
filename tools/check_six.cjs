/* Rebuild all 256 selections against plotted copper, independently of the video. */
"use strict";
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const assert = require("node:assert/strict");
const lab = require("./blind/bench.js");
const geometry = require("./blind/inspect.js");
const docs = path.join(__dirname, "..", "docs");
const read = (name) => fs.readFileSync(path.join(docs, name), "utf8").replaceAll("\r\n", "\n");

async function check() {
  const data = read("blind.html").match(/<script>const BlindSamples=(\[\[.*?\]\]);<\/script>/);
  assert.ok(data);
  const bench = await lab.load(JSON.parse(data[1]));
  const html = read("six.html");
  assert.match(html, /connect-src 'none'/);
  for (const [, body] of html.matchAll(/<(?:script|style)>([\s\S]*?)<\/(?:script|style)>/g)) {
    const mark = crypto.createHash("sha256").update(body).digest("base64");
    assert.ok(html.includes("'sha256-" + mark + "'"));
  }
  assert.doesNotMatch(html, /\.innerHTML|<script\s+src|<iframe|localStorage|sendBeacon|fetch\(/);
  const keys = Array.from(
    html.matchAll(
      /data-pair="([A-G]{2})" aria-pressed="true">\s*<strong>(.*?)<\/strong><span data-value="([01])">(.)<\/span>/g,
    ),
  );
  const pairs = keys.map((x) => x[1]);
  assert.deepEqual(pairs, ["AB", "AC", "AD", "BC", "BD", "CD", "AF", "FG"]);
  const truth = bench.byId.get("B39");
  for (const [, p, name, bit, label] of keys) {
    assert.equal(p.split("").join("–"), name);
    assert.equal(truth.read[p], Number(bit));
    assert.equal(label, bit === "1" ? "通" : "断");
  }
  const rows = Array.from(
    html.matchAll(
      /<tr data-code="([A-Z]+)" data-keep="(\w+)" data-name="(.*?)" data-bits="([01]{8})">([\s\S]*?)<\/tr>/g,
    ),
  );
  const plate = bench.rows.get("EFG");
  const names = { OK: "完好", L: "左段", M: "中段", R: "右段", V: "过孔", S: "支线" };
  assert.deepEqual(rows.map((row) => row[1]).sort(), Object.keys(plate).sort());
  for (const [, key, keep, name, bits, content] of rows) {
    const sample = plate[key];
    assert.equal(name, names[key]);
    assert.equal(keep, String(sample === truth));
    assert.ok(content.includes(">" + sample.id + " " + name + "</th>"));
    assert.equal(bits, pairs.map((p) => sample.read[p]).join(""));
    assert.equal(bits[0], bits[5]);
    assert.equal(new Set(bits.slice(1, 5)).size, 1);
    assert.deepEqual(
      Array.from(content.matchAll(/<td>(.)<\/td>/g), (m) => m[1]),
      [0, 1, 6, 7].map((j) => (bits[j] === "1" ? "通" : "断")),
    );
  }
  const minima = [];
  let unique = 0;
  for (let mask = 0; mask < 256; mask++) {
    const selected = pairs.filter((_, i) => mask & (1 << i));
    const result = rows
      .filter((row) =>
        pairs.every((p, i) => !(mask & (1 << i)) || Number(row[4][i]) === truth.read[p]),
      )
      .map((row) => row[1]);
    const link = "#B39" + (mask ? ".both." + selected.join("-") : "");
    const replay = lab.decode(bench, link);
    assert.deepEqual(replay.left, result);
    assert.deepEqual(replay.history, selected);
    assert.equal(lab.code(replay), link);
    if (result.length === 1) {
      unique++;
      if (
        selected.every(
          (p) =>
            lab.state(
              bench,
              "B39",
              "both",
              selected.filter((q) => q !== p),
            ).left.length > 1,
        )
      )
        minima.push(selected.join("-"));
    }
  }
  assert.deepEqual(minima, ["AC-FG", "AD-FG", "BC-FG", "BD-FG"]);
  assert.equal(unique, 120);
  const top = lab.state(bench, "B39", "top", lab.available("EFG", "top"));
  assert.equal(top.log.length, 10);
  assert.deepEqual(top.left, ["R", "S"]);
  const gap = geometry.difference(plate.OK.board, truth.board);
  assert.equal(gap.kind, "gap");
  assert.equal(gap.width.toFixed(3), "0.508");
  assert.match(html, /0\.508 mm/);
  const cues = Array.from(read("six.zh.vtt").matchAll(/00:00:([\d.]+) --> 00:00:([\d.]+)\n(.+)/g));
  assert.equal(cues.length, 25);
  let end = 0;
  for (const [, a, b] of cues) {
    assert.ok(end <= Number(a) && Number(a) < Number(b) && Number(b) <= 43.2);
    end = Number(b);
  }
  const narrated = cues.filter((row) => row[3].startsWith("["));
  const words = [0, 5, 6, 7].map(
    (i) =>
      "[" + keys[i][2] + "] " + (i === 5 ? "也" : "") + keys[i][4] + (i === 6 ? "了" : "") + "。",
  );
  assert.deepEqual(
    narrated.map((row) => row[3]),
    words,
  );
  assert.ok(cues.some((c) => c[3].includes("0.508 mm")));
  for (const asset of ["six-poster.jpg", "six.mp4", "six.zh.vtt"]) {
    assert.ok(html.includes('"' + asset + '"') && fs.statSync(path.join(docs, asset)).size > 0);
  }
  console.log({ states: 256, unique, minima, topPairs: top.log.length, cues: cues.length });
}
check().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
