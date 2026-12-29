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

  // Plan on reachable signature classes. The candidate list is never compressed.
  function recheckPlan(classes, clean, available, uses) {
    const n = classes.length;
    if (n < 2) return null;
    const full = bit(n) - 1n;
    const compact = (mask) =>
      classes.reduce((out, group, i) => (group & mask ? out | bit(i) : out), 0n);
    const fresh = compact(clean);
    const cuts = new Map();
    for (const [idx, mask] of available) {
      const a = compact(mask),
        b = full ^ a,
        cut = a < b ? a : b;
      if (cut && (!cuts.has(cut) || uses[idx] < uses[cuts.get(cut)])) cuts.set(cut, idx);
    }
    const memo = new Map();
    function cost(a, b, mask) {
      return (
        1 +
        Math.max(depth(a & mask, (b & mask) | (a & ~mask)), depth(a & ~mask, (b & ~mask) | (a & mask)))
      );
    }
    function depth(a, b) {
      const alive = a | b;
      if (!(alive & (alive - 1n))) return 0;
      const state = (a << BigInt(n)) | b;
      if (memo.has(state)) return memo.get(state);
      let best = Infinity;
      const seen = new Set();
      for (const col of cuts.keys()) {
        const left = alive & col,
          right = alive ^ left;
        const k = left < right ? left : right;
        if (!k || seen.has(k)) continue;
        seen.add(k);
        best = Math.min(best, cost(a, b, k));
      }
      memo.set(state, best);
      return best;
    }
    const small = n <= 7;
    let best = null;
    for (const [mask, idx] of cuts) {
      const width = small ? cost(fresh, full ^ fresh, mask) : 0;
      const gap = Math.abs(n - 2 * count(mask));
      if (
        !best ||
        width < best.width ||
        (width === best.width && (gap < best.gap || (gap === best.gap && uses[idx] < uses[best.idx])))
      ) {
        best = { idx, width, gap };
      }
    }
    if (!best) throw Error("无法选择复核测点");
    return {
      idx: best.idx,
      worst: small ? best.width : null,
      policy: small ? "recheck-minimax" : "recheck-balanced",
    };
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
    function split(remaining, pair, exactKeys = []) {
      const i = pairIndex(pair);
      const fresh = new Set(exactKeys);
      const closed = remaining.filter((key) => fresh.has(key) || signature[key][i] === "1");
      return { closed, open: remaining.filter((key) => fresh.has(key) || signature[key][i] === "0") };
    }
    // Mirror witness.py. A strict single-edge result has at most two blocks.
    // Directly measured connections are the only positive evidence here.
    function confirmPartition(bits, history, available) {
      const parent = new Map(terminals.map((p, i) => [p, i]));
      const leader = terminals.map((_, i) => i);
      function root(p) {
        let i = parent.get(p);
        while (leader[i] !== i) {
          leader[i] = leader[leader[i]];
          i = leader[i];
        }
        return i;
      }
      function join(a, b) {
        const i = root(a),
          j = root(b);
        if (i === j) return false;
        leader[j] = i;
        return true;
      }
      const direct = new Set(),
        opens = [];
      for (const { pair, value } of history) {
        if (value === "skip") continue;
        direct.add(pair);
        if (value === "closed") join(...pair);
        else opens.push(pair);
      }
      function key(a, b) {
        const i = root(a),
          j = root(b);
        return Math.min(i, j) * terminals.length + Math.max(i, j);
      }
      const negative = new Set(opens.map((p) => key(...p)));
      const known = tests.filter(([a, b]) => root(a) === root(b) || negative.has(key(a, b))).length;
      const blocks = terminals.length ? 1 + Number(columns.some((c) => c & bits)) : 0;
      let needOpen = blocks === 2 && !opens.length;
      const needed = new Set(terminals.map(root)).size - blocks + Number(needOpen);
      const checks = [];
      for (const [i, col] of available) {
        const pair = tests[i];
        if (!(col & bits) && join(...pair)) checks.push({ pair, value: "closed" });
        else if (col & bits && needOpen) {
          checks.push({ pair, value: "open" });
          needOpen = false;
        }
      }
      if (checks.length > needed) throw Error("终端分组与单开路模型不符");
      return {
        total: tests.length,
        direct: direct.size,
        known,
        needed,
        unavailable: needed - checks.length,
        checks,
      };
    }
    function analyze(rows = [], blocked = [], recheck = false, permitted = null) {
      // Restrict future queries only. Preserve past evidence, and retain all
      // columns when deciding whether two hypotheses are indistinguishable.
      if (permitted !== null && !(permitted instanceof Set)) throw Error("测量范围格式错误");
      if (!Array.isArray(blocked) || blocked.some((k) => !terminals.includes(k))) {
        throw Error("禁测列表有未知测点");
      }
      if (!Array.isArray(rows) || rows.length > 512) throw Error("最多 512 条读数");
      let bits = all,
        clean = all,
        spent = 0n;
      const uses = Array(tests.length).fill(0);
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
          uses[idx]++;
          spent = (spent & allowed) | (clean & ~allowed);
          clean &= allowed;
          bits = recheck ? clean | spent : clean;
        }
        history.push({ pair: tests[idx], value, remaining: count(bits) });
      });
      const available = new Map();
      tests.forEach((pair, i) => {
        if (permitted !== null && !permitted.has(i)) return;
        if (!skipped.has(i) && !pair.some((x) => blocked.includes(x))) available.set(i, columns[i]);
      });
      const groups = partition(bits, columns).map(names);
      const classes = partition(bits, available.values());
      const reachable = classes.map(names);
      const remaining = names(bits);
      const choice = recheck
        ? recheckPlan(classes, clean, available, uses)
        : recommend(bits, available, exact);
      const exactKeys = names(clean);
      const exceptions = [];
      if (recheck)
        for (const { n, allowed } of equations) {
          const misses = spent & ~allowed;
          if (misses) exceptions.push({ row: n, hypotheses: names(misses) });
        }
      let state,
        next = null,
        conflict = [];
      if (!bits) {
        state = "conflict";
        let core = [...equations];
        if (!recheck) {
          const impossible = equations.find((x) => !x.allowed);
          if (impossible) core = [impossible];
          else
            for (const [idx, a] of equations.entries()) {
              const opposed = equations.slice(idx + 1).find((b) => !(a.allowed & b.allowed));
              if (opposed) {
                core = [a, opposed];
                break;
              }
            }
        }
        for (const item of [...core].reverse()) {
          const rest = core.filter((x) => x !== item);
          let ok = all,
            near = 0n;
          for (const { allowed } of rest) {
            near = (near & allowed) | (ok & ~allowed);
            ok &= allowed;
            if (!ok && !near) break;
          }
          if (!ok && !(recheck && near)) core = rest;
        }
        conflict = core.map((x) => x.n);
      } else if (choice) {
        state = "continue";
        const pair = tests[choice.idx];
        next = {
          pair,
          ...split(remaining, pair, recheck ? exactKeys : []),
          policy: choice.policy,
          worst: choice.worst,
        };
      } else if (remaining.length === 1) state = "unique";
      else if (groups.length === 1) state = "indistinguishable";
      else state = "blocked";
      return {
        state,
        witness:
          !recheck && (state === "unique" || state === "indistinguishable")
            ? confirmPartition(bits, history, available)
            : null,
        history,
        remaining,
        conflict,
        groups,
        reachable,
        next,
        recheck,
        exact: exactKeys,
        additional: count(spent),
        exceptions,
      };
    }
    function parse(log) {
      const recheck = log?.schema === "probesplit.log/2" && log?.policy === "one-error";
      const ordinary = log?.schema === "probesplit.log/1" && log?.policy === undefined;
      if ((!recheck && !ordinary) || log?.model !== model.model || log?.net !== model.net) {
        throw Error("记录与板卡、端点顺序或故障清单不符");
      }
      if (!Array.isArray(log.readings) || !Array.isArray(log.blocked)) throw Error("记录格式错误");
      const result = analyze(log.readings, log.blocked, recheck);
      return {
        recheck,
        blocked: [...new Set(log.blocked)],
        rows: result.history.map(({ pair, value }, i) => {
          const row = log.readings[i];
          if (row.source !== undefined && !["simulation", "manual", "import"].includes(row.source))
            throw Error("未知读数来源");
          const source = row.source === "simulation" ? "simulation" : "import";
          if (
            row.inverted !== undefined &&
            (typeof row.inverted !== "boolean" ||
              (row.inverted && (source !== "simulation" || value === "skip")))
          )
            throw Error("模拟翻转标识不符");
          return { pair, value, source, ...(row.inverted ? { inverted: true } : {}) };
        }),
      };
    }
    return { analyze, split, valueAt, parse, pairIndex };
  }
  function decodeLog(text) {
    // Validate syntax with the platform parser. Then check object member names
    // before trusting any value. JSON.parse alone silently keeps the final copy.
    const log = JSON.parse(text);
    const nesting = [];
    for (const match of text.matchAll(/"(?:\\.|[^"\\])*"(?:\s*:)?|[{}\[\]]/g)) {
      const s = match[0];
      if (s === "{" || s === "[") {
        if (nesting.length >= 64) throw Error("记录嵌套过深");
        nesting.push(s === "{" ? new Set() : null);
      } else if (s === "}" || s === "]") nesting.pop();
      else if (s.endsWith(":")) {
        const key = JSON.parse(s.slice(0, -1));
        const names = nesting.at(-1);
        if (names.has(key)) throw Error("记录有重复字段，无法判断应使用哪个值");
        names.add(key);
      }
    }
    return log;
  }
  return { create, decodeLog };
})();
if (typeof module !== "undefined") module.exports = ProbeEngine;
