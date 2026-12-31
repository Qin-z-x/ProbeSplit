/* Check the shipped demo without logging in or downloading anything.
 * The clock and the guided readings are verified here, not physical continuity. */
"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { createHash } = require("node:crypto");
const root = path.join(__dirname, ".."),
  docs = path.join(root, "docs");
const load = (name) => fs.readFileSync(path.join(docs, name), "utf8").replace(/\r/g, "");
const film = load("video.html"),
  readme = fs.readFileSync(path.join(root, "README.md"), "utf8");
for (const text of [film, readme]) {
  assert(text.includes("#嘉立创EDA AI生态热身赛"));
  assert(text.includes("https://www.bilibili.com/video/BV1es2bzrEiA/"));
}
assert.equal(
  createHash("sha256")
    .update(fs.readFileSync(path.join(docs, "probe-demo.mp4")))
    .digest("hex"),
  "2b3863c86cbc6b8ba0c1d2345bce0fd25516504263d337b4d83420a2b4cdab73",
);
assert(film.includes('src="probe-demo.mp4"') && film.includes('src="probe-demo.zh.vtt"'));
for (const m of film.matchAll(/(?:src|poster|href)="([\w.-]+\.[\w]+)(?:"|#)/g)) {
  assert(fs.statSync(path.join(docs, m[1])).isFile(), m[1]);
}
assert(load("walkthrough.html").includes('id="third"'));
const stamp = ([h, m, s, ms]) =>
  ((Number(h) * 60 + Number(m)) * 60 + Number(s)) * 1000 + Number(ms);
const source = load("probe-demo.zh.vtt").trim().split(/\n\n+/);
assert.equal(source.shift(), "WEBVTT");
const cues = source.map((line) => {
  const m = /^(\d\d):(\d\d):(\d\d)\.(\d{3}) --> (\d\d):(\d\d):(\d\d)\.(\d{3})\n(.+)$/u.exec(line);
  assert(m, line);
  return { start: stamp(m.slice(1, 5)), end: stamp(m.slice(5, 9)), text: m[9] };
});
assert.equal(cues.length, 68);
for (const [i, c] of cues.entries()) {
  assert.equal(c.start, i ? cues[i - 1].end : 0);
  assert(c.end > c.start && c.end % 40 === 0);
}
assert.equal(cues.at(-1).end, 130320);
const transcript = film.match(/<details>([\s\S]*?)<\/details>/)[1];
const lines = Array.from(
  transcript.matchAll(/<p>\s*<b>[^<]+<\/b\s*>([\s\S]*?)<\/p>/gu),
  (m) => m[1],
);
const normalize = (s) => s.replace(/[\s\p{P}]/gu, "");
const chapters = Array.from(film.matchAll(/<button\s[^>]+class="chapter"[^>]*>/gu), (m) => {
  const tag = m[0],
    id = tag.match(/\bid="([\w-]+)"/)[1];
  return {
    id,
    start: Math.round(Number(tag.match(/data-start="([\d.]+)"/)[1]) * 1000),
    dest: tag.match(/data-dest="([^"]+)"/)[1],
  };
});
const expected = [
  ["intro", "index.html#bat"],
  ["star", "index.html#demo-star"],
  ["bat", "index.html#bat"],
  ["pairs", "index.html#demo-pairs"],
  ["ps1", "index.html#demo-ps1"],
  ["t2", "index.html#demo-t2"],
  ["loop", "index.html#demo-loop"],
  ["ipc", "ipc.html#swap"],
  ["run", "#verify"],
];
assert.deepEqual(
  chapters.map((c) => [c.id, c.dest]),
  expected,
);
assert.equal(lines.length, chapters.length);
for (const [i, c] of chapters.entries()) {
  assert(cues.some((t) => t.start === c.start));
  const group = cues.filter(
    (t) => t.start >= c.start && t.start < (chapters[i + 1]?.start ?? Infinity),
  );
  assert.equal(normalize(lines[i]), normalize(group.map((t) => t.text).join("")), c.id);
}
console.log("PASS  130.32 s / 3258 frames at 25 fps / 68 contiguous cues / 9 chapter transcripts");
console.log("PASS  Media digest, local links, topic, public video URL and 5 simulation routes");
