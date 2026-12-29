/* Independently perturb public inputs. No fixture here represents a physical reading. */
"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs"),
  path = require("node:path");
const Z = require("../probesplit/static/fab-zip.js");
const A = require("../probesplit/static/fab-parse.js");
const R = require("../probesplit/static/contact-geometry.js");
const T = require("../probesplit/static/zipopen-geometry.js");
const J = require("../probesplit/static/contact-plan.js");
const read = (name) => fs.readFileSync(path.join(__dirname, "..", name), "utf8");
const html = read("docs/contact.html");
const examples = JSON.parse(html.match(/<script id="zips"[^>]*>([\s\S]*?)<\/script>/)[1]);
const data = (key) => Buffer.from(examples[key], "base64");
const flash = (shape, w, h = w, x = 0, y = 0, corner = 0) => ({
  shape,
  w,
  h,
  a: [x, y],
  b: [x, y],
  corner,
});
const hole = (a, w, b = a) => ({ a, b, w, h: w, shape: "H" });
function checkFit(land, mask, drills, exact) {
  const site = R.place(land, mask, drills),
    target = exact * 1e6;
  assert(site.low <= target + 1e-6 && site.high >= target - 1e-6, JSON.stringify(site));
  assert(site.high - site.low <= 402);
  if (!target) {
    assert.equal(site.point, null);
    return;
  }
  assert(site.point);
  for (const p of site.point) assert(Math.abs(p * 1e6 - Math.round(p * 1e6)) < 1e-6);
  assert(site.low > 0);
  for (const obstacle of drills) assert(R.distance(obstacle, ...site.point) >= site.low / 1e6);
  for (const m of [land, mask]) assert(R.inside(R.rounded(m), ...site.point) >= site.low / 1e6);
}
function analytic() {
  const circle = flash("C", 2),
    large = flash("R", 4, 4);
  checkFit(circle, large, [], 1);
  checkFit(circle, flash("C", 1), [], 0.5);
  checkFit(circle, flash("C", 2, 2, 1.4), [], 0.3);
  checkFit(circle, flash("C", 1, 1, 2), [], 0);
  checkFit(circle, circle, [hole([0, 0], 0.8)], 0.3);
  checkFit(circle, large, [hole([0.2, 0], 0.8)], 0.4);
  checkFit(circle, large, [hole([0, 0], 2.1)], 0);
  checkFit(circle, large, [hole([0, 0], 0.8), hole([0.7, 0], 0.18)], 0.3);
  checkFit(circle, large, [hole([0, 0], 0.8), hole([8, 10], 0.18)], 0.3);
  checkFit(flash("O", 2, 4), large, [hole([0, -1], 0.6, [0, 1])], 0.35);
  checkFit(large, flash("RoundRect", 2, 0.8, 0, 0, 0.3), [], 0.4);
  checkFit(flash("R", 2, 1), large, [hole([-2, 0], 0.2, [2, 0])], 0.2);
  checkFit(flash("R", 2, 1), large, [hole([0, -2], 0.2, [0, 2])], 0.45);
  assert.throws(
    () =>
      R.place(
        large,
        circle,
        Array.from({ length: 25 }, () => hole([0, 0], 0.1)),
      ),
    /过多/,
  );
  assert.throws(() => R.rounded(flash("RoundRect", 1, 2, 0, 0, 0.8)), /不支持/);
  assert.throws(() => R.rounded(flash("UserShape", 1)), /不支持/);
}
function spacing() {
  const mx = {
    terminals: ["A", "B"],
    tests: [["A", "B"]],
    hypotheses: ["OK", "T"],
    signature: { OK: "1", T: "0" },
  };
  const site = (name, x, face) => ({
    name,
    faces: [{ face, low: 400000, high: 400002, point: [x, 0], pad: flash("R", 1, 1, x) }],
  });
  // Synthetic contact table exercises the pitch guard, not a proposed PCB layout.
  const sites = [site("A", 0, 1), site("B", 0.4, 1)];
  let plan = J.profile(mx, sites, "same");
  assert(plan.edges[0].poses[0].pitchLimited);
  assert.equal(plan.critical.low, 199999);
  assert.equal(J.status(plan, 199999).count, 2);
  assert.equal(J.status(plan, 200000).count, 1);
  assert.equal(J.status(plan, 200000).upper, 2);
  sites[1] = site("B", 0.4, 2);
  plan = J.profile(mx, sites, "both");
  assert.equal(plan.critical.low, 400000);
  assert.equal(plan.critical.high, 400002);
  for (const m of ["same", "top", "bottom"]) {
    plan = J.profile(mx, sites, m);
    assert.equal(plan.groups.length, 1);
    assert.equal(plan.critical, null);
    assert.deepEqual(J.status(plan, 155000).allowed, []);
  }
  assert.throws(() => J.pairs(mx, sites, "back"), /板面/);
  assert.throws(() => J.pairs(mx, [sites[0], sites[0]], "top"), /端点/);
  assert.equal(J.radius(1, 0), 5500);
  assert.equal(J.radius(3000, 1000), 2505000);
  for (const invalid of [-1, 0, 1.5, 3001, NaN, null, "200", Infinity])
    assert.throws(() => J.radius(invalid, 0), /整数/);
  for (const invalid of [-1, 0.5, 1001, NaN, null, "50", Infinity])
    assert.throws(() => J.radius(300, invalid), /整数/);
}
const edit = (base, role, what, after) => {
  const copy = structuredClone(base);
  const value = copy.text[role].replace(what, after);
  assert.notEqual(value, base.text[role]);
  copy.text[role] = value;
  return copy;
};
function project(archive, net, mode = "both") {
  const { board, masks } = R.parse(archive);
  const m = T.model(board, net);
  const pads = R.contacts(board, masks, m.pins);
  return { m, pads, plan: J.profile(m.matrix, pads, mode) };
}
async function input() {
  const basis = await Z.read(data("K01"), true);
  const old = await Z.read(data("K01"));
  assert.equal(old.text.topMask, undefined);
  assert.throws(() => R.parse(old), /顶、底/);
  const pulse = await Z.read(data("Pulse"), true);
  for (const key of ["topMask", "bottomMask"]) {
    const copy = structuredClone(basis);
    delete copy.text[key];
    assert.throws(() => R.parse(copy), /顶、底/);
  }
  const pads = "G01X3378200Y2667000D03*";
  const wrong = [
    ["TOP_SOLDER_MASK", "BOT_SOLDER_MASK", /标识/],
    ["v4.1.148", "v4.1.140", /版本/],
    ["v4.1.148, 20", "v4.1.148, 21", /时间/],
    ["Rotated: No", "Rotated: Yes", /配置|旋转/],
    ["G75*", "%LPC*%\nG75*", /指令/],
    ["G75*", "%IPNEG*%\nG75*", /指令/],
    ["G75*", "%AMNew*1,0,1,0,0*%\nG75*", /指令/],
    ["G04 Generated by", "G04 #@! TF.FilePolarity,Positive*\nG04 Generated by", /属性/],
    ["G04 Pad Start*", "G04 Via Start*", /开窗/],
    ["G54D10*", "G54D88*", /光圈/],
    ["D03*", "D02*", /D03/],
    [pads, pads + "\n" + pads, /重复/],
    [pads, "G01X3378650Y2667000D03*", /偏移/],
    [pads, "G01X9990000Y9990000D03*", /偏移/],
    ["%ADD10C,1.524*%", "%ADD10C,51*%", /尺寸/],
    ["%ADD10C,1.524*%", "%ADD10C,0*%", /无效/],
    ["%ADD10C,1.524*%", "%ADD10C,1.524X0.5*%", /带孔/],
  ];
  for (const [before, after, re] of wrong)
    assert.throws(() => R.parse(edit(basis, "topMask", before, after)), re);
  assert.throws(
    () => R.parse(edit(pulse, "topMask", "%AMRoundRect*1,1", "%AMRoundRect*1,0")),
    /指令/,
  );
  assert.throws(
    () => R.parse(edit(pulse, "topMask", "X-0.4X0.45X0.4X0.45", "X-0.4X0.45X0.4X0.5")),
    /圆角/,
  );
  const ancient = read("examples/contact/140-K05/Gerber_TopSolderMaskLayer.GTS").replace(
    /^\uFEFF/,
    "",
  );
  assert.match(ancient, /%ADD11C,0\.0128/);
  assert.equal(A.layer(ancient, "topMask").marks.length, 7);
  assert.throws(() => A.layer(ancient.replace("G54D10*", "G54D11*"), "topMask"), /过小/);
  const disabled = project(edit(basis, "topMask", pads, ""), "LINK");
  const without = disabled.pads.find((p) => p.name === "A2_1").faces[0];
  assert.match(without.reason, /未找到/);
  assert.equal(without.point, null);
  assert.equal(disabled.plan.critical.low, 0);
  assert.equal(disabled.plan.critical.high, 0);
  assert.equal(J.status(disabled.plan, 5500).count, 4);
  const one = edit(pulse, "topMask", "G01X735000Y2057400D03*", "");
  const independent = project(one, "BAT");
  const js = independent.pads.find((p) => p.name === "J2_1").faces;
  assert.equal(js[0].low, 0);
  assert(js[1].low > 155000);
  assert.equal(J.status(independent.plan, 155000).count, 6);
  assert.equal(J.status(project(one, "BAT", "top").plan, 155000).count, 4);
  const main = project(pulse, "BAT"),
    cut = main.plan.critical.low;
  assert.equal(J.status(main.plan, cut).count, 6);
  assert.equal(J.status(main.plan, cut + 1).count, 4);
  assert.equal(J.status(main.plan, cut + 1).upper, 6);
  assert.equal(J.status(main.plan, main.plan.critical.high + 1).upper, 4);
  assert.equal(J.status(main.plan, J.radius(300, 0)).count, 6);
  const r = J.radius(300, 50);
  const row = (index, value) => ({ pair: main.m.matrix.tests[index], value });
  assert.throws(() => J.route(main.m, main.plan, r, [row(0, "open")]), /不可测/);
  assert.throws(() => J.route(main.m, main.plan, r, [row(1, "other")]), /不可测/);
  assert.throws(() => J.route(main.m, main.plan, r, [row(1, "open")], "T04"), /不符/);
  assert.throws(() => J.route(main.m, main.plan, r, Array(101).fill(row(1, "skip"))), /100/);
  const conflict = J.route(main.m, main.plan, r, [row(1, "open"), row(1, "closed")]);
  assert.equal(conflict.state, "conflict");
  assert.deepEqual(conflict.conflict, [1, 2]);
  console.log(
    "independent geometry, registration, single-face, pitch, radius and route boundaries verified",
  );
}
analytic();
spacing();
input().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
