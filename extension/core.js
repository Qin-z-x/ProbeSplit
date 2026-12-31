/* One live document per window. No filesystem paths, server, store, or HTML in the solver. */
const EditorStudy = (() => {
  "use strict";
  const external = typeof module !== "undefined" && module.exports;
  const G = external ? require("../probesplit/static/contact-geometry.js") : ContactGeometry;
  const T = external ? require("../probesplit/static/zipopen-geometry.js") : ZipOpenGeometry;
  const P = external ? require("../probesplit/static/contact-plan.js") : ContactPlan;
  const R = external ? require("../probesplit/static/contact-review.js") : TouchReview;
  const Z = external ? require("../probesplit/static/fab-zip.js") : FabZip;
  const A = external ? require("../probesplit/static/fab-parse.js") : FabInput;
  const B = external ? require("../probesplit/static/fab-geometry.js") : FabGeometry;
  const I = external ? require("../probesplit/static/ipc-input.js") : IpcInput;
  const Q = external ? require("../probesplit/static/ipc-check.js") : IpcCheck;
  const check = (v, s) => {
    if (!v) throw Error(s);
  };
  // Some native exports vary timestamps and unused apertures. Compare every
  // interpreted feature, not ZIP bytes and not just connectivity.
  function geometryKey({ board: b, masks }) {
    return JSON.stringify([
      b.version,
      b.outline,
      b.objects,
      b.holes,
      b.bridges,
      b.pins,
      b.hasViaList,
      b.fly,
      b.classes,
      b.declared,
      masks,
    ]);
  }
  function create() {
    let source = null,
      geometry = null,
      study = null,
      catalog = null,
      locked = false,
      comparison = null;
    function results(models, settings, rows, controls) {
      const { model, pads, plan } = models;
      const { diameter, offset } = settings;
      const radius = P.radius(diameter, offset);
      const status = P.status(plan, radius);
      const route = P.route(model, plan, radius, rows);
      const review = R.analyze(model, pads, plan, settings, route, controls);
      const next = route.next
        ? plan.edges.find((e) => e.index === route.index).poses[0]
        : review?.next;
      const pair = route.next?.pair ?? review?.next?.pair ?? null;
      const remaining = review?.board ?? route.remaining;
      const contacts = review?.contacts ?? [];
      const targets = pair
        ? pair.map((name, i) => {
            const face = pads
              .find((p) => p.name === name)
              ?.faces.find((f) => f.face === next.faces[i]);
            check(face?.point && face.low >= radius, "落点与当前接触条件不符。");
            return { name, face: face.face, point: face.point, clearance: face.low - radius };
          })
        : [];
      return {
        route,
        review,
        targets,
        remaining,
        contacts,
        radius,
        settings,
        allowed: status.allowed.length,
        tests: model.matrix.tests.length,
        candidates: model.candidates.filter((c) => remaining.includes(c.key)),
        history: rows.concat(controls),
        step: rows.length + controls.length,
      };
    }
    function configure({ net, mode, diameter, offset }) {
      check(source && !locked && P.modes.includes(mode), "板图未就绪或已经改变。");
      const model = T.model(source.board, net);
      const pads = G.contacts(source.board, source.masks, model.pins);
      const plan = P.profile(model.matrix, pads, mode);
      const settings = { mode, diameter, offset, fault: null };
      const models = { model, pads, plan };
      const state = results(models, settings, [], []);
      study = { models, settings, state, rows: [], controls: [] };
      const { objects, holes, outline } = source.board;
      return { catalog, state, pads, net, drawing: { objects, holes, outline } };
    }
    async function read(bytes, mode) {
      const doc =
        mode === "probe"
          ? await G.read(bytes)
          : { board: B.solve(A.parse(await Z.read(bytes)), { includeViaGroups: true }) };
      return doc;
    }
    async function load(bytes, kind) {
      locked = true;
      source = null;
      geometry = null;
      study = null;
      catalog = null;
      comparison = null;
      check(kind === "probe" || kind === "compare", "未识别的操作。");
      source = await read(bytes, kind);
      geometry = geometryKey(source);
      const { board } = source;
      if (kind === "compare") {
        locked = false;
        return { pins: board.pins.length, version: board.version };
      }
      catalog = T.catalog(board).map((t) => ({ name: t.name, count: t.pins.length, stop: t.stop }));
      const selected = catalog.find((t) => !t.stop);
      check(selected, "当前图没有满足条件的布线网络。");
      locked = false;
      return configure({ net: selected.name, mode: "both", diameter: 200, offset: 50 });
    }
    async function revalidate(bytes) {
      check(!locked && source && geometry, "快照已锁定，请重新读取。");
      locked = true;
      const next = await read(bytes, catalog ? "probe" : "compare");
      check(geometryKey(next) === geometry, "当前板的几何或测点已变化，旧结果已锁定。请重新读取。");
      locked = false;
      return true;
    }
    function enter(action, step) {
      check(!locked && study && study.state.step === step, "读数或画布已变化，请核对当前建议。");
      const { models, settings, state } = study;
      const rows = [...study.rows],
        controls = [...study.controls];
      if (action === "undo") {
        check(step > 0, "还没有读数。");
        (controls.length ? controls : rows).pop();
      } else {
        check(
          ["open", "closed", "skip"].includes(action) && step < 100,
          "输入不支持或已满 100 笔。",
        );
        const row = { value: action, diameter: settings.diameter };
        if (state.route.next) rows.push({ ...row, pair: state.route.next.pair });
        else {
          const next = state.review?.next;
          check(next, "已没有可追加的复测。");
          controls.push({ ...row, pair: next.pair, index: next.index, faces: next.faces });
        }
      }
      const result = results(models, settings, rows, controls);
      study = { models, settings, state: result, rows, controls };
      return result;
    }
    function compare(ipc, isolate = false) {
      check(!locked && source && !catalog, "请先读取当前 PCB 的制版图。");
      comparison = null;
      const checkup = Q.compare(source.board, I.parse(ipc), { isolate });
      const { status, diffs, names, partial, viaCheck, isolated, design, board } = checkup;
      const { designCopper, designFly, flyCopper } = diffs;
      const contradictions = [];
      outer: for (let j = 1; j < board.pins.length; j++) {
        for (let i = 0; i < j; i++) {
          const designClosed = design[i] === design[j],
            actual = board.classes[i] === board.classes[j];
          const fly = board.declared[i] === board.declared[j];
          if (designClosed === actual && fly === actual) continue;
          contradictions.push({
            ids: [i, j],
            pair: [board.pins[i].label, board.pins[j].label],
            designClosed,
            actual,
            fly,
          });
          if (contradictions.length === 48) break outer;
        }
      }
      comparison = {
        status,
        designCopper,
        designFly,
        flyCopper,
        contradictions,
        flyWarning: board.fly,
        changed: names.length,
        partial: partial.length,
        viaCheck,
        isolated: isolated.length,
      };
      return comparison;
    }
    function terminals(row = 0) {
      check(!locked && source, "画布已变化，请重新读取。");
      const pins = source.board.pins;
      if (catalog) {
        const targets = study?.state.targets;
        check(targets?.length === 2, "当前没有建议的测量对。");
        return targets.map((t) => {
          const found = pins.filter((p) => p.label === t.name && p.net === study.models.model.net);
          check(found.length === 1, "缺少唯一的焊盘引用。");
          return found[0];
        });
      }
      const ids = comparison?.contradictions[row]?.ids;
      check(ids, "没有可定位的差异对。");
      return ids.map((i) => pins[i]);
    }
    return { load, configure, enter, revalidate, compare, terminals };
  }
  return { create };
})();
if (typeof module !== "undefined") module.exports = EditorStudy;
