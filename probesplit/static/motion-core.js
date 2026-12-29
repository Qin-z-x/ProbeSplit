/* Candidate filtering uses recorded readings only. A simulated answer
   enters through observe(), never through the action selector. */
const ProbeMotion = (() => {
  "use strict";
  const check = (ok, message) => {
    if (!ok) throw new Error(message);
  };
  const sameTip = (x, y) => !!x && !!y && x.name === y.name && x.face === y.face;
  const sameAction = (a, b) =>
    a.test === b.test && a.faces[0] === b.faces[0] && a.faces[1] === b.faces[1];
  function actions(model, p) {
    const labels = model.matrix.terminals;
    const ends = new Map(
      labels.map((label) => {
        const choices = [];
        for (const side of [1, 2]) {
          const spot = model.contacts[label][side];
          if (!spot || p.blocked.includes(label) || spot.radius * 2 < p.min_diameter) continue;
          if ((p.mode === "top" && side !== 1) || (p.mode === "bottom" && side !== 2)) continue;
          choices.push(side);
        }
        return [label, choices];
      }),
    );
    const options = [];
    model.matrix.tests.forEach(([a, b], test) => {
      for (const left of ends.get(a))
        for (const right of ends.get(b)) {
          if (p.mode === "same" && left !== right) continue;
          if (
            p.hold &&
            !((a === p.hold[0] && left === p.hold[1]) || (b === p.hold[0] && right === p.hold[1]))
          )
            continue;
          options.push({ test, faces: [left, right] });
        }
    });
    check(options.length === p.available_poses, "可用落针区计数不同");
    check(new Set(options.map((a) => a.test)).size === p.available_pairs, "测点对计数不同");
    return options;
  }
  function pose(model, act, previous = []) {
    const tips = model.matrix.tests[act.test].map((name, i) => {
      const face = act.faces[i];
      return { name, face, ...model.contacts[name][face] };
    });
    // Interchangeable tips. Never swap the displayed tip that stays down.
    if (sameTip(tips[0], previous[1]) || sameTip(tips[1], previous[0])) tips.reverse();
    for (const [i, t] of tips.entries()) t.kept = sameTip(t, previous[i]);
    return {
      tips,
      landings: tips.filter((t) => !t.kept).length,
      mixed: Number(tips[0].face !== tips[1].face),
    };
  }
  function observe(model, truth, act) {
    check(model.matrix.hypotheses.includes(truth), "未知模拟假设");
    return model.matrix.signature[truth][act.test] === "1" ? "closed" : "open";
  }
  function informative(model, remaining, choices) {
    const first = remaining[0],
      table = model.matrix.signature;
    const split = new Set();
    for (const a of choices) {
      if (remaining.some((id) => table[id][a.test] !== table[first][a.test])) split.add(a.test);
    }
    return choices.filter((a) => split.has(a.test));
  }
  function state(model, p, kind, events, choices = actions(model, p)) {
    const free = kind === "custom";
    let node = free ? null : p.plans[kind].tree;
    let previous = [],
      landings = 0,
      mixed = 0;
    let remaining = [...model.matrix.hypotheses];
    const rows = [];
    for (const row of events) {
      check(
        choices.some((a) => sameAction(a, row)),
        "不可用的测点组合",
      );
      check(free || (node && sameAction(node, row)), "记录与建议顺序不符");
      check(
        ["open", "closed"].includes(row.value) && ["manual", "simulation"].includes(row.source),
        "读数或来源错误",
      );
      const smaller = remaining.filter((id) => observe(model, id, row) === row.value);
      check(smaller.length && smaller.length < remaining.length, "本笔没有有效区分");
      const position = pose(model, row, previous);
      check(position.landings > 0, "试图重复相同读数");
      previous = position.tips;
      landings += position.landings;
      mixed += position.mixed;
      rows.push({ ...row, ...position, count: smaller.length, before: remaining.length });
      remaining = smaller;
      if (!free) node = node[row.value];
    }
    const possible = informative(model, remaining, choices);
    const done = !possible.length;
    if (!free) {
      check(!!node.remaining === done, "停止条件错误");
      if (done)
        check(
          remaining.length === node.remaining.length &&
            remaining.every((name, i) => name === node.remaining[i]),
          "停止候选集合错误",
        );
      else
        check(
          possible.some((a) => sameAction(a, node)),
          "建议的下一笔无法缩小范围",
        );
    }
    const next = done || free ? null : { test: node.test, faces: node.faces };
    return { rows, landings, mixed, previous, possible, remaining, done, next };
  }
  function event(act, value, source) {
    return { test: act.test, faces: [...act.faces], value, source };
  }
  function replay(model, p, kind, truth) {
    const events = [];
    let node = p.plans[kind].tree;
    while (!node.remaining) {
      const v = observe(model, truth, node);
      events.push(event(node, v, "simulation"));
      node = node[v];
      check(events.length <= model.matrix.hypotheses.length, "测量树未收敛");
    }
    return state(model, p, kind, events);
  }
  function log(model, p, events) {
    return {
      schema: "probesplit.log/1",
      model: model.model,
      net: model.net,
      blocked: [...p.blocked],
      readings: events.map((e) => ({
        pair: [...model.matrix.tests[e.test]],
        value: e.value,
        source: e.source,
      })),
    };
  }
  function fromRun(model, steps) {
    return steps.map((s) => {
      const test = model.matrix.tests.findIndex(([a, b]) => s.pair[0] === a && s.pair[1] === b);
      check(test >= 0, "未识别的测点对");
      return event({ test, faces: s.faces }, s.value, s.source);
    });
  }
  return { sameTip, sameAction, actions, pose, observe, state, event, replay, log, fromRun };
})();
if (typeof module !== "undefined" && module.exports) module.exports = ProbeMotion;
