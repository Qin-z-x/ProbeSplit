/* Node entry point. No file writes, network, or native editor access. */
"use strict";
const Z = require("../probesplit/static/fab-zip.js");
const I = require("../probesplit/static/ipc-input.js");
const D = require("../probesplit/static/ipc-check.js");
const { regular } = require("./read_bounded.cjs");
const usage =
  "node tools/ipc_cli.cjs saved.356a job.zip [--reference saved.zip] [--isolate-nc] [--json]";
function options(args) {
  const files = [],
    flags = new Set();
  let reference = null;
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === "--reference" && !reference && args[i + 1] && !args[i + 1].startsWith("-")) {
      reference = args[++i];
      continue;
    }
    if (!a.startsWith("-")) files.push(a);
    else if ((a === "--json" || a === "--isolate-nc") && !flags.has(a)) flags.add(a);
    else throw Error(usage);
  }
  if (files.length !== 2) throw Error(usage);
  return {
    design: files[0],
    reference,
    zip: files[1],
    json: flags.has("--json"),
    isolate: flags.has("--isolate-nc"),
  };
}
function summary(doc) {
  const out = [
    "独立导出网表与制版图 · " +
      doc.pads.length +
      " 个焊盘 · " +
      doc.diffs.designCopper.pairs +
      " 对",
  ];
  for (const [tag, label] of [
    ["designCopper", "设计 → 铜图"],
    ["designFly", "设计 → 飞针"],
    ["flyCopper", "飞针 → 铜图"],
  ]) {
    const v = doc.diffs[tag];
    out.push(label + "　少通 " + v.opens + "　多通 " + v.shorts);
  }
  if (doc.artwork) {
    const c = doc.artwork;
    out.push(
      "对照存档 ZIP，正片图元减少 " +
        c.removed +
        "、增加 " +
        c.added +
        "，钻孔记录减少 " +
        c.removedHoles +
        "、增加 " +
        c.addedHoles +
        "。",
    );
    for (const p of c.examples)
      out.push(
        (p.face === 1 ? "顶面" : "底面") +
          (p.kind === "missing" ? "少铜" : "多铜") +
          "　" +
          p.xy.join(", ") +
          " mm",
      );
    if (c.limited) out.push("几何采样达到上限。");
  }
  const r = doc.review;
  const list = (indices) =>
    indices.length ? indices.map((i) => doc.pads[i].name).join("、") : "无";
  if (r.minimum) {
    out.push("只看设计与铜图的焊盘对，最少列出 " + r.minimum + " 个点可以覆盖全部差异。");
    out.push("示例　" + list(r.one));
    if (r.other) out.push("另一种　" + list(r.other));
    out.push("所有最小方案的共同点　" + list(r.always));
  }
  const via = doc.viaCheck;
  out.push(
    "另查涉及过孔的 " + via.pairs + " 对，少通 " + via.opens + "，多通 " + via.shorts + "。",
  );
  if (doc.changed_labels.length)
    out.push("设计与飞针标签不同 " + doc.changed_labels.length + " 处。");
  if (doc.partial_dimensions.length)
    out.push("有 " + doc.partial_dimensions.length + " 处尺寸只能做局部核对。");
  if (doc.isolated_nc.length) out.push("按确认将 " + doc.isolated_nc.length + " 个 N/C 各自独立。");
  if (doc.gerber.fly_line) out.push("制版包有 fly_line 提示。");
  out.push("文件复算。没有实物读数，不能据此确定损坏位置或判定整板合格。");
  return out.join("\n");
}
async function main(args) {
  if (args.length === 1 && args[0] === "--help") {
    console.log(
      usage +
        "\n0 已核对关系一致，1 分组或图元有变化、采样受限或飞线提示，2 无法核对。仅在已确认每个 N/C 均独立时使用 --isolate-nc。",
    );
    return 0;
  }
  const opt = options(args);
  const ipc = regular(
    opt.design,
    I.MAX_BYTES,
    /\.356a$/i,
    "请选择不超过 1 MiB 的普通 .356a 文件。",
  );
  const zip = regular(opt.zip, Z.MAX_BYTES, /\.zip$/i, "请选择不超过 8 MiB 的普通 ZIP。");
  const reference = opt.reference
    ? regular(opt.reference, Z.MAX_BYTES, /\.zip$/i, "请选择不超过 8 MiB 的存档 ZIP。")
    : null;
  const doc = D.documentFor(await D.run(ipc, zip, { isolate: opt.isolate, reference }));
  console.log(opt.json ? JSON.stringify(doc, null, 2) : summary(doc));
  return doc.requires_review ? 1 : 0;
}
if (require.main === module)
  main(process.argv.slice(2))
    .then((exit) => {
      process.exitCode = exit;
    })
    .catch((e) => {
      console.error("无法核对 · " + (e.code ? "请检查文件和读取权限。" : e.message));
      process.exitCode = 2;
    });
module.exports = { main, summary, options };
