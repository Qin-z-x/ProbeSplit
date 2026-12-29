/* Optional Node.js entry for the same read-only ZIP check as the browser.
   The Python audit command is a separate comparator with its own design input. */
"use strict";
const fs = require("node:fs");
const Z = require("../probesplit/static/fab-zip.js");
const C = require("../probesplit/static/fab-compare.js");
function read(file) {
  const stat = fs.lstatSync(file);
  if (!stat.isFile() || stat.size > Z.MAX_BYTES || !/\.zip$/i.test(file))
    throw Error("请选择小于等于 8 MiB 的本机普通 ZIP。");
  const fd = fs.openSync(file, "r");
  try {
    const buf = Buffer.alloc(stat.size + 1);
    let used = 0;
    while (used < buf.length) {
      const n = fs.readSync(fd, buf, used, buf.length - used, null);
      if (!n) break;
      used += n;
    }
    if (used !== stat.size) throw Error("读取期间 ZIP 大小发生变化。");
    return buf.subarray(0, used);
  } finally {
    fs.closeSync(fd);
  }
}
function options(args) {
  const out = {};
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === "--json" && !out.json) out.json = true;
    else if (arg === "--reference" && !out.reference && args[i + 1] && !args[i + 1].startsWith("-"))
      out.reference = args[++i];
    else if (!arg.startsWith("-") && !out.input) out.input = arg;
    else throw Error("检查参数。使用 --help 查看命令。");
  }
  if (!out.input) throw Error("缺少待查文件。使用 --help 查看命令。");
  return out;
}
function summary(doc) {
  const r = doc.report;
  const lines = [
    doc.reference ? "以独立选择的 ZIP 为基准" : "仅核对同一份 ZIP，不能单独确认设计意图。",
    doc.target.count +
      " 个端点，" +
      r.pairs +
      " 对。应通未通 " +
      r.opens +
      " 对，意外导通 " +
      r.shorts +
      " 对。",
  ];
  for (const [name, pairs] of [
    ["应通未通", r.open],
    ["意外导通", r.short],
  ]) {
    if (pairs.length) lines.push(name + "　" + pairs[0].map((i) => doc.pins[i].label).join(" ↔ "));
  }
  if (doc.reference)
    lines.push(
      "待查包网名变动 " +
        doc.renamed +
        " 个端点。同包核对差异 " +
        (doc.local.opens + doc.local.shorts) +
        " 对。",
    );
  if (doc.changes) {
    const c = doc.changes;
    lines.push(
      "正片图元删除 " +
        c.removed +
        "，新增 " +
        c.added +
        "。钻孔删除 " +
        c.removedHoles +
        "，新增 " +
        c.addedHoles +
        "。",
    );
    for (const e of c.examples)
      lines.push(
        (e.face === 1 ? "顶面" : "底面") +
          (e.kind === "missing" ? " 缺铜" : " 多铜") +
          "　" +
          e.xy.join(", ") +
          " mm",
      );
    if (!c.examples.length && (c.removed || c.added))
      lines.push("图元有变化，采样未证实铜区差异。");
  }
  if (doc.target.fly_line) lines.push("待查飞针表带 fly_line 提示。");
  if (!doc.flags.length) lines.push("本次检查范围内未见差异。");
  return [...lines, doc.purpose].join("\n");
}
async function main(args) {
  if (args.length === 1 && args[0] === "--help") {
    console.log("node tools/fab_cli.cjs target.zip [--reference original.zip] [--json]");
    console.log(
      "仅用于嘉立创 EDA 专业版支持的双层制版包。0 范围内未见差异，1 差异或提示，2 无法核对。",
    );
    return 0;
  }
  const opt = options(args);
  const result = C.documentFor(
    await C.run(read(opt.input), opt.reference ? read(opt.reference) : null),
  );
  console.log(opt.json ? JSON.stringify(result, null, 2) : summary(result));
  return result.flags.length ? 1 : 0;
}
if (require.main === module)
  main(process.argv.slice(2))
    .then((code) => {
      process.exitCode = code;
    })
    .catch((e) => {
      console.error("无法核对 · " + (e.code ? "请检查本地文件和读取权限。" : e.message));
      process.exitCode = 2;
    });
module.exports = { main, options, read, summary };
