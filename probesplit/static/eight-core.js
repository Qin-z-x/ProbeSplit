/* Eight isolation checks on a public 555 fixture. A vector encodes which
   chosen net pairs change state. No synthetic event is a measured board. */
const EightChecks = (() => {
  "use strict";
  const D = typeof module === "undefined" ? FabGap : require("./fab-gap.js");
  const G = typeof module === "undefined" ? FabGeometry : require("./fab-geometry.js");
  const C = typeof module === "undefined" ? FabCompare : require("./fab-compare.js");
  const LIMIT = 8;
  const conditions = [
    { key: "base", kind: "all", width: 0.06, title: "铜边 60 µm" },
    { key: "thin", kind: "all", width: 0.04, title: "铜边 40 µm" },
    { key: "wide", kind: "all", width: 0.12, title: "铜边 120 µm" },
    { key: "pads", kind: "pads", width: 0.06, title: "焊盘 60 µm" },
    { key: "ideal", kind: null, width: null, title: "只合并两网" },
  ];
  function check(truth, msg = "复算数据不完整。") {
    if (!truth) throw Error(msg);
  }
  const bits = (n) => {
    check(typeof n === "bigint" && n >= 0n);
    let total = 0;
    while (n) {
      n &= n - 1n;
      total++;
    }
    return total;
  };
  function columns(events, n) {
    const masks = Array(n).fill(0n);
    for (const [i, ev] of events.entries()) {
      if (!ev.affected) continue;
      const bit = 1n << BigInt(i);
      for (const id of ev.affected) {
        check(Number.isSafeInteger(id) && id >= 0 && id < n);
        masks[id] |= bit;
      }
    }
    return masks;
  }
  function greedy(masks, k) {
    // Specify ties before looking at any of the variants.
    const ranked = masks
      .map((m, i) => ({ m, i, count: bits(m) }))
      .sort((a, b) => b.count - a.count || a.i - b.i);
    const chosen = [];
    let seen = 0n;
    while (chosen.length < k) {
      let best = 0,
        slot = null;
      for (const r of ranked) {
        const score = bits(r.m & ~seen);
        if (score > best) {
          best = score;
          slot = r;
        }
      }
      if (!slot) break;
      seen |= slot.m;
      chosen.push(slot.i);
    }
    return chosen;
  }
  function optimize(masks, k) {
    check(Number.isSafeInteger(k) && k >= 0 && k <= LIMIT && k <= masks.length);
    let chosen = greedy(masks, k);
    let best = bits(chosen.reduce((v, i) => v | masks[i], 0n)),
      visited = 0;
    const entries = masks.map((m, i) => ({ m, i, g: bits(m) }));
    function visit(choices, left, score, path) {
      visited++;
      check(visited <= 150000, "搜索预算用尽，未验证上限。");
      if (score > best) {
        best = score;
        chosen = path;
      }
      if (left <= 0 || !choices.length) return;
      // At a node, discard a remaining set contained in one already kept.
      // Valid for a single maximum-coverage value, not for counting optima.
      const queue = [];
      for (const e of choices.sort((a, b) => b.g - a.g || a.i - b.i)) {
        if (e.g && !queue.some((u) => (e.m | u.m) === u.m)) queue.push(e);
      }
      for (const [j, q] of queue.entries()) {
        let bound = score;
        for (let v = j; v < Math.min(queue.length, j + left); v++) bound += queue[v].g;
        if (bound <= best) return;
        const rest = queue.slice(j + 1).map((o) => {
          const m = o.m & ~q.m;
          return { m, i: o.i, g: bits(m) };
        });
        visit(rest, left - 1, score + q.g, path.concat(q.i));
      }
    }
    visit(entries, k, 0, []);
    return { budget: k, maximum: best, chosen, visited };
  }
  function validate(items, n) {
    check(
      Array.isArray(items) &&
        items.length <= LIMIT &&
        new Set(items).size === items.length &&
        Array.from(items).every((i) => Number.isInteger(i) && i >= 0 && i < n),
      "请用至多八个不同的网对。",
    );
  }
  function score(events, n, selected) {
    validate(selected, n);
    let stable = 0,
      detected = 0,
      simple = 0,
      unique = 0;
    const counts = new Map();
    const signature = events.map((e) => {
      if (!e.affected) return null;
      stable++;
      const code = selected.reduce((v, id, i) => (e.affected.includes(id) ? v | (1 << i) : v), 0);
      if (code) {
        detected++;
        if (e.affected.length === 1) simple++;
        counts.set(code, (counts.get(code) || 0) + 1);
      }
      return code;
    });
    for (const amount of counts.values()) if (amount === 1) unique++;
    return { stable, detected, simple, patterns: counts.size, unique, signature };
  }
  function diff(base, next) {
    check(base.signature.length === next.signature.length);
    const gained = [],
      lost = [];
    for (const [i, state] of base.signature.entries()) {
      const after = next.signature[i];
      check((state === null) === (after === null));
      if (!state && after) gained.push(i);
      if (state && !after) lost.push(i);
    }
    return { gained, lost };
  }
  function swap(items, slot, id, n) {
    validate(items, n);
    check(Number.isInteger(slot) && slot >= 0 && slot < items.length);
    const next = items.map((v, i) => (i === slot ? id : v));
    validate(next, n);
    return next;
  }
  function replacements(masks, selected, slot) {
    validate(selected, masks.length);
    check(Number.isInteger(slot) && slot >= 0 && slot < selected.length);
    const others = selected.filter((_, i) => i !== slot);
    const fixed = others.reduce((m, i) => m | masks[i], 0n);
    return masks.map((m, i) => (others.includes(i) ? null : bits(fixed | m)));
  }

  // A ninth reading is a follow-up question, never part of the score.
  // A clean board is also consistent with an all-zero signature.
  function followup(events, sequence, signature, index) {
    check(
      events.length === signature.length &&
        Number.isInteger(index) &&
        index >= 0 &&
        index < events.length,
    );
    const code = signature[index];
    if (code === null) return null;
    const same = [];
    const counts = new Uint16Array(sequence.length);
    for (let i = 0; i < signature.length; i++) {
      if (signature[i] !== code) continue;
      same.push(i);
      for (const id of events[i].affected) counts[id]++;
    }
    const clean = code === 0;
    const size = same.length + Number(clean);
    let best = 0,
      pair = null;
    for (const id of sequence) {
      const gain = Math.min(counts[id], size - counts[id]);
      if (gain > best) {
        pair = id;
        best = gain;
      }
    }
    const connected = [],
      open = [];
    if (pair !== null) {
      for (const i of same) (events[i].affected.includes(pair) ? connected : open).push(i);
    }
    return { same, clean, size, pair, connected, open };
  }

  // Only display numbers on this public fixture are permitted in a replay URL.
  // They never identify an uploaded file or include free text from a visitor.
  function replayKey(sequence, key, index, items) {
    validate(items, sequence.length);
    check(
      items.length === LIMIT &&
        conditions.some((c) => c.key === key) &&
        Number.isInteger(index) &&
        index >= 0 &&
        index < sequence.length,
    );
    return (
      "#" + key + "-" + (index + 1) + "-" + items.map((id) => sequence.indexOf(id) + 1).join(".")
    );
  }
  function decode(sequence, hash) {
    if (typeof hash !== "string" || hash.length > 60) return null;
    const m = /^#([a-z]+)-([1-9]\d{0,2})-([1-9]\d{0,2}(?:\.[1-9]\d{0,2}){7})$/u.exec(hash);
    if (!m || !conditions.some((c) => c.key === m[1])) return null;
    const items = m[3].split(".").map((x) => sequence[Number(x) - 1]);
    if (
      items.includes(undefined) ||
      new Set(items).size !== LIMIT ||
      Number(m[2]) > sequence.length
    )
      return null;
    return { condition: m[1], index: Number(m[2]) - 1, items };
  }
  function experiments(board, plan, sequence, condition) {
    const { kind, width } = condition;
    return sequence.map((id, index) => {
      const pair = plan.rows[id];
      const input = { id, rank: index + 1 };
      if (!kind) {
        const { a, b } = pair;
        return {
          ...input,
          touched: [a, b],
          affected: [id],
          different: plan.nets[a].pins.length * plan.nets[b].pins.length,
        };
      }
      check(pair[kind]);
      try {
        return { ...input, ...D.stroke(board, plan, pair, kind, width) };
      } catch (e) {
        if (!G.isUncertain(e)) throw e;
        return { ...input, uncertain: true };
      }
    });
  }
  async function study(raw, progress = () => {}) {
    const board = await C.solve(raw);
    const plan = D.measure(board);
    // Keep this experiment constrained to the bundled public 555 fixture.
    check(board.pins.length === 60 && plan.nets.length === 15 && plan.rows.length === 105);
    const sequence = D.ranked(plan, "all").map((r) => r.id);
    const pads = D.ranked(plan, "pads").map((r) => r.id);
    const n = plan.rows.length;
    check(sequence.length === n && pads.length === n);
    const base = experiments(board, plan, sequence, conditions[0]);
    const masks = columns(base, n);
    const curve = Array.from({ length: LIMIT + 1 }, (_, i) => optimize(masks, i));
    const fixed = greedy(masks, LIMIT);
    check(fixed.length === LIMIT);
    check(
      curve.every((r, k) => score(base, n, fixed.slice(0, k)).detected === r.maximum),
      "这份样板的前缀未达到上限，不能继续展示。",
    );
    const preset = { all: sequence.slice(0, LIMIT), pads: pads.slice(0, LIMIT), fixed };
    const runs = { base };
    progress(1);
    for (const [index, config] of conditions.entries()) {
      if (index === 0) continue;
      runs[config.key] = experiments(board, plan, sequence, config);
      progress(index + 1);
    }
    return { board, plan, sequence, preset, curve, runs };
  }
  return {
    conditions,
    LIMIT,
    columns,
    greedy,
    optimize,
    validate,
    score,
    diff,
    swap,
    replacements,
    followup,
    replayKey,
    decode,
    study,
  };
})();
if (typeof module !== "undefined" && module.exports) module.exports = EightChecks;
