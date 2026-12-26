/* Offline policy. Inputs are only observable columns, history and access rules.
   The hidden fault used in a training run is never passed to recommend(). */
const ProbeEngine = (() => {
  "use strict";
  const bit = (n) => 1n << BigInt(n);
  function count(mask) {
    let n = 0;
    while (mask) {
      mask &= mask - 1n;
      n++;
    }
    return n;
  }
  function partition(bits, columns) {
    let groups = bits ? [bits] : [];
    for (const col of columns) {
      const next = [];
      for (const g of groups) {
        const no = g & col;
        const yes = g ^ no;
        if (yes) next.push(yes);
        if (no) next.push(no);
      }
      groups = next;
    }
    return groups.sort((a, b) => ((a & -a) < (b & -b) ? -1 : 1));
  }
  function recommend(bits, available, exact) {
    const effective = new Map();
    for (const [idx, mask] of available) {
      const left = mask & bits,
        right = bits ^ left;
      if (!left || !right) continue;
      const key = left < right ? left : right;
      if (!effective.has(key)) effective.set(key, idx);
    }
    if (!effective.size) return null;
    const classes = partition(bits, effective.keys());
    if (classes.length > exact) {
      let diff = Infinity,
        imbalance = Infinity,
        picked;
      for (const [mask, idx] of effective) {
        const n = classes.filter((g) => g & mask).length;
        const d = Math.abs(classes.length - 2 * n);
        const h = Math.abs(count(bits) - 2 * count(mask));
        if (d < diff || (d === diff && h < imbalance)) {
          picked = idx;
          diff = d;
          imbalance = h;
        }
      }
      return { idx: picked, policy: "balanced", worst: null };
    }
    const memo = new Map();
    function solve(subset) {
      if (memo.has(subset)) return memo.get(subset);
      let best = null;
      const seen = new Set();
      for (const [mask, idx] of effective) {
        const left = mask & subset,
          right = subset ^ left;
        const key = left < right ? left : right;
        if (!key || seen.has(key)) continue;
        seen.add(key);
        const a = solve(left),
          b = solve(right);
        const worst = 1 + Math.max(a.worst, b.worst);
        const cost = count(subset) + a.cost + b.cost;
        if (!best || worst < best.worst || (worst === best.worst && cost < best.cost)) {
          best = { idx, worst, cost };
        }
      }
      best ??= { worst: 0, cost: 0 };
      memo.set(subset, best);
      return best;
    }
    const { idx, worst } = solve(bits);
    return { idx, policy: "minimax", worst };
  }

  function create(model, exact = 12) {
    const { hypotheses: keys, signature, terminals, tests } = model.matrix;
    const columns = tests.map((_, i) =>
      keys.reduce((out, key, j) => (signature[key][i] === "0" ? out | bit(j) : out), 0n),
    );
    const all = bit(keys.length) - 1n;
    const names = (mask) => keys.filter((_, i) => mask & bit(i));
    function pairIndex(pair) {
      if (!Array.isArray(pair) || pair.length !== 2) throw Error("测量对格式错误");
      const i = tests.findIndex(
        ([a, b]) => (a === pair[0] && b === pair[1]) || (a === pair[1] && b === pair[0]),
      );
      if (i < 0) throw Error("需要同网的两个不同可测焊盘");
      return i;
    }
    function valueAt(key, pair) {
      if (!keys.includes(key)) throw Error("未找到该假设");
      return signature[key][pairIndex(pair)] === "1" ? "closed" : "open";
    }
    function split(remaining, pair) {
      const i = pairIndex(pair);
      const closed = remaining.filter((key) => signature[key][i] === "1");
      return { closed, open: remaining.filter((key) => signature[key][i] === "0") };
    }
    function analyze(rows = [], blocked = []) {
      if (!Array.isArray(blocked) || blocked.some((k) => !terminals.includes(k))) {
        throw Error("禁测列表有未知测点");
      }
      if (!Array.isArray(rows) || rows.length > 512) throw Error("最多 512 条读数");
      let bits = all;
      const equations = [],
        skipped = new Set(),
        history = [];
      rows.forEach((row, n) => {
        const value = row?.value;
        const idx = pairIndex(row?.pair);
        if (value === "skip") skipped.add(idx);
        else {
          if (value !== "open" && value !== "closed") throw Error("读数只能是通、断或跳过");
          const allowed = value === "open" ? columns[idx] : all ^ columns[idx];
          equations.push({ n: n + 1, allowed });
          bits &= allowed;
        }
        history.push({ pair: tests[idx], value, remaining: count(bits) });
      });
      const available = new Map();
      tests.forEach((pair, i) => {
        if (!skipped.has(i) && !pair.some((x) => blocked.includes(x))) available.set(i, columns[i]);
      });
      const groups = partition(bits, columns).map(names);
      const reachable = partition(bits, available.values()).map(names);
      const remaining = names(bits);
      const choice = recommend(bits, available, exact);
      let state,
        next = null,
        conflict = [];
      if (!bits) {
        state = "conflict";
        let core = [...equations];
        for (const item of [...equations].reverse()) {
          const rest = core.filter((x) => x !== item);
          if (!rest.reduce((m, x) => m & x.allowed, all)) core = rest;
        }
        conflict = core.map((x) => x.n);
      } else if (choice) {
        state = "continue";
        const pair = tests[choice.idx];
        next = { pair, ...split(remaining, pair), policy: choice.policy, worst: choice.worst };
      } else if (remaining.length === 1) state = "unique";
      else if (groups.length === 1) state = "indistinguishable";
      else state = "blocked";
      return { state, history, remaining, conflict, groups, reachable, next };
    }
    function parse(log) {
      if (log?.schema !== "probesplit.log/1" || log?.model !== model.model || log?.net !== model.net) {
        throw Error("记录与板卡、端点顺序或故障清单不符");
      }
      if (!Array.isArray(log.readings) || !Array.isArray(log.blocked)) throw Error("记录格式错误");
      const result = analyze(log.readings, log.blocked);
      return {
        blocked: [...new Set(log.blocked)],
        rows: result.history.map(({ pair, value }, i) => {
          const row = log.readings[i];
          if (row.source !== undefined && !["simulation", "manual", "import"].includes(row.source))
            throw Error("未知读数来源");
          const source = row.source === "simulation" ? "simulation" : "import";
          return { pair, value, source };
        }),
      };
    }
    return { analyze, split, valueAt, parse, pairIndex };
  }
  return { create };
})();
if (typeof module !== "undefined") module.exports = ProbeEngine;
