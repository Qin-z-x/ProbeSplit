"use strict";
const assert = require("node:assert/strict");
const input = require("../probesplit/static/ipc-input.js");
const reg = require("../probesplit/static/ipc-register.js");
const check = require("../probesplit/static/ipc-check.js");
const zip = require("../probesplit/static/fab-zip.js");
const geom = require("../probesplit/static/fab-geometry.js");
const parse = require("../probesplit/static/fab-parse.js");
const { options } = require("./ipc_cli.cjs");
function invalidIpc(raw) {
  const s = raw.toString("utf8");
  const r = s.trimEnd().split("\n"),
    a = r[17],
    via = r[26],
    route = r[27],
    edge = r.at(-2);
  assert.ok(a.startsWith("327") && via.startsWith("317") && edge.startsWith("389"));
  let count = 0;
  function bad(value, msg) {
    assert.throws(() => input.parse(Buffer.from(value)), msg);
    count++;
  }
  function replace(from, to, msg) {
    const next = s.replace(from, to);
    assert.notEqual(next, s);
    bad(next, msg);
  }
  bad("", /1 MiB/);
  bad(Buffer.alloc(input.MAX_BYTES + 1), /1 MiB/);
  bad(Buffer.from([0xc3, 0x28]), /UTF-8/);
  bad(s + "\x00", /控制字符/);
  bad(s.replace("Name:", "Name:\u202e"), /控制字符/);
  bad(s + "\n", /空行/);
  bad(s + "999\n", /板框/);
  bad(s + "123\n", /结束行/);
  bad("x\n".repeat(12001), /12,000/);
  bad("1".repeat(261), /超长行/);
  replace("CUST 0", "CUST 1", /CUST 0/);
  replace("P  UNITS", "P  UNITS  CUST 0\nP  UNITS", /导出头/);
  replace("C  TOP", "C  TOP\nC  INNER", /双层/);
  replace("C  TOP", "C  Top Layer", /叠层/);
  replace("Replace The Group", "Alias", /替换表/);
  replace("P  VER   IPC-D-356A", "P  VER   IPC-D-356B", /导出头/);
  replace("STAR", "    ", /字段/);
  replace("STAR", "<ab>", /字段/);
  replace("STAR             ", "123456789012345  ", /字段/);
  replace("A1    -1", "A1    - ", /脚号/);
  replace("A1    -1", "A1_   -1", /脚号/);
  replace("A1    -1", "TPJLC -1", /脚号/);
  replace(a, a.slice(0, -1), /错列/);
  replace(a, a.replace("327", "367"), /未知/);
  replace(a, a.replace("PA01", "PA00"), /表面/);
  replace(a, a.replace("S2", "S1"), /表面/);
  replace(a, a.replace("  PA01", "  NA01"), /错列/);
  replace(a, a.replace("     PA01", "D0130PA01"), /表面/);
  replace(a, a.replace("X0560", "X0000"), /尺寸/);
  replace(a, a.replace("X0560Y        ", "X0560Y0560R045"), /错列/);
  replace(a, a.replace("X0560Y        ", "X0560Y0560    "), /尺寸/);
  replace(a, a.replace(" 001800", "-001800"), /板框/);
  replace(via, via.replace("D0120", "D0000"), /孔径/);
  replace(via, via.replace("S3", "S0"), /过孔/);
  replace(via, via.replace("LINK", "N/C "), /过孔/);
  replace(via, a, /重复/);
  replace(a, a + "\n" + a, /重复/);
  replace(route, "078 X1Y2", /续行/);
  replace(route, route.replace("L01", "L03"), /走线/);
  replace(route, route + "\n" + a, /顺序/);
  replace(route, "378", /字段/);
  replace(route, route + "\n078 Y10Y20", /续行/);
  replace(edge, edge.replace("X0Y0", "X1Y0"), /板框/);
  replace(edge, edge + "\n" + edge, /未知/);
  replace(edge, "389board", /板框/);
  replace("999\n", "", /结束行/);
  replace("C  BOTTOM", "C  BOTTOM\rC  INNER", /换行/);
  bad(s.replace(/^3[12]7.*\n/gm, ""), /不足/);
  const rows = Array.from({ length: 513 }, (_, i) =>
    a.replace("001800", String(i + 1).padStart(6, "0")),
  );
  replace(a, rows.join("\n"), /512/);
  const holes = rows.map((_, i) => via.replace("021300", String(i + 1).padStart(6, "0")));
  replace(via, holes.join("\n"), /512/);
  const good = input.parse(raw);
  assert.deepEqual(good, input.parse(Buffer.from("\uFEFF" + s.replaceAll("\n", "\r\n"))));
  assert.deepEqual(good, input.parse(Buffer.from(s.trimEnd())));
  assert.equal(input.parse(Buffer.from(s.replace("STAR", "GND+"))).pads[0].net, "GND+");
  return count;
}

