/* Single in-memory workbench. One worker per ZIP. No file name or external requests. */
(() => {
  "use strict";
  const G = ContactGeometry,
    T = ZipOpenGeometry,
    P = ContactPlan;
  let data,
    model,
    sites,
    plans,
    records = [],
    cfg,
    active;
  const check = (v, m) => {
    if (!v) throw Error(m);
  };
  const safe = (e) =>
    e instanceof Error && /[\u4e00-\u9fff]/.test(e.message) && e.message.length < 210
      ? e.message
      : "未能在限制内读出这份制版包。";
  function work(plan, config, rows, run) {
    const { fault, diameter, offset } = config;
    const radius = P.radius(diameter, offset);
    let route = P.route(model, plan, radius, rows, fault);
    if (run) {
      check(fault !== null, "手录时需要你提供读数。");
      while (route.next) {
        check(route.rows.length < 100, "这轮模拟超过 100 笔，停止计算。");
        route = P.route(
          model,
          plan,
          radius,
          route.rows.concat({ pair: route.next.pair, value: route.outcome, diameter }),
          fault,
        );
      }
    }
    return route;
  }
  function update(next, rows, run = false, init = false) {
    check(P.modes.includes(next.mode), "不支持这种测量面。");
    const plan = plans.get(next.mode);
    const route = work(plan, next, rows, run),
      required = P.radius(next.diameter, next.offset);
    const extra = P.supplement(model, plan, next, route);
    const change = init || !cfg || next.mode !== cfg.mode;
    cfg = next;
    active = plan;
    records = route.rows;
    const result = { type: "result", config: cfg, status: P.status(plan, required), route, extra };
    if (change) result.plan = plan;
    if (init) {
      const { outline, objects, holes, version } = data.board;
      result.net = model.net;
      result.drawing = { outline, objects, holes, version };
      result.candidates = model.candidates.map(({ key, type, at, face }) => ({
        key,
        type,
        at,
        face,
      }));
      result.pads = sites;
    }
    self.postMessage(result);
  }
  function net(name, config, run) {
    const next = T.model(data.board, name),
      pads = G.contacts(data.board, data.masks, next.pins);
    const choices = new Map(P.modes.map((m) => [m, P.profile(next.matrix, pads, m)]));
    model = next;
    sites = pads;
    plans = choices;
    update(config, [], run, true);
  }
  async function answer(d) {
    if (d.type === "begin") {
      check(d.bytes instanceof ArrayBuffer, "请选择完整的双层制版包。");
      const bytes = new Uint8Array(d.bytes);
      data = d.capture === undefined ? await G.read(bytes) : await G.readCapture(bytes, d.capture);
      const catalog = T.catalog(data.board).map((n) => ({
        name: n.name,
        count: n.pins.length,
        stop: n.stop,
      }));
      const start = d.net || catalog.find((n) => !n.stop)?.name;
      check(start, "没有两个以上端点且带有布线的网络。");
      self.postMessage({ type: "catalog", nets: catalog });
      return net(start, d.config, d.run);
    }
    if (d.type === "net") return net(d.net, d.config, d.run);
    if (d.type === "configure") return update(d.config, [], d.run);
    check(active, "请先选择网络。");
    if (d.type === "undo") return update(cfg, records.slice(0, -1));
    if (d.type === "start") return update(cfg, []);
    if (d.type === "run") return update(cfg, records, true);
    if (d.type === "supplement") {
      const now = work(active, cfg, records, false);
      const extra = P.supplement(model, active, cfg, now);
      check(
        extra && extra.index === d.index && extra.diameter === d.diameter,
        "补测条件已变化，请复核。",
      );
      const next = { ...cfg, diameter: extra.diameter };
      if (cfg.fault === null) return update(next, records);
      const value = extra.open.includes(cfg.fault) ? "open" : "closed";
      return update(next, records.concat({ pair: extra.pair, value, diameter: extra.diameter }));
    }
    if (d.type === "step") {
      const now = work(active, cfg, records, false);
      check(now.next && now.index === d.index, "测量对已变化，请核对当前推荐。");
      const measured = cfg.fault === null;
      check(
        measured ? ["closed", "open", "skip"].includes(d.value) : d.value === "simulate",
        "读数和当前来源不同。",
      );
      return update(
        cfg,
        records.concat({
          pair: now.next.pair,
          value: measured ? d.value : now.outcome,
          diameter: cfg.diameter,
        }),
      );
    }
    throw Error("无法识别这次操作。");
  }
  self.onmessage = async (e) => {
    try {
      await answer(e.data);
    } catch (error) {
      self.postMessage({
        type: "error",
        reset: ["begin", "net"].includes(e.data?.type),
        message: safe(error),
      });
    }
  };
})();
