/* These rows and labels are derived from the parsed material, including on
   public examples. No sample key enters the electrical decisions. */
const FabFacts = (() => {
  "use strict";
  const side = (face) => (face === 1 ? "顶面" : "底面");
  const xy = (coords) => coords.map((v) => String(Number(v.toFixed(5)))).join(", ") + " mm";
  const count = (r) => r.opens + r.shorts;
  function headline(data) {
    const { report: r, local, changes: c, renamed, flags } = data;
    const deltas = count(r);
    if (deltas) {
      if (r.declaredClosed === r.actualClosed) return "导通总数没变，" + deltas + " 对关系变了";
      if (!count(local)) return "单包核对一致，和原版相差 " + deltas + " 对";
      if (!r.shorts) return r.opens + " 对应该通，铜图上却不通";
      if (!r.opens) return r.shorts + " 对不该通，铜图上却连在一起";
      return r.opens + " 对应通未通，" + r.shorts + " 对意外导通";
    }
    if (c?.examples.length) return "通断都对得上，铜区有变化";
    if (c && (c.removedHoles || c.addedHoles)) return "通断一致，钻孔有变化";
    if (c && (c.removed || c.added)) return "通断一致，图元指令有变化";
    if (renamed) return "通断与原版一致，飞针表有变动";
    if (flags.length) return "通断一致，仍有提示需要复查";
    return data.reference ? r.pairs + " 对通断与原版相符" : r.pairs + " 对通断与本包飞针表相符";
  }
  function notices(data) {
    const { target, local, declared, renamed, reference, changes: c } = data;
    const lines = [];
    if (reference) {
      if (renamed)
        lines.push(
          "待查表有 " + renamed + " 个端点改了网名，表内分组关系改变 " + count(declared) + " 对。",
        );
      if (count(local) !== count(data.report))
        lines.push("只查本包时，有 " + count(local) + " 对不符。");
      if (c.removedHoles || c.addedHoles)
        lines.push("钻孔减少 " + c.removedHoles + " 个，增加 " + c.addedHoles + " 个。");
      if (!c.examples.length && (c.removed || c.added))
        lines.push("铜图元指令改变，抽查未找到能证实净铜增减的位置。");
      if (c.limited) lines.push("差异点达到展示或查找上限，未列全。");
    } else lines.push("本包内部相符也可能偏离设计意图。需要核对原设计时，请另选一份可信原版。");
    if (target.repeats)
      lines.push("已合并 " + target.repeats + " 行同位置、同面且规格相同的通孔重复记录。");
    if (target.fragile)
      lines.push("有 " + target.fragile + " 个图元交叠在边界复核时不稳定，端点分组未变。");
    lines.push("只作文件复核，未做实物电测。");
    return lines.join("");
  }
  function explore(board) {
    // Start with a short route or an example going through a plated hole.
    let route, through, split;
    for (let i = 0; i < board.pins.length; i++)
      for (let j = i + 1; j < board.pins.length; j++) {
        if (board.classes[i] !== board.classes[j]) split ??= [i, j];
        else {
          route ??= [i, j];
          if (board.pins[i].face !== board.pins[j].face) through ??= [i, j];
        }
        if (route && through && split)
          return [route, through, split].filter(
            (x, k, a) => a.findIndex((y) => y[0] === x[0] && y[1] === x[1]) === k,
          );
      }
    return [route, split].filter(Boolean);
  }
  function categories(data) {
    const { report: r, changes } = data;
    const items = [
      { key: "open", label: "应通未通", value: r.opens, rows: r.open },
      { key: "short", label: "意外导通", value: r.shorts, rows: r.short },
    ];
    if (changes)
      items.push({
        key: "copper",
        label: "差异点",
        value: changes.examples.length,
        rows: changes.examples,
      });
    const enabled = items.find((item) => item.value);
    if (!enabled) {
      const rows = explore(data.target);
      items.push({ key: "explore", label: "试两点", value: null, rows });
    }
    return items;
  }
  const separation = (pins, [i, j]) =>
    Math.hypot(pins[i].xy[0] - pins[j].xy[0], pins[i].xy[1] - pins[j].xy[1]).toFixed(2);
  function decision(data, pair) {
    const [i, j] = pair;
    const expect = (data.reference || data.target).declared;
    const expected = expect[i] === expect[j],
      closed = data.target.classes[i] === data.target.classes[j];
    const name = data.reference ? "原版" : "本包飞针表";
    let meaning = expected ? "应通" : "应断";
    meaning = name + meaning + "，待查铜图" + (closed ? "连通" : "分开") + "。";
    const pad = pair.map((i) => data.target.pins[i]);
    const nets = pair.map((i) => (data.reference || data.target).pins[i].net);
    return {
      expected,
      closed,
      meaning,
      nets: expected ? "同属 " + nets[0] : "分属 " + nets.join("、"),
      sides: pad.map((p) => (p.kind === "DIP" ? "通孔" : side(p.face))).join(" / "),
      distance: separation(data.target.pins, pair),
    };
  }
  function labeler(pins, short) {
    const all = pins.map((p) => (short ? p.label.replace(/^([A-D][1-3])_1$/, "$1") : p.label));
    return new Set(all).size === all.length ? (i) => all[i] : (i) => pins[i].label;
  }
  return { side, xy, count, headline, notices, explore, categories, decision, separation, labeler };
})();
if (typeof module !== "undefined" && module.exports) module.exports = FabFacts;
