/* Offline companion to “看网间距”. One read of a local supported ZIP. */
"use strict";
const { read } = require("./fab_cli.cjs");
const C = require("../probesplit/static/fab-compare.js");
const D = require("../probesplit/static/fab-gap.js");

function options(argv) {
  const opt = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--json" && !opt.json) opt.json = true;
    else if (arg === "--pads" && !opt.pads) opt.pads = true;
    else if (arg === "--limit-um" || arg === "--bridge") {
      const v = argv[++i];
      const prop = arg === "--limit-um" ? "limit" : "bridge";
      if (
        prop in opt ||
        !/^(0|[1-9][0-9]{0,6})$/.test(v) ||
        +v > 1e6 ||
        (prop === "bridge" && +v === 0)
      )
        throw Error("请输入有效的不重复整数参数。");
      opt[prop] = +v;
    } else if (!arg.startsWith("-") && !opt.input) opt.input = arg;
    else throw Error("参数有误。使用 --help 查看命令。");
  }
  if (!opt.input) throw Error("缺少 ZIP 文件。使用 --help 查看命令。");
  return { limit: 200, ...opt };
}
function run(board, opt) {
  const plan = D.measure(board);
  const report = D.summarize(plan, opt.limit, opt.pads ? "pads" : "all");
  if (opt.bridge > report.sorted.length) throw Error("没有这个可量的名次。");
  const test = opt.bridge ? D.bridge(board, plan, report.sorted[opt.bridge - 1]) : null;
  return D.documentFor(board, plan, report, test);
}
function summary(doc) {
  const lines = [
    (doc.filter === "pads" ? "只看焊盘" : "全部铜边") +
      " · " +
      doc.net_count +
      " 张网，" +
      doc.pairs.length +
      " 对。",
    doc.max_rounded_um +
      " µm 以内 " +
      doc.inside +
      " 对，未纳入 " +
      doc.omitted +
      " 对，其中无同层位置 " +
      doc.no_same_face +
      " 对。",
  ];
  const head = doc.pairs.filter((r) => r.rank && r.rank <= 5).sort((a, b) => a.rank - b.rank);
  for (const r of head)
    lines.push(
      "#" + r.rank + "　" + r.from + " ↔ " + r.to + "　" + r[doc.filter].rounded_um + " µm",
    );
  const test = doc.synthetic;
  if (test) {
    const r = doc.pairs[test.source_pair];
    lines.push(
      "模拟 · 第 " +
        r.rank +
        " 对 " +
        r.from +
        " ↔ " +
        r.to +
        "，在最近铜边之间加一条 60 µm 宽的线。",
    );
    lines.push(
      "涉及 " +
        test.joined.join("、") +
        "。" +
        test.changed_pin_pairs +
        " 对端点通断变化，" +
        (doc.inside
          ? "当前可见 " + test.inside_pairs.length + " / " + doc.inside + " 对网。"
          : "范围内没有网对。"),
    );
    lines.push(
      test.first_visible_um === null
        ? "没有可见的同层位置。"
        : "最小可见范围 " + test.first_visible_um + " µm。",
    );
  }
  return [...lines, "计算对象为待查包正片图形或内存副本，未实物电测。", doc.meaning].join("\n");
}
async function main(args) {
  if (args.length === 1 && args[0] === "--help") {
    console.log("node tools/gap_cli.cjs board.zip [--limit-um 200] [--pads] [--bridge N] [--json]");
    console.log(
      "默认按全部铜边排序。--pads 仅按焊盘选对。--bridge N 取当前名次，从 1 开始，模拟按最近铜边搭桥。",
    );
    console.log("0 为完成计算，2 为无法复核。只读 ZIP，不写入制版文件。");
    return;
  }
  const opt = options(args);
  const doc = run(await C.solve(read(opt.input)), opt);
  console.log(opt.json ? JSON.stringify(doc, null, 2) : summary(doc));
}
if (require.main === module)
  main(process.argv.slice(2)).catch((e) => {
    console.error("无法复核 · " + (e.code ? "请检查本地文件和读取权限。" : e.message));
    process.exitCode = 2;
  });
module.exports = { options, run, summary };