async function edges(ipc, zips) {
  let count = invalidIpc(ipc.SplitLab);
  const d = await check.run(ipc.SplitLab, zips["148-K01"]);
  const b = d.board,
    data = input.parse(ipc.SplitLab),
    regulate = reg.align;
  function bad(fn, pattern) {
    assert.throws(fn, pattern);
    count++;
  }
  async function refuse(fn, pattern) {
    await assert.rejects(fn, pattern);
    count++;
  }
  for (const [tweak, pattern] of [
    [(x) => x.pads.pop(), /焊盘数/],
    [(x) => x.vias.pop(), /过孔数/],
    [(x) => (x.outline[2] += 1), /板框/],
    [(x) => (x.outline[0] += 0.1), /原点/],
    [(x) => (x.pads[0].xy[1] += 0.00254), /XY/],
    [(x) => (x.pads[0].name = "B1_1"), /位号/],
    [(x) => (x.pads[0].face = 2), /板面/],
    [(x) => (x.pads[0].kind = "DIP"), /种类/],
    [(x) => (x.pads[0].bore = 0.1), /孔径/],
    [(x) => (x.pads[0].width += 0.00254), /圆形/],
    [(x) => (x.pads[1] = x.pads[0]), /同一端点/],
    [(x) => (x.vias[0].xy[0] += 0.00254), /过孔中心/],
    [(x) => (x.vias[0].bore += 0.00254), /孔径/],
    [(x) => (x.vias[0].width += 0.00254), /铜径/],
  ]) {
    const copy = structuredClone(data);
    tweak(copy);
    bad(() => regulate(copy, b), pattern);
  }
  const many = structuredClone(b);
  many.pins[1] = many.pins[0];
  bad(() => regulate(data, many), /唯一/);
  const pulse = await check.run(ipc.Pulse, zips.Pulse, { isolate: true });
  assert.equal(pulse.partial.length, 12);
  assert.equal(pulse.isolated.length, 1);
  assert.equal(pulse.aligned.pads.filter((r) => r.profile === "slot").length, 4);
  assert.equal(pulse.board.pins.filter((p) => p.name === "J1_7").length, 4);
  const altered = input.parse(ipc.Pulse);
  altered.pads.find((p) => p.ref === "U2").height += 0.1;
  bad(() => regulate(altered, pulse.board), /尺寸/);
  const alteredSlot = input.parse(ipc.Pulse);
  alteredSlot.pads.find((p) => p.ref === "J1" && p.kind === "DIP").width += 0.01;
  bad(() => regulate(alteredSlot, pulse.board), /尺寸/);
  await refuse(() => check.run(ipc.Pulse, zips.Pulse), /N\/C/);
  await refuse(() => check.run(ipc.Pulse, zips.Pulse, { isolate: "true" }), /N\/C/);
  await refuse(() => check.run(ipc.Practice, zips.Pulse), /板框/);
  await refuse(() => check.run(ipc.SplitLab, zips.Pulse), /板框/);
  await refuse(() => check.run(ipc.SplitLab, ipc.SplitLab), /ZIP/);
  const edited = Buffer.from(zips.Pulse);
  edited[0] ^= 255;
  await refuse(() => check.run(ipc.Pulse, edited, { isolate: true }), /ZIP/);
  const ncData = structuredClone(data);
  ncData.pads[0].net = ncData.pads[1].net = "N/C";
  const nc = check.compare(b, ncData, { isolate: true });
  assert.deepEqual(nc.isolated, [0, 3]);
  assert.notEqual(nc.design[0], nc.design[3]);
  const ambiguous = structuredClone(b);
  ambiguous.pins[0].net = ambiguous.pins[1].net = "N/C";
  bad(() => check.compare(ambiguous, data, { isolate: true }), /多个 N\/C/);
  const fake = structuredClone(data);
  fake.vias[0].net = "STAR";
  const v = check.compare(b, fake);
  assert.equal(v.status, "check-vias");
  assert.equal(v.viaCheck.opens, 3);
  assert.equal(v.viaCheck.shorts, 4);
  const warning = structuredClone(b);
  warning.fly = true;
  assert.equal(check.compare(warning, data).status, "check-warning");
  const fly = structuredClone(b);
  fly.declared[0] = fly.declared[1];
  assert.equal(check.compare(fly, data).status, "check-flying");
  const mixed = check.compare(fly, input.parse(ipc.SplitLabSwap));
  assert.equal(mixed.status, "mixed");
  const order = structuredClone(data);
  order.pads.reverse();
  assert.deepEqual(check.compare(b, order).aligned, d.aligned);
  // Keep an isolated barrel disconnected at nominal size but within the outer envelope.
  const art = parse.parse(await zip.read(zips["148-K01"]));
  const via = art.layers[0].find((m) => m.group === "Via");
  const tx = via.a[0] - via.w / 2;
  art.layers = art.layers.map((face) => face.filter((m) => m.group !== "Track"));
  const target = b.pins.find((p) => p.name === "B2_1");
  const width = 0.2;
  art.layers[0].push({
    group: "Track",
    shape: "L",
    w: width,
    h: width,
    a: target.xy,
    b: [tx - width / 2 - 0.003, via.a[1]],
  });
  const initial = geom.solve(art);
  assert.ok(initial.fragile > 0);
  bad(() => geom.solve(art, { includeViaGroups: true }), /过孔/);
  for (const args of [
    [],
    ["a"],
    ["a", "b", "--bad"],
    ["a", "b", "--json", "--json"],
    ["a", "b", "c"],
  ])
    bad(() => options(args), /node/);
  const old = zips["148-K01"];
  await refuse(() => check.run(ipc.SplitLab, old, { reference: old }), /字节相同/);
  await refuse(
    () => check.run(ipc.SplitLab, old, { reference: zips.SplitLabSwap }),
    /不能用作基准/,
  );
  await refuse(() => check.run(ipc.SplitLab, old, { reference: ipc.Pulse }), /存档 ZIP/);
  await refuse(() => check.run(ipc.SplitLab, old, { reference: zips.Pulse }), /板框/);
  for (const args of [
    ["a", "b", "--reference"],
    ["a", "b", "--reference", "A", "--reference", "B"],
  ])
    bad(() => options(args), /node/);
  const withReference = async (job) =>
    check.documentFor(await check.run(ipc.SplitLab, zips[job], { reference: old }));
  const missing = await withReference("148-K05");
  assert.equal(missing.status, "agree");
  assert.equal(check.attention(missing), true);
  assert.equal(missing.artwork.examples[0].kind, "missing");
  assert.equal(check.attention(await withReference("SplitLabNames")), false);
  assert.equal(check.attention(await withReference("SplitLabSwap")), true);
  return count;
}
module.exports = { edges };
