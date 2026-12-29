/* Offline records. Drill holes and wire centres are never offered as test points.
   The decision engine receives columns and past readings but no training answer. */
const ZipOpenSession = (() => {
  "use strict";
  const P = typeof module === "undefined" ? ProbeEngine : require("./engine.js");
  const C = typeof module === "undefined" ? FabCompare : require("./fab-compare.js");
  const G = typeof module === "undefined" ? ZipOpenGeometry : require("./zipopen-geometry.js");
  const FILE = "@comparison";
  const source = (fault) =>
    fault === null ? "entered" : fault === FILE ? "comparison" : "simulation";
  const SCHEMA = "probesplit.zip-open/1";
  const LIMIT = 200;
  const modes = ["both", "same", "top", "bottom"];
  const check = (ok, msg = "记录格式不符。") => {
    if (!ok) throw Error(msg);
  };
  const textEqual = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  const plain = (o, fields) =>
    o !== null &&
    typeof o === "object" &&
    !Array.isArray(o) &&
    Object.keys(o).length === fields.length &&
    fields.every((k) => Object.hasOwn(o, k));
  const pickSide = (p) => (p.kind === "DIP" ? [1, 2] : [p.face]);
  function sides(p, q, mode) {
    check(modes.includes(mode), "未知的测量面限制。");
    let mixed = null;
    for (const i of pickSide(p))
      for (const j of pickSide(q)) {
        if (i !== j) {
          if (mode === "both") mixed = [i, j];
          continue;
        }
        if ((mode === "top" && i !== 1) || (mode === "bottom" && i !== 2)) continue;
        return [i, j];
      }
    return mixed;
  }
  function start(fault = null) {
    return { fault, mode: "both", blocked: [], recheck: false, rows: [] };
  }
  function pairBoard(board, second) {
    const report = C.compare(second, board);
    check(
      !report.report.shorts,
      "待查图出现 " + report.report.shorts + " 对跨网导通。请先查接错或短接，不能用单开路解释。",
    );
    check(!report.renamed, "两份文件网名或分配不同。请先用制版包自查，确认版本关系。");
    const d = report.changes;
    check(
      d.added || d.removed || d.addedHoles || d.removedHoles || report.report.opens,
      "两份铜图与钻孔未见差异。请选一份有变化的副本。",
    );
    return { board: second, changes: d, opens: report.report.opens };
  }
  function create(board, model, partner = null) {
    const e = P.create(model),
      mx = model.matrix;
    const pads = model.pins.map((i) => board.pins[i]);
    check(
      textEqual(
        pads.map((p) => p.label),
        mx.terminals,
      ) && pads.every((p) => p.net === model.net),
      "测点表和所选网络不一致。",
    );
    const index = new Map(mx.terminals.map((s, i) => [s, i]));
    function observation(fault, pair) {
      if (fault !== FILE) return e.valueAt(fault, pair);
      const [i, j] = pair.map((p) => model.pins[index.get(p)]);
      const c = partner.board.classes;
      return c[i] === c[j] ? "closed" : "open";
    }
    // Only this explicit audit sees the entire second file at once.
    // Recommendation runs on 'model' and the observations already recorded.
    function audit() {
      check(partner, "还未选择待查副本。");
      const measured = mx.tests
        .map((p) => (observation(FILE, p) === "closed" ? "1" : "0"))
        .join("");
      const matches = mx.hypotheses.filter((k) => mx.signature[k] === measured);
      const missing = model.candidates
        .filter((c) => c.type === "track")
        .map((c) => {
          const lost = G.lostAlong(partner.board, c);
          const sure = G.lostAlong(partner.board, c, 0.005);
          const possible = G.lostAlong(partner.board, c, -0.005);
          return { key: c.key, at: G.atPoint(partner.board, c), lost, sure, possible };
        });
      return { measured, matches, missing };
    }
    const choices = new Map();
    for (const mode of modes) {
      const tests = mx.tests.map(([p, q]) => sides(pads[index.get(p)], pads[index.get(q)], mode));
      choices.set(mode, tests);
    }
    function checkSettings(s) {
      check(modes.includes(s.mode) && typeof s.recheck === "boolean", "板面或复核策略不符。");
      check(
        s.fault === null ||
          mx.hypotheses.includes(s.fault) ||
          (s.fault === FILE && partner !== null),
        "模拟位置不在当前网络的候选表里。",
      );
      check(
        Array.isArray(s.blocked) &&
          s.blocked.length <= pads.length &&
          s.blocked.every((k) => index.has(k)) &&
          new Set(s.blocked).size === s.blocked.length,
        "禁测列表不符。",
      );
      check(Array.isArray(s.rows) && s.rows.length <= LIMIT, "读数条数不符。");
    }
    function permitted(s) {
      const map = new Map();
      for (const [i, faces] of choices.get(s.mode).entries()) {
        if (faces && !mx.tests[i].some((p) => s.blocked.includes(p))) map.set(i, faces);
      }
      return map;
    }
    function analyze(s) {
      checkSettings(s);
      const poses = permitted(s);
      const result = e.analyze(s.rows, s.blocked, s.recheck, new Set(poses.keys()));
      return { ...result, poses, suggested: result.next ? e.pairIndex(result.next.pair) : null };
    }
    function record(s, id, action, flip = false) {
      checkSettings(s);
      check(s.rows.length < LIMIT, "本轮已有 200 条记录，请导出后开始新一轮。");
      const faces = permitted(s).get(id);
      check(faces, "这对端点当前不可用。");
      check(
        typeof flip === "boolean" && (!flip || action === "measure"),
        "只有模拟读数可以故意记反。",
      );
      const pair = mx.tests[id];
      let value = action;
      if (action === "measure") {
        check(s.fault !== null, "手录模式不能使用模拟读数。");
        value = observation(s.fault, pair);
        if (flip) value = value === "closed" ? "open" : "closed";
      } else if (action !== "skip") {
        check(s.fault === null && ["closed", "open"].includes(action), "模拟与手录请分开记录。");
      }
      const row = { pair, faces, value, flip };
      return { ...s, rows: s.rows.concat(row) };
    }
    // Bind the record to canonical geometry, not to a display name or path.
    // A packaged ZIP can be recompressed without changing the workbench.
    async function fingerprint() {
      if (typeof crypto === "undefined" || !crypto.subtle) return null;
      const data = [
        SCHEMA,
        board.outline,
        board.objects,
        board.holes,
        board.pins,
        board.bridges,
        model.net,
        model.gap,
        model.matrix,
        partner ? [partner.board.objects, partner.board.holes, partner.board.classes] : null,
        model.candidates.map((c) => [c.key, c.face, c.hole, c.at?.map((v) => v.toFixed(7))]),
      ];
      const raw = new TextEncoder().encode(JSON.stringify(data));
      const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", raw));
      return Array.from(hash, (n) => n.toString(16).padStart(2, "0")).join("");
    }
    function output(s, id) {
      checkSettings(s);
      check(
        typeof id === "string" && /^[a-f0-9]{64}$/.test(id),
        "浏览器不支持校验，不能保存可重放记录。",
      );
      return {
        schema: SCHEMA,
        model: id,
        net: model.net,
        origin: source(s.fault),
        session: s,
      };
    }
    function restore(text, id) {
      check(
        typeof text === "string" && text.length > 0 && text.length <= 524288,
        "请使用 512 KiB 以内的 JSON 记录。",
      );
      let doc;
      try {
        doc = P.decodeLog(text);
      } catch {
        throw Error("记录不是有效 JSON，或含有重复字段。");
      }
      check(
        plain(doc, ["schema", "model", "net", "origin", "session"]) &&
          doc.schema === SCHEMA &&
          doc.net === model.net &&
          typeof id === "string" &&
          /^[a-f0-9]{64}$/.test(id) &&
          id === doc.model,
        "记录与当前文件、网络或模型不匹配。请先打开同一份原版并选择相同的网。",
      );
      const s = doc.session;
      check(plain(s, ["fault", "mode", "blocked", "recheck", "rows"]));
      checkSettings(s);
      check(doc.origin === source(s.fault), "记录来源不符。");
      const rows = s.rows.map((r) => {
        check(plain(r, ["pair", "faces", "value", "flip"]));
        const pair = mx.tests[e.pairIndex(r.pair)];
        check(
          textEqual(r.pair, pair) &&
            Array.isArray(r.faces) &&
            r.faces.length === 2 &&
            pair.every((p, i) => pickSide(pads[index.get(p)]).includes(r.faces[i])),
          "端点或板面不符。",
        );
        check(["open", "closed", "skip"].includes(r.value) && typeof r.flip === "boolean");
        check(!r.flip || (s.fault !== null && r.value !== "skip"), "记反标记无效。");
        if (s.fault !== null && r.value !== "skip")
          check(
            (observation(s.fault, pair) !== r.value) === r.flip,
            "记录与重新计算的读数不一致。",
          );
        return { pair, faces: r.faces.slice(), value: r.value, flip: r.flip };
      });
      const replay = { ...s, rows };
      analyze(replay);
      return replay;
    }
    return { analyze, record, fingerprint, output, restore, audit };
  }
  // Enumerate the whole policy (one visit per decision). No hidden fault is
  // passed to analyze(). Teach the price paid to shorten the longest branch.
  function study(board, model, mode = "both") {
    const session = create(board, model);
    const mx = model.matrix;
    const startState = { ...start(), mode };
    const terminal = new Map();
    function branch(s, path) {
      const r = session.analyze(s);
      if (!r.next) {
        check(r.remaining.length && r.reachable.length === 1, "测量分支没有落在一个可辨组中。");
        for (const k of r.remaining) terminal.set(k, { steps: path, size: r.remaining.length });
        return;
      }
      for (const value of ["closed", "open"]) {
        const id = r.suggested;
        branch(session.record(s, id, value), path.concat(id));
      }
    }
    branch(startState, []);
    const enabled = Array.from(session.analyze(startState).poses.keys());
    const rows = mx.hypotheses.map((key) => {
      let left = mx.hypotheses;
      const goal = terminal.get(key);
      const skip = [];
      let ordered = 0;
      for (const i of enabled) {
        if (left.length === goal.size) break;
        ordered++;
        const keep = left.filter((k) => mx.signature[k][i] === mx.signature[key][i]);
        if (keep.length < left.length) skip.push(i);
        left = keep;
      }
      check(left.length === goal.size && left.includes(key), "两种顺序没有到达同一组。");
      return { key, ordered, skip, adaptive: goal.steps };
    });
    const cost = (r) => [r.ordered, r.skip.length, r.adaptive.length];
    const totals = [0, 0, 0],
      worst = [0, 0, 0],
      changes = [0, 0, 0];
    for (const r of rows) {
      const n = cost(r);
      for (let i = 0; i < 3; i++) {
        totals[i] += n[i];
        worst[i] = Math.max(worst[i], n[i]);
      }
      changes[Math.sign(n[2] - n[1]) + 1]++;
    }
    return { rows, totals, worst, changes };
  }
  // On a small board, hold a first reading fixed and try each possible
  // second probe. The regular policy resumes after the forced observation.
  function secondChoices(board, model, first) {
    const mx = model.matrix;
    check(mx.tests.length <= 15 && mx.hypotheses.length <= 32, "逐项比较只用于小网络。");
    check(
      first && !first.flip && ["open", "closed"].includes(first.value),
      "第一笔必须有明确读数。",
    );
    const service = create(board, model);
    const i = service.analyze(start()).suggested;
    check(i !== null && textEqual(mx.tests[i], first.pair), "第一笔不是推荐测点。");
    const s = service.record(start(), i, first.value);
    const root = service.analyze(s);
    check(root.next, "第一笔后已无需比较其他测点。");
    const options = [];
    for (const j of root.poses.keys()) {
      if (j === i) continue;
      const rows = root.remaining.map((k) => {
        let trial = { ...s, fault: k };
        trial = service.record(trial, j, "measure");
        let result = service.analyze(trial);
        while (result.next) {
          trial = service.record(trial, result.suggested, "measure");
          result = service.analyze(trial);
        }
        check(result.remaining.includes(k) && result.groups.length === 1, "顺序改变了可辨范围。");
        return { key: k, steps: trial.rows.length, second: trial.rows[1].value };
      });
      options.push({
        index: j,
        rows,
        worst: Math.max(...rows.map((t) => t.steps)),
        total: rows.reduce((v, t) => v + t.steps, 0),
      });
    }
    return { first: i, recommended: root.suggested, options };
  }
  return { start, create, sides, LIMIT, FILE, pairBoard, study, secondChoices };
})();
if (typeof module !== "undefined" && module.exports) module.exports = ZipOpenSession;
