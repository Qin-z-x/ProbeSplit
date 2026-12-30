/* Could the same observations have come from an intact board with one
   persistently missing contact? Keep this separate from copper diagnosis.
   A pose identifies a pair AND both access faces. */
const TouchReview = (() => {
  "use strict";
  const P = typeof module === "undefined" ? ContactPlan : require("./contact-plan.js");
  const check = (condition, message) => {
    if (!condition) throw Error(message);
  };
  const equal = (a, b) => Array.isArray(a) && a.length === 2 && a[0] === b[0] && a[1] === b[1];
  function missed(loss, pose) {
    const i = pose.pair.indexOf(loss.terminal);
    return i !== -1 && (loss.face === null || loss.face === pose.faces[i]);
  }
  function losses(sites, first) {
    // Any single bad contact has to be on one end of the first open reading.
    // If the pad has just one face, don't count the same explanation twice.
    return first.pair.flatMap((terminal, i) => {
      const pad = sites.find((p) => p.name === terminal);
      check(pad, "缺少复核所需的焊盘。");
      const all = { terminal, face: null };
      if (new Set(pad.faces.map((p) => p.face)).size < 2) return [all];
      return [all, { terminal, face: first.faces[i] }];
    });
  }
  function observations(mx, plan, config, rows, controls) {
    const edges = new Map(plan.edges.map((edge) => [edge.index, edge]));
    const blocked = new Set();
    const readings = [];
    function add(edge, pose, row) {
      check(pose && pose.low >= P.radius(row.diameter, config.offset), "该面放不下本次接触圆。");
      check(row.diameter >= config.diameter, "旧记录的接触直径小于当前直径。");
      check(!blocked.has(edge.index), "不能使用已经跳过的测量对。");
      if (row.value === "skip") {
        blocked.add(edge.index);
        return;
      }
      check(["open", "closed"].includes(row.value), "复核读数仅限通或断。");
      if (config.fault !== null) {
        const expect = mx.signature[config.fault][edge.index] === "0" ? "open" : "closed";
        check(row.value === expect, "模拟复核结果与指定故障不符。");
      }
      readings.push({ index: edge.index, pair: edge.pair, faces: pose.faces, value: row.value });
    }
    for (const row of rows) {
      const edge = plan.edges.find((entry) => equal(row.pair, entry.pair));
      check(edge, "复核时找不到原测量对。");
      add(edge, edge.poses[0], row);
    }
    for (const row of controls) {
      const edge = edges.get(row.index);
      check(
        edge && equal(row.pair, edge.pair) && row.diameter === config.diameter,
        "复测条件有变。",
      );
      check(
        !readings.some((r) => r.index === row.index && equal(row.faces, r.faces)),
        "该组接触面已经量过。",
      );
      add(
        edge,
        edge.poses.find((p) => equal(row.faces, p.faces)),
        row,
      );
    }
    return { readings, blocked };
  }
  function usable(plan, required, blocked) {
    const choices = [];
    for (const edge of plan.edges) {
      if (blocked.has(edge.index)) continue;
      for (const p of edge.poses) {
        if (p.low < required) continue;
        choices.push({ index: edge.index, pair: edge.pair, faces: p.faces, low: p.low });
      }
    }
    return choices;
  }
  // Deduplicate indistinguishable hypotheses before choosing tests. At a
  // stopped primary route all remaining copper hypotheses agree at every
  // usable pair. There can be at most four more rows (two ends x two scopes).
  function classes(mx, board, contacts, poses) {
    const grouped = new Map();
    const record = (pattern, loss) => {
      if (!grouped.has(pattern)) grouped.set(pattern, { board: false, loss: [] });
      const group = grouped.get(pattern);
      if (loss === null) group.board = true;
      else group.loss.push(loss);
    };
    if (board.length) {
      const first = mx.signature[board[0]];
      for (const key of board.slice(1)) {
        const row = mx.signature[key];
        check(
          poses.every((p) => row[p.index] === first[p.index]),
          "主流程还有可以区分的焊盘对。",
        );
      }
      record(poses.map((p) => first[p.index]).join(""), null);
    }
    contacts.forEach((c, i) => record(poses.map((p) => (missed(c, p) ? "0" : "1")).join(""), i));
    return [...grouped].map(([pattern, group]) => ({ pattern, group }));
  }
  function subset(groups, mask) {
    const data = { board: false, loss: [] };
    groups.forEach(({ group }, i) => {
      if (!(mask & (1 << i))) return;
      data.board ||= group.board;
      data.loss.push(...group.loss);
    });
    data.loss.sort((a, b) => a - b);
    return data;
  }
  function prefer(p, readings) {
    const prev = readings.find((r) => r.index === p.index && r.value === "open");
    const samePads = prev && p.faces.some((v, i) => v === prev.faces[i]);
    return [samePads ? 0 : 1, -p.low, p.faces[0] === p.faces[1] ? 0 : 1, p.index, ...p.faces];
  }
  function better(x, y) {
    const i = x.findIndex((v, i) => v !== y[i]);
    return i !== -1 && x[i] < y[i];
  }
  // Each binary split reduces the number of groups. Choosing a pose cannot
  // make the same column informative a second time, so only the set of groups
  // is needed as a subproblem. Skipping is a new constraint and replans.
  function strategy(groups, poses, readings) {
    if (groups.length < 2) return { depth: 0, next: null };
    check(groups.length <= 5, "复核分组超出单点假设。");
    const all = (1 << groups.length) - 1,
      choices = new Map();
    poses.forEach((p, j) => {
      let openMask = 0;
      groups.forEach((g, i) => {
        if (g.pattern[j] === "0") openMask |= 1 << i;
      });
      if (!openMask || openMask === all) return;
      const tie = prefer(p, readings);
      const prev = choices.get(openMask);
      if (!prev || better(tie, prev.tie)) choices.set(openMask, { pose: p, tie });
    });
    const memo = new Map();
    function depth(mask) {
      if (!(mask & (mask - 1))) return 0;
      if (memo.has(mask)) return memo.get(mask);
      let worst = Infinity;
      for (const cut of choices.keys()) {
        const open = mask & cut;
        if (!open || open === mask) continue;
        worst = Math.min(worst, 1 + Math.max(depth(open), depth(mask ^ open)));
      }
      check(Number.isFinite(worst), "未能找到区分已有分组的复测对。");
      memo.set(mask, worst);
      return worst;
    }
    let best = null;
    for (const [mask, { pose, tie }] of choices) {
      const cost = [1 + Math.max(depth(mask), depth(all ^ mask)), ...tie];
      if (!best || better(cost, best.cost)) best = { cost, mask, pose };
    }
    check(best, "缺少可核对的复测位置。");
    return {
      depth: best.cost[0],
      next: {
        ...best.pose,
        open: subset(groups, best.mask),
        closed: subset(groups, all ^ best.mask),
      },
    };
  }
  function analyze(model, sites, plan, config, route, controls = []) {
    check(plan.mode === config.mode && config.fault === route.fault, "接触复核配置与读数不符。");
    const rows = route.rows,
      used = rows.length + controls.length;
    check(Array.isArray(controls) && used <= 100, "本页含复测最多记录 100 笔。");
    if (!rows.some((r) => r.value === "open")) {
      check(!controls.length, "已有读数没有断，不能进行此类复测。");
      return null;
    }
    check(!route.next || !controls.length, "请先量完主流程的推荐对。");
    const mx = model.matrix;
    const { readings, blocked } = observations(mx, plan, config, rows, controls);
    const first = readings.find((r) => r.value === "open");
    const contacts = losses(sites, first).filter((c) =>
      readings.every((r) => missed(c, r) === (r.value === "open")),
    );
    const board = route.remaining.filter((key) =>
      controls.every(
        (r) => r.value === "skip" || (mx.signature[key][r.index] === "0") === (r.value === "open"),
      ),
    );
    const data = {
      board,
      contacts,
      controls,
      skipped: blocked.size,
      pending: !!route.next,
      limit: used >= 100,
      groups: [],
      depth: 0,
      next: null,
      pairs: 0,
      poses: 0,
    };
    if (route.next) return data;
    const poses = usable(plan, P.radius(config.diameter, config.offset), blocked);
    const groups = classes(mx, board, contacts, poses);
    const { depth, next } = strategy(groups, poses, readings);
    return {
      ...data,
      pairs: new Set(poses.map((p) => p.index)).size,
      poses: poses.length,
      groups: groups.map((g) => g.group),
      depth,
      next: data.limit ? null : next,
    };
  }
  return { analyze };
})();
if (typeof module !== "undefined" && module.exports) module.exports = TouchReview;
