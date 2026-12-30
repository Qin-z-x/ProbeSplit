/* Exhaustive strategies for small tables. Input consists of measured pairs only. */
const BlindStrategy = (() => {
  "use strict";
  const Lab = typeof module === "undefined" ? BlindBench : require("./bench.js");
  const split = (table, keys, p, b) => keys.filter((k) => table[k].read[p] === b);
  function groups(table, keys, tests) {
    const bins = new Map();
    for (const k of keys) {
      const code = tests.map((p) => table[k].read[p]).join("");
      if (!bins.has(code)) bins.set(code, []);
      bins.get(code).push(k);
    }
    return Array.from(bins.values());
  }
  // Evaluate binary decision trees at a given remaining depth, then tighten it.
  function plan(table, keys, tests) {
    const memo = new Map();
    const solve = (left, d) => {
      const id = left.join("/") + "-" + d;
      if (memo.has(id)) return memo.get(id);
      const classes = groups(table, left, tests).length;
      if (classes === 1) return { left, worst: 0, sum: 0, across: 0 };
      if (classes > 2 ** d) return null;
      let best = null;
      for (const pair of tests) {
        const zero = split(table, left, pair, 0);
        if (!zero.length || zero.length === left.length) continue;
        const a = solve(zero, d - 1);
        if (!a) continue;
        const b = solve(split(table, left, pair, 1), d - 1);
        if (!b) continue;
        const sum = left.length + a.sum + b.sum;
        const across = (Lab.across(pair) ? left.length : 0) + a.across + b.across;
        if (
          !best ||
          sum < best.sum ||
          (sum === best.sum &&
            (across < best.across || (across === best.across && pair < best.pair)))
        ) {
          best = { left, pair, worst: 1 + Math.max(a.worst, b.worst), sum, across, 0: a, 1: b };
        }
      }
      memo.set(id, best);
      return best;
    };
    for (let d = 0; d < keys.length; d++) {
      const solution = solve(keys, d);
      if (solution) return solution;
    }
    throw Error("无有效的候选分组。");
  }
  function fixed(table, keys, tests, distance = 1) {
    if (![1, 2, 3].includes(distance)) throw Error("测量约束无效。");
    const representatives = groups(table, keys, tests).map((g) => g[0]);
    const differences = Lab.pairs(representatives);
    if (!differences.length) return [];
    // Each candidate is a vector of comparisons. At most six distinct groups.
    const masks = new Map(
      tests.map((p) => [
        p,
        differences.reduce(
          (m, [a, b], i) => (table[a].read[p] === table[b].read[p] ? m : m | (1 << i)),
          0,
        ),
      ]),
    );
    const useful = tests.filter((p) => masks.get(p)).sort();
    const target = (1 << differences.length) - 1;
    let best = null;
    const chosen = [];
    function search(start, remaining, one, two, three, across) {
      if (best && best.across < across) return;
      if (!remaining) {
        if ([0, one, two, three][distance] !== target) return;
        const pads = new Set(chosen.join("")).size;
        if (!best || best.across > across || (best.across === across && best.pads > pads)) {
          best = { across, pads, batch: [...chosen] };
        }
        return;
      }
      for (let i = start; i <= useful.length - remaining; i++) {
        const p = useful[i],
          hit = masks.get(p);
        chosen.push(p);
        search(
          i + 1,
          remaining - 1,
          one | hit,
          two | (one & hit),
          three | (two & hit),
          across + Number(Lab.across(p)),
        );
        chosen.pop();
      }
    }
    for (
      let n = Math.ceil(Math.log2(representatives.length)) + distance - 1;
      n <= useful.length;
      n++
    ) {
      search(0, n, 0, 0, 0, 0);
      if (best) return best.batch;
    }
    return null;
  }
  function interpret(table, keys, batch, observed, allow = 0) {
    if (
      !Array.isArray(batch) ||
      !Array.isArray(observed) ||
      batch.length !== observed.length ||
      !observed.every((b) => b === 0 || b === 1) ||
      new Set(batch).size !== batch.length ||
      !batch.every((p) => Object.hasOwn(table[keys[0]].read, p)) ||
      ![0, 1].includes(allow)
    ) {
      throw Error("读数不完整或超出当前板的可测范围。");
    }
    return keys.filter(
      (key) =>
        batch.reduce((n, p, i) => n + Number(observed[i] !== table[key].read[p]), 0) <= allow,
    );
  }
  // Post-hoc evidence only. The selected answer and the unseen readings are
  // deliberately absent from this interface. Keep the observed order for replay.
  function sufficient(table, keys, log) {
    if (!keys.length || keys.length > 6) throw Error("只支持本次试验的一至六种条件。");
    const batch = log.map((r) => r.pair),
      bits = log.map((r) => r.bit);
    const left = interpret(table, keys, batch, bits);
    if (!left.length) throw Error("已有记录矛盾，无法用它说明结论。");
    const better = (a, b) => {
      if (!b) return true;
      if (a.steps.length !== b.steps.length) return a.steps.length < b.steps.length;
      if (a.across !== b.across) return a.across < b.across;
      for (let i = 0; i < a.steps.length; i++) {
        if (a.steps[i] !== b.steps[i]) return a.steps[i] < b.steps[i];
      }
      return false;
    };
    const states = new Map([[0, { steps: [], across: 0 }]]);
    let excluded = 0;
    for (const [i, r] of log.entries()) {
      const cut = keys.reduce(
        (mask, k, j) => mask | ((table[k].read[r.pair] !== r.bit ? 1 : 0) << j),
        0,
      );
      excluded |= cut;
      if (!cut) continue;
      for (const [old, best] of Array.from(states)) {
        const next = old | cut;
        if (next === old) continue;
        const option = {
          steps: [...best.steps, i],
          across: best.across + Number(Lab.across(r.pair)),
        };
        if (better(option, states.get(next))) states.set(next, option);
      }
    }
    const { steps, across } = states.get(excluded);
    const retained = steps.map((i) => log[i]);
    const evidence = steps.map((index, j) => {
      const others = retained.filter((_, s) => s !== j);
      const returns = interpret(
        table,
        keys,
        others.map((r) => r.pair),
        others.map((r) => r.bit),
      ).filter((k) => !left.includes(k));
      if (!returns.length) throw Error("删行复核没有找到反例。");
      return { index, pair: batch[index], bit: bits[index], returns };
    });
    return { left, evidence, across };
  }
  return { groups, plan, fixed, interpret, sufficient };
})();
if (typeof module !== "undefined" && module.exports) module.exports = BlindStrategy;
