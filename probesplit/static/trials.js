/* The public examples and the no-install Node check follow the same live policy. */
const ProbeTrials = (() => {
  "use strict";
  const catalog = {
    bat: { net: "BAT", index: 0, title: "主干还是过孔", project: "Pulse555B" },
    star: { net: "STAR", index: 2, title: "定位断开的支路", project: "SplitLab" },
    loop: { net: "LOOP", index: 3, title: "导通能排除断线吗", project: "SplitLab" },
  };
  function run(data, solver, key, rows = [], revised = false) {
    if (!Object.hasOwn(catalog, key) || (revised && key !== "bat")) throw Error("未知案例或版本");
    const spec = catalog[key],
      index = revised ? 1 : spec.index,
      model = data.cases[index];
    if (model.net !== spec.net || model.matrix.terminals.includes("@PS1") !== revised)
      throw Error("样板和测点版本不一致");
    const engine = solver.create(model, data.exact);
    const result = engine.analyze(rows);
    // LOOP has no informative probe. Offer its sole pair to demonstrate why.
    const pair =
      result.next?.pair ?? (key === "loop" && !rows.length ? model.matrix.tests[0] : null);
    const branches = pair ? engine.split(result.remaining, pair) : null;
    const sample =
      pair && result.remaining.includes(model.truth) ? engine.valueAt(model.truth, pair) : null;
    // Alongside the single cut model, test one consistently missed pad on an intact net.
    // Require at least one "open" so an untouched terminal cannot become a false warning.
    const contacts = rows.some((row) => row.value === "open")
      ? model.matrix.terminals.filter((pin) =>
          rows.every((row) => (row.value === "open") === row.pair.includes(pin)),
        )
      : [];
    // A missed pad is an alternative physical cause, not a contradiction in the copper model.
    const badge =
      pair || !rows.length
        ? ""
        : result.state === "conflict"
          ? "读数冲突"
          : result.state === "unique"
            ? contacts.length
              ? "模型内唯一 · 请复测接触"
              : "模型内唯一"
            : "无法区分";
    // Re-use exactly the displayed readings, on the same design but one more possible cut.
    let boundary = null;
    if (revised && result.state === "unique" && result.remaining[0] === "V") {
      const wide = data.cases[6];
      if (
        wide.net !== spec.net ||
        wide.board !== model.board ||
        wide.matrix.signature.T2 !== model.matrix.signature.V ||
        wide.matrix.signature.V !== model.matrix.signature.V ||
        JSON.stringify(wide.matrix.tests) !== JSON.stringify(model.matrix.tests)
      )
        throw Error("反例板与加点版不匹配");
      boundary = { model: wide, result: solver.create(wide, data.exact).analyze(rows) };
    }
    return { spec, model, index, result, pair, branches, sample, contacts, badge, boundary };
  }
  // Only these five chapters can initialize a public example. No URL supplies a
  // measurement, candidate or board. Replay the actual policy on the original
  // layout, then carry the two original measurements to the revision.
  const chapters = new Map([
    ["demo-star", ["star", 1]],
    ["demo-pairs", ["bat", 2]],
    ["demo-ps1", ["bat", 2]],
    ["demo-t2", ["bat", 2]],
    ["demo-loop", ["loop", 1]],
  ]);
  function lesson(data, solver, route) {
    if (!chapters.has(route)) return null;
    const [key, count] = chapters.get(route);
    const rows = [];
    function take(revised = false, flip = false) {
      const { pair, sample } = run(data, solver, key, rows, revised);
      if (!pair || !sample) throw Error("演示无法从样板重建");
      const value = flip ? (sample === "open" ? "closed" : "open") : sample;
      rows.push({ pair: [...pair], value });
    }
    for (let i = 0; i < count; i++) take();
    if (route === "demo-t2") take(true, true);
    const revised = route === "demo-ps1" || route === "demo-t2";
    return { key, rows, revised };
  }
  function label(model, key) {
    return key === "OK" ? "无开路" : model.aliases[key] || key;
  }
  return { catalog, run, lesson, label };
})();
if (typeof module !== "undefined") module.exports = ProbeTrials;
