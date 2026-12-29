/* Each worker owns exactly one set of inputs. No file names, paths or URLs.
   Only the worker gets the comparison copper before the explicit reveal. */
(() => {
  "use strict";
  const T = ZipOpenGeometry,
    S = ZipOpenSession,
    C = FabCompare;
  let board, partner, nets, model, app, id, state;
  const check = (condition, message) => {
    if (!condition) throw Error(message);
  };
  const overview = (b) => ({
    objects: b.objects,
    outline: b.outline,
    holes: b.holes,
    pins: b.pins,
    version: b.version,
    fly: b.fly,
  });
  const safe = (e) =>
    e instanceof Error && /[\u4e00-\u9fff]/.test(e.message) && e.message.length < 220
      ? e.message
      : "文件或计算超出本页支持范围，请检查输入。";
  function send(s, extra = {}) {
    const result = app.analyze(s);
    state = s;
    self.postMessage({ type: "state", state: s, result, ...extra });
  }
  async function openNet(net, fault) {
    const next = T.model(board, net);
    const service = S.create(board, next, partner);
    const token = await service.fingerprint().catch(() => null);
    const initial = S.start(fault ?? (partner ? S.FILE : null));
    service.analyze(initial);
    app = service;
    model = next;
    id = token;
    send(initial, { model: next, saveable: !!id });
  }
  async function begin(data) {
    const parse = async (input, label) => {
      try {
        return await C.solve(input);
      } catch (e) {
        throw Error(label + " · " + safe(e));
      }
    };
    board = await parse(data.baseline, "原版");
    nets = T.catalog(board);
    partner = data.second ? S.pairBoard(board, await parse(data.second, "待查副本")) : null;
    const first = data.net || nets.find((n) => !n.stop)?.name;
    check(first, "原版中没有可测试的多端网络。");
    self.postMessage({
      type: "catalog",
      board: overview(board),
      partner: partner ? { version: partner.board.version, fly: partner.board.fly } : null,
      nets: nets.map((n) => ({ name: n.name, count: n.pins.length, stop: n.stop })),
    });
    try {
      await openNet(first, data.fault);
    } catch (e) {
      self.postMessage({ type: "choose", error: safe(e) });
    }
  }
  function run(s) {
    check(s.fault !== null, "手录模式须由使用者给出读数。");
    let r = app.analyze(s);
    if (!r.next && !s.rows.length && r.witness?.checks.length) {
      const p = r.witness.checks[0].pair;
      return app.record(
        s,
        model.matrix.tests.findIndex((q) => q[0] === p[0] && q[1] === p[1]),
        "measure",
      );
    }
    while (r.next && s.rows.length < S.LIMIT) {
      s = app.record(s, r.suggested, "measure");
      r = app.analyze(s);
    }
    return s;
  }
  async function receive(d) {
    switch (d.type) {
      case "begin":
        return begin(d);
      case "net":
        return openNet(d.net);
      case "settings":
        return send({ ...state, mode: d.mode, blocked: d.blocked, recheck: d.recheck });
      case "undo":
        return send({ ...state, rows: state.rows.slice(0, -1) });
      case "restart":
        return send({ ...state, rows: [] });
      case "source":
        return send(S.start(d.fault));
      case "read":
        return send(app.record(state, d.index, d.action, d.flip));
      case "run":
        return send(run(state));
      case "swap": {
        check(
          state.fault === S.FILE &&
            state.rows.length &&
            !state.rows[0].flip &&
            !state.recheck &&
            state.mode === "both" &&
            !state.blocked.length,
          "首笔或测量设置已变化。",
        );
        const study = S.secondChoices(board, model, state.rows[0]);
        check(
          study.options.some((o) => o.index === d.index),
          "请另选一对。",
        );
        const first = app.record(S.start(S.FILE), study.first, "measure");
        return send(run(app.record(first, d.index, "measure")));
      }
      case "reveal": {
        check(state.fault === S.FILE, "请先打开原版和待查副本。");
        const reading = app.audit();
        return self.postMessage({
          type: "audit",
          audit: reading,
          board: overview(partner.board),
          changes: partner.changes,
        });
      }
      case "study":
        return self.postMessage({ type: "cost", cost: S.study(board, model, state.mode) });
      case "save":
        return self.postMessage({ type: "file", doc: app.output(state, id) });
      case "restore":
        return send(app.restore(d.text, id));
      default:
        throw Error("不支持的操作。");
    }
  }
  self.onmessage = async ({ data }) => {
    try {
      await receive(data);
    } catch (e) {
      self.postMessage({ type: "error", error: safe(e) });
    }
  };
})();
