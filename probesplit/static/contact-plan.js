/* Incrementally refine the electrical partition in descending order of the
   available contact radii. Larger probes cannot add observations. A last split
   supplies a witness, not just a scalar threshold. */
const ContactPlan = (() => {
  "use strict";
  const P = typeof module === "undefined" ? ProbeEngine : require("./engine.js");
  const modes = ["both", "same", "top", "bottom"];
  const presets = [100, 200, 300, 400, 600];
  const reserve = 5000; // numerical reserve in nm, separate from any user allowance
  function check(ok, msg) {
    if (!ok) throw Error(msg);
  }
  const ok = (n, max) => Number.isInteger(n) && n >= 0 && n <= max;
  function radius(diameter, margin) {
    check(
      ok(diameter, 3000) && diameter > 0 && ok(margin, 1000),
      "接触圆直径须为 1–3000 µm，单侧偏移为 0–1000 µm，均请填整数。",
    );
    return reserve + diameter * 500 + margin * 1000;
  }
  function accepts(x, y, mode) {
    if (x !== y) return mode === "both";
    return (mode !== "top" || x === 1) && (mode !== "bottom" || x === 2);
  }
  // On one face the two expanded contact circles must not overlap.
  // The upper bound allows even the opposite corners of both bounding boxes.
  function span(f, g) {
    if (f.face !== g.face) return [Infinity, Infinity];
    let lower = 0;
    if (f.point && g.point)
      lower = Math.max(
        0,
        Math.floor((Math.hypot(f.point[0] - g.point[0], f.point[1] - g.point[1]) / 2 - 1e-9) * 1e6),
      );
    const x = Math.abs(f.pad.a[0] - g.pad.a[0]) + (f.pad.w + g.pad.w) / 2;
    const y = Math.abs(f.pad.a[1] - g.pad.a[1]) + (f.pad.h + g.pad.h) / 2;
    return [lower, Math.ceil((Math.hypot(x, y) / 2 + 1e-9) * 1e6)];
  }
  const same = (p) => p.faces[0] === p.faces[1];
  function compare(a, b) {
    return (
      b.low - a.low ||
      Number(same(b)) - Number(same(a)) ||
      b.high - a.high ||
      a.faces[0] - b.faces[0] ||
      a.faces[1] - b.faces[1]
    );
  }
  function options(left, right, mode) {
    const poses = [];
    for (const a of left.faces)
      for (const b of right.faces) {
        if (!accepts(a.face, b.face, mode)) continue;
        const [d, u] = span(a, b);
        poses.push({
          faces: [a.face, b.face],
          low: Math.min(a.low, b.low, d),
          high: Math.min(a.high, b.high, u),
          pitchLimited: d < Math.min(a.low, b.low),
        });
      }
    poses.sort(compare);
    return poses;
  }
  function pairs(mx, contacts, mode) {
    check(modes.includes(mode), "板面设置不符。");
    const pads = new Map(contacts.map((p) => [p.name, p]));
    check(
      pads.size === contacts.length &&
        mx.terminals.length === pads.size &&
        mx.terminals.every((k) => pads.has(k)),
      "落针表与端点不一致。",
    );
    return mx.tests.flatMap((pair, index) => {
      const poses = options(pads.get(pair[0]), pads.get(pair[1]), mode);
      if (!poses.length) return [];
      return [
        { pair, index, poses, low: poses[0].low, high: Math.max(...poses.map((v) => v.high)) },
      ];
    });
  }
  function sweep(mx, edges, key) {
    const ordered = edges.slice().sort((a, b) => b[key] - a[key] || a.index - b.index);
    let groups = [mx.hypotheses],
      witness = null,
      separated = 0;
    const curve = [];
    for (const e of ordered) {
      const next = [];
      for (const group of groups) {
        const lost = [],
          live = [];
        for (const k of group) (mx.signature[k][e.index] === "0" ? lost : live).push(k);
        if (lost.length) next.push(lost);
        if (live.length) next.push(live);
        if (lost.length && live.length) {
          separated += lost.length * live.length;
          witness = { open: lost[0], closed: live[0], index: e.index };
        }
      }
      if (groups.length !== next.length) {
        const radius = e[key];
        const row = { radius, count: next.length, separated };
        if (curve.at(-1)?.radius === radius) curve.pop();
        curve.push(row);
      }
      groups = next;
    }
    return { groups, curve, witness, separated };
  }
  function profile(mx, contacts, mode) {
    const edges = pairs(mx, contacts, mode),
      low = sweep(mx, edges, "low"),
      high = sweep(mx, edges, "high");
    const all = new Set(Object.values(mx.signature)).size;
    let critical = null;
    if (low.witness) {
      const { open, closed, index } = low.witness;
      const distinguish = edges.filter(
        (e) => mx.signature[open][e.index] !== mx.signature[closed][e.index],
      );
      const weak = low.curve.at(-1).radius;
      check(Math.max(...distinguish.map((e) => e.low)) === weak, "临界测点未通过复核。");
      critical = {
        low: weak,
        high: high.curve.at(-1).radius,
        open,
        closed,
        index,
        alternatives: distinguish.length,
      };
    }
    return {
      mode,
      all,
      edges,
      curve: low.curve,
      possible: high.curve,
      groups: low.groups,
      separated: low.separated,
      critical,
    };
  }
  function status(plan, r) {
    const measure = (curve) =>
      curve.filter((e) => e.radius >= r).at(-1) ?? { count: 1, separated: 0 };
    const low = measure(plan.curve),
      high = measure(plan.possible);
    const allowed = plan.edges.filter((e) => e.low >= r).map((e) => e.index);
    return { required: r, allowed, count: low.count, separated: low.separated, upper: high.count };
  }
  function route(model, plan, r, rows = [], fault = null) {
    const e = P.create(model);
    check(fault === null || model.matrix.hypotheses.includes(fault), "模拟故障不在所选网络中。");
    const valid = status(plan, r),
      permitted = new Set(valid.allowed);
    check(Array.isArray(rows) && rows.length <= 100, "本页最多记录 100 笔。");
    for (const row of rows) {
      check(
        row &&
          permitted.has(e.pairIndex(row.pair)) &&
          ["closed", "open", "skip"].includes(row.value),
        "读数包含不可测的焊盘对或不支持的值。",
      );
      if (fault !== null && row.value !== "skip")
        check(e.valueAt(fault, row.pair) === row.value, "模拟读数与故障不符。");
    }
    const a = e.analyze(rows, [], false, permitted);
    const index = a.next ? e.pairIndex(a.next.pair) : null;
    check(index === null || permitted.has(index), "所选落点未达到本次要求。");
    check(rows.length || a.reachable.length === valid.count, "可测分组与测量引擎不符。");
    return {
      rows,
      fault,
      index,
      next: a.next,
      state: a.state,
      remaining: a.remaining,
      conflict: a.conflict,
      reachable: a.reachable,
      outcome: index === null || fault === null ? null : e.valueAt(fault, a.next.pair),
    };
  }
  // Keep the previous readings only on an unchanged net, face policy and
  // offset. Decreasing the required radius preserves every earlier position.
  // Look for a split of the remaining hypotheses, not of the entire network.
  function supplement(model, plan, config, current) {
    const { rows, next, remaining } = current;
    if (
      next ||
      remaining.length < 2 ||
      !rows.length ||
      rows.length >= 100 ||
      rows.some((row) => row.value === "skip")
    )
      return null;
    const { signature } = model.matrix;
    const first = signature[remaining[0]];
    let capacity = 0;
    for (const { index, low } of plan.edges)
      if (low > capacity && remaining.some((k) => signature[k][index] !== first[index]))
        capacity = low;
    // Use a familiar preset when it fits. Otherwise give the integer limit.
    const limit = Math.floor((capacity - reserve - config.offset * 1000) / 500);
    if (limit < 1 || limit >= config.diameter) return null;
    const diameter = presets.filter((d) => d <= limit).at(-1) ?? limit;
    const r = radius(diameter, config.offset);
    const after = route(model, plan, r, rows, config.fault);
    check(after.next && after.remaining.length === remaining.length, "补测前的记录未能复核。");
    return {
      diameter,
      index: after.index,
      pair: after.next.pair,
      open: after.next.open,
      closed: after.next.closed,
    };
  }
  return { radius, pairs, profile, status, route, supplement, modes, reserve, presets };
})();
if (typeof module !== "undefined" && module.exports) module.exports = ContactPlan;
