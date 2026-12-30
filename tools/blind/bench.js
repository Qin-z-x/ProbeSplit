/* Only the embedded public SplitLab coupons. No user file, storage or network. */
const BlindBench = (() => {
  "use strict";
  const source =
    typeof module === "undefined"
      ? ContactGeometry
      : require("../../probesplit/static/contact-geometry.js");
  const Z = typeof module === "undefined" ? FabZip : require("../../probesplit/static/fab-zip.js");
  const A =
    typeof module === "undefined" ? FabInput : require("../../probesplit/static/fab-parse.js");
  const G =
    typeof module === "undefined"
      ? FabGeometry
      : require("../../probesplit/static/fab-geometry.js");
  const layouts = ["", "E", "F", "G", "EF", "EG", "FG", "EFG"];
  const common = ["OK", "L", "M", "R", "V"];
  const modes = ["both", "top", "same", "bottom"];
  const pads = {
    A: "A2_1",
    B: "B2_1",
    C: "C2_1",
    D: "D2_1",
    E: "TPJLC_PS1",
    F: "TPJLC_PS2",
    G: "TPJLC_PS3",
  };
  function check(value, message) {
    if (!value) throw Error(message);
  }
  function pairs(labels) {
    const all = [];
    for (let i = 0; i < labels.length; i++)
      for (let j = i + 1; j < labels.length; j++) all.push([labels[i], labels[j]]);
    return all;
  }
  function bottom(k) {
    return k === "C" || k === "D";
  }
  function across(p) {
    return bottom(p[0]) !== bottom(p[1]);
  }
  function available(layout, mode) {
    check(layouts.includes(layout) && modes.includes(mode), "请选择样板上的布局和接触面。");
    const eligible = Array.from("ABCD" + layout).filter((k) =>
      mode === "top" ? !bottom(k) : mode === "bottom" ? bottom(k) : true,
    );
    return pairs(eligible)
      .map((p) => p.join(""))
      .filter((p) => mode !== "same" || !across(p));
  }
  function conditions(layout) {
    return layout.includes("G") ? [...common, "S"] : [...common];
  }
  function bytes(payload) {
    return Uint8Array.from(atob(payload), (symbol) => symbol.charCodeAt(0));
  }
  async function measure(raw, fingerprint) {
    // The 44 immutable packets are checked before parsing. This is a separate
    // fixture reader: a single native export can cross a wall-clock second.
    // Never use a timestamp tolerance for arbitrary user archives.
    check(globalThis.crypto?.subtle, "请使用支持本地文件校验的新版浏览器，或打开 HTTPS 试用页。");
    const bytes = new Uint8Array(await globalThis.crypto.subtle.digest("SHA-256", raw));
    const hash = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
    check(hash === fingerprint, "内置样板文件摘要不一致。请重新取得完整页面。");
    const archive = await Z.read(raw, true);
    const board = G.solve(A.parse(archive));
    const masks = ["topMask", "bottomMask"].map((k) => A.layer(archive.text[k], k).marks);
    check(masks[0].length + masks[1].length === board.pins.length, "练习板阻焊与端点不符合。");
    check(
      board.version === "4.1.148" && board.fragile === 0 && board.repeats === 0,
      "样板版本、走线接触或飞针记录异常。",
    );
    const names = board.pins.map((p) => p.name);
    check(new Set(names).size === names.length, "焊盘标识不唯一。");
    const indexes = board.pins.map((_, i) => i);
    const points = source.contacts(board, masks, indexes);
    check(
      points.every((p) => p.faces.length === 1 && p.faces[0].low >= 205000),
      "演示接触圆放不下。",
    );
    const all = {};
    // classes are computed from actual registered copper shapes and plated bores.
    for (const [i, j] of pairs(indexes)) {
      const key = [names[i], names[j]].sort().join("|");
      all[key] = Number(board.classes[i] === board.classes[j]);
    }
    const layout = ["E", "F", "G"].filter((k) => names.includes(pads[k])).join("");
    const link = "ABCD" + layout;
    check(
      names.length === 9 + layout.length &&
        Array.from(link).every((k) => {
          const p = board.pins[names.indexOf(pads[k])];
          return p && p.face === (bottom(k) ? 2 : 1) && p.net === "LINK";
        }) &&
        board.pins.filter((p) => p.net === "LINK").length === link.length,
      "找不到完整的 LINK 端点。",
    );
    const read = {};
    for (const pair of available(layout, "both")) {
      const key = Array.from(pair, (k) => pads[k])
        .sort()
        .join("|");
      read[pair] = all[key];
    }
    return { layout, all, read, board, points };
  }
  async function load(records) {
    check(Array.isArray(records) && records.length === 44, "需要 44 份原生样本。");
    const bench = {
      byId: new Map(),
      rows: new Map(layouts.map((layout) => [layout, {}])),
      pairCount: 0,
    };
    for (const [id, declared, fault, payload, fingerprint] of records) {
      const rec = await measure(bytes(payload), fingerprint);
      const { layout } = rec;
      check(
        layout === declared &&
          conditions(layout).includes(fault) &&
          /^B(?:0[1-9]|[1-3][0-9]|4[0-4])$/.test(id) &&
          !bench.byId.has(id) &&
          !Object.hasOwn(bench.rows.get(layout), fault),
        "样本与试验清单不符。",
      );
      const sample = { ...rec, id, fault, payload, fingerprint };
      bench.byId.set(id, sample);
      bench.rows.get(layout)[fault] = sample;
      bench.pairCount += Object.keys(rec.all).length;
    }
    for (const [layout, items] of bench.rows) {
      for (const key of conditions(layout)) {
        const sample = items[key];
        const original = bench.rows.get("")[key === "S" ? "OK" : key];
        check(
          sample && original && Object.entries(original.all).every(([p, b]) => sample.all[p] === b),
          "加点前后的原端点不同，已停止本次对照。",
        );
      }
    }
    return bench;
  }
  function state(bench, id, mode, history = []) {
    const truth = bench.byId.get(id);
    check(truth && modes.includes(mode), "样本或接触面无效。");
    const { layout } = truth;
    const table = bench.rows.get(layout);
    const tests = available(layout, mode);
    check(
      new Set(history).size === history.length && history.every((p) => tests.includes(p)),
      "操作序列包含重复或不可使用的焊盘对。",
    );
    const log = history.map((pair) => ({ pair, bit: truth.read[pair] }));
    const left = conditions(layout).filter((k) =>
      log.every((r) => table[k].read[r.pair] === r.bit),
    );
    check(left.includes(truth.fault), "样板和读数冲突。");
    return { truth, table, mode, tests, log, left, history: [...history] };
  }
  function variant(bench, current, layout, mode) {
    const { fault } = current.truth;
    const next = bench.rows.get(layout)?.[fault];
    check(next, "没有 G 的布局不存在支线故障，请先换一题。");
    const allowed = available(layout, mode);
    // Simulate a new read against a *different* archive, never transfer a user bit.
    return state(
      bench,
      next.id,
      mode,
      current.history.filter((p) => allowed.includes(p)),
    );
  }
  function code(current) {
    const start = "#" + current.truth.id;
    if (!current.history.length)
      return current.mode === "both" ? start : start + "." + current.mode;
    return start + "." + current.mode + "." + current.history.join("-");
  }
  function decode(bench, fragment) {
    check(typeof fragment === "string" && fragment.length <= 84, "这个题目链接太长。");
    const m = /^#(B\d\d)(?:\.(both|same|top|bottom)(?:\.([A-G]{2}(?:-[A-G]{2})*)?)?)?$/.exec(
      fragment,
    );
    check(m, "请用完整的样板链接。");
    return state(bench, m[1], m[2] || "both", m[3] ? m[3].split("-") : []);
  }
  return {
    layouts,
    common,
    modes,
    pads,
    pairs,
    across,
    bottom,
    available,
    conditions,
    bytes,
    measure,
    load,
    state,
    variant,
    code,
    decode,
  };
})();
if (typeof module !== "undefined" && module.exports) module.exports = BlindBench;
