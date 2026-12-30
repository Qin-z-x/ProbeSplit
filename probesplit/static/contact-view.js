/* Offline, per-tab inputs. Only public demo keys may appear in links. */
(() => {
  "use strict";
  const $ = (id) => document.getElementById(id);
  const show = (id, yes) => {
    $(id).hidden = !yes;
  };
  const msg = (id, text) => {
    $(id).textContent = text;
  };
  const empty = (...keys) => keys.forEach((k) => $(k).replaceChildren());
  function put(el, tag, text, cls) {
    const a = document.createElement(tag);
    a.textContent = text;
    if (cls) a.className = cls;
    el.append(a);
    return a;
  }
  function button(el, text, fn) {
    const a = put(el, "button", text);
    a.type = "button";
    a.onclick = fn;
    return a;
  }
  function pressed(b, v) {
    b.setAttribute("aria-pressed", String(!!v));
  }
  const presets = ContactPlan.presets;
  const examples = {
    bat: {
      label: "电池网",
      key: "Pulse",
      net: "BAT",
      d: 300,
      fault: "T04",
      head: "两笔都通，能判好板吗？",
      intro: "555 样板的 BAT 网。模拟 T04 完全断开，比较 0.30 和 0.20 mm，看看哪次能排除正常板。",
    },
    slot: {
      label: "四个长槽",
      key: "Pulse",
      net: "GND",
      d: 200,
      fault: "T02",
      head: "孔中心没铜，往哪边挪？",
      intro: "同一块板的 GND。看 J1 的四个长槽，再把接触直径从 0.20 换成 0.10 mm。",
    },
    mask: {
      label: "缩小开窗",
      key: "K01M",
      net: "LINK",
      d: 200,
      fault: "T02",
      head: "只改开窗，为什么少了两组？",
      intro: "合成反例。只把 K01 的 A2 顶层开窗直径改为 0.300 mm。铜图、钻孔与飞针表都没动。",
    },
    link: {
      label: "原开窗",
      key: "K01",
      net: "LINK",
      d: 200,
      fault: "T02",
      head: "原图里的 A2 有多大？",
      intro: "K01 的 LINK 网，A2 在顶层。和「缩小开窗」用同一故障、同一接触要求逐项比较。",
    },
    loop: {
      label: "双路径",
      key: "K01",
      net: "LOOP",
      d: 200,
      fault: "T03",
      head: "两个点都能落针，就能查到断线吗？",
      intro: "K01 的 LOOP 网有两条通路。只断其中一条，两端仍然通。换更细的接触圆也没用。",
    },
    practice: {
      label: "练习板",
      key: "Practice",
      net: "R01A",
      d: 200,
      fault: "T05",
      head: "换一张六端点的网",
      intro: "在 76 个焊盘的练习板上试 R01A。可以切到只看底层，也可以换一个网络。",
    },
  };
  const stock = JSON.parse($("zips").textContent),
    code = $("logic").textContent + "\n" + $("job").textContent,
    bound = document.body.classList.contains("project");
  const name = (f) => (f === 1 ? "顶层" : "底层");
  const reading = (v) => ({ closed: "通", open: "断", skip: "跳过" })[v];
  const mm = (n) => (n % 10 === 0 ? (n / 1000).toFixed(2) : (n / 1000).toFixed(3));
  const fmt = (n, dec = 3) => String(Number(n.toFixed(dec)));
  const um = (n, d = 2) => fmt(n * 1000, d);
  // Values in the solver are conservative integer nanometres. Near zero
  // keep the last digit so a small shortfall never appears as a passing 0.
  const marginText = (nm) => fmt(nm / 1000, Math.abs(nm) < 10 ? 3 : 2);
  const diam = (n) => mm(n) + " mm";
  const initial = (d = 200, fault = null) => ({ diameter: d, fault, offset: 50, mode: "both" });
  let local = false,
    scene = "bat",
    worker = null,
    gen = 0,
    busy = false,
    timer = 0,
    callback = null;
  let board = null,
    pads = [],
    candidates = [],
    state = null,
    plan = null,
    selected = 0,
    faces = [],
    whole = false;
  const readingNow = () => state?.route?.rows.length && state.config.fault === null;
  function promptReset(fn) {
    if (!readingNow()) return fn();
    callback = fn;
    $("confirm").showModal();
  }
  $("cancel").onclick = () => $("confirm").close();
  $("confirm").onclose = () => {
    callback = null;
  };
  $("accept").onclick = () => {
    const act = callback;
    callback = null;
    $("confirm").close();
    act?.();
  };
  function notice(message = "", pending = false) {
    $("notice").classList.toggle("busy", pending);
    msg("notice", message);
  }
  function wait(on) {
    busy = on;
    $("dashboard").inert = on;
    for (const id of ["mode", "net", "file"]) $(id).disabled = on;
    $("open").disabled = on || !$("file").files.length;
    clearTimeout(timer);
    if (on) {
      notice("正在本机计算…", true);
      timer = setTimeout(
        () => fail("计算超过 25 秒，已停止本次任务。请减少文件规模或核对输入。"),
        25000,
      );
    } else notice();
  }
  function clearView() {
    show("dashboard", false);
    state = plan = board = null;
    whole = false;
    selected = 0;
    pads = [];
    candidates = [];
    faces = [];
    $("drawing").onclick = null;
    $("drawing").setAttribute("aria-label", "落针位置示意");
    $("seeAll").open = false;
    empty(
      "place",
      "drawing",
      "fault",
      "margins",
      "sequence",
      "left",
      "bars",
      "allpins",
      "next",
      "pair",
      "actionLine",
      "readout",
      "signal",
      "why",
      "score",
      "which",
      "explain",
      "maximum",
      "coords",
      "orient",
      "methodLine",
      "countNote",
      "tableTitle",
      "need",
      "formula",
    );
    if (local) localHeader();
  }
  function clear() {
    if (bound) {
      show("originDetails", false);
      $("originDetails").open = false;
      empty("originFields");
    }
    ++gen;
    worker?.terminate();
    worker = null;
    $("file").value = "";
    empty("pending");
    wait(false);
    clearView();
    empty("net");
    show("selects", false);
  }
  function fail(text) {
    clear();
    if (bound) msg("originSummary", "未完成本机复算，请核对下方提示。");
    notice(text);
  }
  function send(d, transfer = []) {
    if (busy || !worker) return;
    wait(true);
    try {
      worker.postMessage(d, transfer);
    } catch {
      fail("未能开始本机复算。");
    }
  }
  function launch(bytes, net, config, run) {
    const tag = gen;
    try {
      const link = URL.createObjectURL(new Blob([code], { type: "text/javascript" }));
      try {
        worker = new Worker(link);
      } finally {
        URL.revokeObjectURL(link);
      }
    } catch {
      return fail("请在允许本地 Worker 的现代浏览器里打开。");
    }
    worker.onerror = (e) => {
      e.preventDefault();
      if (tag === gen) fail("本地计算未完成。请检查文件格式与浏览器支持。");
    };
    worker.onmessage = (e) => {
      if (tag === gen) receive(e.data);
    };
    const request = { type: "begin", bytes, net, config, run };
    if (bound) request.capture = stock.capture ?? null;
    send(request, [bytes]);
  }
  function setHash(key) {
    try {
      history.replaceState(null, "", location.href.split("#")[0] + (key ? "#" + key : ""));
    } catch {
      /* Some local file viewers disallow changing the fragment. */
    }
  }
  function privateView(v) {
    local = v;
    $("personal").setAttribute("aria-expanded", String(v));
    msg("personal", v ? "回到样板" : "用我的 ZIP");
    show("local", v);
    show("samples", !v);
    show("feedback", !v);
  }
  function localHeader() {
    if (bound) {
      msg("headline", "本机工程 · 落针余量");
      msg("intro", "先完成工程副本与内置制版图的核对，再选网络。");
      return;
    }
    msg("headline", "检查自己的裸板");
    msg("intro", "读入的网名、图形和记录不进入链接。切换时会清空这份数据。");
  }
  function sample(key) {
    if (bound) return;
    const x = Object.hasOwn(examples, key) ? examples[key] : examples.bat;
    clear();
    scene = x === examples.bat ? "bat" : key;
    privateView(false);
    setHash(scene);
    for (const b of $("samples").children) pressed(b, b.dataset.lesson === scene);
    msg("headline", x.head);
    msg("intro", x.intro);
    const bytes = Uint8Array.from(atob(stock[x.key]), (c) => c.charCodeAt(0)).buffer;
    launch(bytes, x.net, initial(x.d, x.fault), true);
  }
  if (!bound)
    for (const [key, info] of Object.entries(examples)) {
      const b = button($("samples"), info.label, () => promptReset(() => sample(key)));
      b.dataset.lesson = key;
    }
  $("personal").onclick = () =>
    promptReset(() => {
      if (local) return sample(scene);
      clear();
      privateView(true);
      setHash("");
      localHeader();
    });
  $("clear").onclick = () => promptReset(() => sample(scene));
  $("file").onchange = () => {
    $("open").disabled = busy || !$("file").files.length;
    msg(
      "pending",
      $("file").files.length && board
        ? "新文件还未读取。下方仍是上一份制版包的结果。请点「读取制版包」切换。"
        : "",
    );
    if (!busy) notice();
  };
  $("open").onclick = () => {
    if (bound) return;
    const file = $("file").files[0];
    if (!file || busy) return;
    promptReset(async () => {
      clear();
      const tag = gen;
      if (file.size > FabZip.MAX_BYTES || !file.size)
        return notice("请选择不为空且不超过 8 MiB 的原版 ZIP。");
      wait(true);
      try {
        const bytes = await file.arrayBuffer();
        if (tag !== gen) return;
        wait(false);
        launch(bytes, null, initial(), false);
      } catch {
        if (tag === gen) fail("无法读取这份文件，请重新选择。");
      }
    });
  };
  $("net").onchange = () => {
    const to = $("net").value;
    if (state) $("net").value = state.net;
    promptReset(() => {
      const cfg = state ? { ...state.config, fault: null } : initial();
      clearView();
      $("net").value = to;
      send({ type: "net", net: to, config: cfg, run: false });
    });
  };
  function sync() {
    if (!state) return;
    const c = state.config;
    $("net").value = state.net;
    $("mode").value = c.mode;
    $("fault").value = c.fault ?? "";
    $("diameter").value = String(c.diameter);
    $("offset").value = String(c.offset);
  }
  function update(changes, run) {
    if (!state || busy) return;
    const next = { ...state.config, ...changes };
    try {
      ContactPlan.radius(next.diameter, next.offset);
    } catch (e) {
      return notice(e.message);
    }
    sync();
    promptReset(() => send({ type: "configure", config: next, run: run ?? next.fault !== null }));
  }
  $("apply").onclick = () =>
    update({ diameter: $("diameter").valueAsNumber, offset: $("offset").valueAsNumber });
  for (const k of ["diameter", "offset"]) {
    $(k).onkeydown = (e) => {
      if (e.key === "Enter") $("apply").click();
    };
    $(k).oninput = () => notice("点「重算」应用新数字。当前结果仍按上一轮参数显示。");
  }
  $("mode").onchange = () => update({ mode: $("mode").value });
  $("fault").onchange = () => update({ fault: $("fault").value || null }, false);
  for (const n of presets) {
    const q = button($("quick"), mm(n), () => update({ diameter: n }));
    q.dataset.d = String(n);
    q.setAttribute("aria-label", diam(n));
    q.title = diam(n);
  }
  $("again").onclick = () => promptReset(() => send({ type: "start" }));
  $("undo").onclick = () => send({ type: "undo" });
  $("run").onclick = () => send({ type: "run" });
  for (const [id, value] of Object.entries({
    closed: "closed",
    openReading: "open",
    skip: "skip",
    step: "simulate",
  }))
    $(id).onclick = () => send({ type: "step", value, index: state.route.index });
  function receive(d) {
    if (d.type === "catalog") {
      if (bound) originInfo(stock.capture);
      for (const k of d.nets) {
        const opt = new Option(
          k.name + " · " + k.count + " 点" + (k.stop ? "（" + k.stop + "）" : ""),
          k.name,
        );
        opt.disabled = !!k.stop;
        $("net").append(opt);
      }
      show("selects", true);
      return;
    }
    wait(false);
    if (d.type === "error") {
      if (bound && !$("net").options.length)
        msg("originSummary", "本机核对未通过。请核对下方提示。");
      if (d.reset) clearView();
      if (!state) $("mode").disabled = true;
      sync();
      return notice(d.message);
    }
    if (d.net) {
      board = d.drawing;
      pads = d.pads;
      candidates = d.candidates;
      faces = pads.flatMap((p) => p.faces.map((f) => ({ k: p.name, f })));
      empty("place", "fault");
      for (const [i, t] of faces.entries())
        $("place").append(new Option(t.k + " · " + name(t.f.face), String(i)));
      $("fault").append(new Option("手录通断", ""));
      for (const t of candidates)
        $("fault").append(
          new Option(
            "模拟 · " + t.key + " · " + { track: "走线", via: "过孔", unchanged: "正常" }[t.type],
            t.key,
          ),
        );
    }
    const old = state;
    if (d.plan) plan = d.plan;
    state = {
      net: d.net ?? old.net,
      config: d.config,
      status: d.status,
      route: d.route,
      extra: d.extra,
    };
    sync();
    const demo = examples[scene];
    const original = !local && state.net === demo.net;
    if (bound) {
      msg("headline", state.net + " · 落针余量");
      msg("intro", "选一个网络，手录通断或切换到单处开路模拟。读数只在当前页面内保留。");
    } else if (original && state.config.fault === demo.fault) {
      msg("headline", demo.head);
      msg("intro", demo.intro);
    } else {
      msg("headline", local ? "本机制版包 · " + board.version : state.net + " 的可测范围");
      msg(
        "intro",
        local
          ? "按文件标注的导出版本显示。请自行确认来源和正常板基线。所有计算仅在本标签页完成。"
          : (demo.key === "K01M" ? "合成开窗反例。" : "") +
              "可手录或指定故障模拟。点上方样板名可恢复原题。",
      );
    }
    for (const b of $("quick").children) pressed(b, Number(b.dataset.d) === state.config.diameter);
    if (
      d.plan ||
      !old ||
      old.config.diameter !== d.config.diameter ||
      old.config.offset !== d.config.offset
    ) {
      // For a continuation preserve the context of the extra observation.
      const continued =
        old &&
        !d.plan &&
        old.extra?.diameter === d.config.diameter &&
        state.route.rows.length >= old.route.rows.length;
      const link = continued ? plan.edges.find((e) => e.index === old.extra.index) : criticalEdge();
      const target = link ? weaker(link) : faces.findIndex((p) => inMode(p.f.face));
      selected = target >= 0 ? target : 0;
      if (!continued && original && ["link", "mask"].includes(scene)) {
        const a2 = faces.findIndex((p) => p.k === "A2_1" && inMode(p.f.face));
        if (a2 >= 0) selected = a2;
      }
      whole = false;
    } else if (old.route.rows.length !== state.route.rows.length && state.route.next) {
      const edge = plan.edges.find((e) => e.index === state.route.index);
      if (edge) selected = weaker(edge);
    }
    show("dashboard", true);
    render();
  }

  function criticalEdge() {
    return plan.critical ? plan.edges.find((e) => e.index === plan.critical.index) : null;
  }
  function inMode(side) {
    return state.config.mode !== (side === 1 ? "bottom" : "top");
  }
  function positions(edge) {
    return edge.pair.map((k, i) =>
      faces.findIndex((t) => t.k === k && t.f.face === edge.poses[0].faces[i]),
    );
  }
  function weaker(edge) {
    const [a, b] = positions(edge);
    return faces[a].f.low <= faces[b].f.low ? a : b;
  }
  function focus(i, back = false) {
    if (i < 0 || i >= faces.length) return;
    selected = i;
    if (back) whole = false;
    draw();
    if (back) $("drawing").scrollIntoView({ block: "center", behavior: "instant" });
  }
  function linkPair(el, edge) {
    for (const i of positions(edge)) {
      const { k, f } = faces[i];
      const b = button(el, k + " · " + name(f.face), () => focus(i, true));
      b.dataset.pick = i;
      pressed(b, selected === i);
    }
  }
  $("place").onchange = () => focus(Number($("place").value));
  $("macro").onclick = () => {
    whole = false;
    draw();
  };
  $("whole").onclick = () => {
    whole = true;
    draw();
  };
  function draw() {
    const { k, f } = faces[selected],
      r = state.status.required;
    $("place").value = String(selected);
    for (const b of document.querySelectorAll("button[data-pick]"))
      pressed(b, Number(b.dataset.pick) === selected);
    pressed($("macro"), !whole);
    pressed($("whole"), whole);
    const svg = $("drawing");
    svg.onclick = null;
    svg.classList.toggle("map", whole);
    const reverse = f.face === 2,
      pass = f.low >= r;
    const what = f.reason || (pass ? "放得下" : f.high >= r ? "临界区，未确认" : "圆越界");
    const clue = candidates.find((t) => t.key === state.config.fault);
    const current = state.route.next?.pair ?? criticalEdge()?.pair ?? [];
    if (whole) {
      ContactPlot.board(svg, board, pads, f, current, clue, (k, side) =>
        focus(faces.findIndex((p) => p.k === k && p.f.face === side)),
      );
    } else ContactPlot.lens(svg, board, f, r, state.config.diameter);
    const legend = $("legend");
    legend.classList.toggle("back", reverse);
    legend.classList.toggle("no", !pass);
    show("legend", !whole);
    svg.setAttribute(
      "aria-label",
      k + "，" + name(f.face) + "，" + (whole ? "整板。" : "放大图。") + what,
    );
    const view = reverse ? "从底面看，左右镜像" : "从顶面看";
    const sideHint = inMode(f.face) ? "" : "（此面不参与本轮）";
    msg(
      "orient",
      view +
        sideHint +
        (whole
          ? "。亮色为本网上的焊盘，点选可换位置。" +
            (clue?.at
              ? !clue.face || clue.face === f.face
                ? "红叉为模拟位置。"
                : "模拟位置在" + name(clue.face) + "。"
              : "")
          : "。" + what + "。" + (f.point ? "外圈含偏移与预留。" : "没有给出落点。")),
    );
    empty("margins");
    const add = (label, value, cls) => {
      const group = put($("margins"), "div", "", cls);
      put(group, "span", label + " µm");
      put(group, "strong", value);
    };
    for (const [key, title] of Object.entries({
      copper: "铜边",
      opening: "开窗",
      drilled: "孔边",
    })) {
      const x = f.gaps?.[key];
      add(title, x == null ? "—" : um(x, x < 10 ? 2 : 0));
    }
    const margin = f.low - r;
    add(
      "余量",
      f.point ? (margin > 0 ? "+" : "") + marginText(margin) : "—",
      pass ? "good" : "bad",
    );
    msg(
      "coords",
      f.point
        ? "制版坐标 (" +
            f.point.map((t) => fmt(t, 6)).join(", ") +
            ") mm · 可放半径下界 " +
            fmt(f.low / 1000) +
            " µm" +
            (pass && inMode(f.face) ? "" : " · 仅供查看")
        : f.reason + "。这面不用于推荐。",
    );
  }
  function overview() {
    const { config: c, route: u, status: z } = state;
    msg("need", fmt(z.required / 1000, 1) + " µm");
    msg("formula", fmt(c.diameter / 2, 1) + " + " + c.offset + " + 5 µm");
    const ideal = plan.groups.length;
    const diff = ideal - z.count;
    const source = c.fault === null ? "手录" : "模拟 " + c.fault;
    const size = diam(c.diameter);
    const mixed = u.rows.filter((x) => x.diameter !== c.diameter).length;
    msg(
      "signal",
      source + "　/　" + (mixed ? "现用 " : "") + size + "　·　" + u.rows.length + " 笔",
    );
    const left = u.remaining;
    let headline, reason;
    if (u.state === "conflict") {
      headline = "读数与模型冲突";
      reason =
        "请先复核第 " + u.conflict.join("、") + " 笔。接触不良或同时多处故障也可能产生冲突。";
    } else if (!u.rows.length && !u.next) {
      if (ideal === 1) {
        headline = plan.all > 1 ? "当前板面分不开这些情况" : "端点通断始终相同";
        reason =
          plan.all > 1
            ? "按当前板面限制，即使接触范围再小也无法再分。可改成允许跨面。"
            : "即使所有焊盘都能接触，也无法靠通断区分这些假设。";
      } else {
        headline = z.allowed.length ? "剩下的焊盘对没有区分力" : "没有合适的焊盘对";
        reason = "当前 " + candidates.length + " 种情况只剩一组。不要把没有读数当成正常。";
      }
    } else if (u.next) {
      headline = u.rows.length ? "还有 " + left.length + " 种可能" : "第一笔，先量哪一对？";
      reason =
        "建议量 " +
        u.next.pair.join(" 与 ") +
        "。如果断，剩 " +
        u.next.open.length +
        " 种。如果通，剩 " +
        u.next.closed.length +
        " 种。";
    } else if (left.length === 1) {
      headline = left[0] === "OK" ? "只剩正常这一种假设" : "只剩 " + left[0] + " 这一种解释";
      reason =
        left[0] === "OK"
          ? "只在这张表的假设内成立。其他开路位置或接触问题不在结论内。"
          : "通断指向候选支路或过孔，无法给出实物裂口坐标。";
    } else {
      const allClosed = u.rows.every((row) => row.value === "closed");
      headline =
        allClosed && left.includes("OK")
          ? "全都通，也排除不了断线"
          : "还有 " + left.length + " 种解释";
      reason =
        (left.length <= 5
          ? "剩下 " + left.map((k) => (k === "OK" ? "正常" : k)).join("、") + "。"
          : "") +
        (u.state === "indistinguishable"
          ? "它们对全体端点的读数相同。"
          : "在当前可测范围内，继续量也分不开。");
    }
    if (mixed) reason += " 沿用前 " + mixed + " 笔，直径逐笔注明。";
    if (z.upper > z.count) reason += " 存在临界圆，按已核实的落点保守计算。";
    const extra = state.extra;
    if (extra) {
      const side = (keys) =>
        keys.length === 1 ? (keys[0] === "OK" ? "正常" : keys[0]) : keys.length + " 种可能";
      reason +=
        " 改用 " +
        diam(extra.diameter) +
        " 可补测 " +
        extra.pair.join(" 与 ") +
        "。断指向" +
        side(extra.open) +
        "，通指向" +
        side(extra.closed) +
        "。";
    }
    msg("readout", headline);
    msg("why", reason);
    const actions = $("actionLine");
    actions.replaceChildren();
    if (u.next)
      button(actions, "看建议的下一笔 ↓", () => $("path").scrollIntoView({ block: "start" }));
    else if (extra)
      button(
        actions,
        "保留 " + u.rows.length + " 笔，" + (c.fault === null ? "准备补测" : "模拟补一笔"),
        () => send({ type: "supplement", index: extra.index, diameter: extra.diameter }),
      );
    else if (diff && plan.critical?.low) {
      const best = Math.floor((plan.critical.low - 1000 * c.offset - ContactPlan.reserve) / 500);
      const target = presets.filter((d) => d <= best).at(-1) ?? best;
      if (target > 0 && target < c.diameter)
        button(actions, "换 " + diam(target) + " 再看", () => update({ diameter: target }));
      else if (c.offset > 0) {
        const d = Math.min(c.diameter, Math.floor((plan.critical.low - ContactPlan.reserve) / 500));
        if (d > 0)
          button(actions, "对照 " + diam(d) + "、零偏移", () => update({ diameter: d, offset: 0 }));
      }
    } else if (!diff && state.config.fault !== null && ideal > 1 && c.diameter < 300) {
      button(actions, "换 0.30 mm 对照", () => update({ diameter: 300 }));
    }
    msg("score", z.count + " / " + ideal + " 组");
    empty("bars");
    const sorted = [...new Set([...presets, c.diameter])].sort((a, b) => a - b);
    for (const d of sorted) {
      const here = ContactPlan.status(plan, ContactPlan.radius(d, c.offset));
      const sel = d === c.diameter;
      const b = button($("bars"), "", () => update({ diameter: d }));
      pressed(b, sel);
      put(b, "span", diam(d));
      b.setAttribute(
        "aria-label",
        "直径 " + diam(d) + "，" + here.count + " 组，能测 " + here.allowed.length + " 对",
      );
      const bar = FabMap.add(b, "svg", {
        viewBox: "0 0 100 10",
        preserveAspectRatio: "none",
        "aria-hidden": "true",
      });
      for (const [width, color] of [
        [100, "#d2ded3"],
        [(100 * here.count) / ideal, sel ? "#006451" : "#63988d"],
      ])
        FabMap.add(bar, "rect", { x: 0, y: 0, width, height: 10, fill: color });
      put(b, "span", here.count + " 组");
      put(b, "span", here.allowed.length + " 对");
    }
    msg(
      "countNote",
      candidates.length +
        " 种情况。不限接触和板面时分 " +
        plan.all +
        " 组，限板面后最多 " +
        ideal +
        " 组。" +
        (plan.separated
          ? "当前能分开 " + z.separated + " / " + plan.separated + " 对原可辨假设。"
          : "本板面条件下，通断读数无法再区分。"),
    );
    const crit = plan.critical,
      edge = criticalEdge();
    show("witness", !!crit);
    empty("pair");
    if (crit) {
      const normal = (k) => (k === "OK" ? "正常" : k);
      msg("which", "哪两种最先混在一起？");
      msg(
        "explain",
        edge.pair.join(" 和 ") +
          " 可用时，" +
          normal(crit.open) +
          " 读断，" +
          normal(crit.closed) +
          " 读通。" +
          (diff ? "当前没有可用的焊盘对能把二者分开。" : "当前仍可分开这两种情况。"),
      );
      linkPair($("pair"), edge);
      if (!crit.high) {
        msg(
          "maximum",
          "这对端点缺少可用开窗或完整接触区。只缩小接触圆也无法保住全部 " + ideal + " 组。",
        );
        return;
      }
      const lo = Math.floor(crit.low / 100) / 10,
        hi = Math.ceil(crit.high / 100) / 10;
      msg(
        "maximum",
        "要保住 " +
          ideal +
          " 组，共同半径临界值在 " +
          lo.toFixed(1) +
          "–" +
          hi.toFixed(1) +
          " µm 之间。" +
          (crit.low
            ? "所需半径不超过 " + lo.toFixed(1) + " µm 时，已有落点可复核。"
            : "没有为所有可辨组找到合适落点。"),
      );
    }
  }

  function log() {
    const { rows, next, index, fault, remaining } = state.route,
      auto = fault !== null;
    $("undo").disabled = $("again").disabled = !rows.length;
    msg(
      "methodLine",
      (auto
        ? "以下读数由开路假设推演，未连接仪器。"
        : "只在无电的裸板上手录。这里不会代填实测数值。") + "点焊盘名看建议落点。",
    );
    empty("sequence", "next");
    const resolve = (pair) => plan.edges.find((e) => e.pair.every((k, i) => k === pair[i]));
    for (const [i, r] of rows.entries()) {
      const tick = put($("sequence"), "div", "", "line");
      put(tick, "b", "第 " + (i + 1) + " 笔");
      put(tick, "span", diam(r.diameter), "fine");
      linkPair(tick, resolve(r.pair));
      put(tick, "strong", reading(r.value), r.value === "open" ? "warn" : "");
    }
    if (next) {
      put($("next"), "b", "第 " + (rows.length + 1) + " 笔建议");
      put($("next"), "span", diam(state.config.diameter), "fine");
      linkPair(
        $("next"),
        plan.edges.find((e) => e.index === index),
      );
    }
    show("buttons", !!next);
    for (const id of ["run", "step"]) show(id, auto);
    for (const id of ["closed", "openReading", "skip"]) show(id, !auto);
    const shortlist =
      remaining.length > 32
        ? remaining.slice(0, 32).join("、") + " 等 " + remaining.length + " 种"
        : remaining.join("、");
    msg(
      "left",
      remaining.length
        ? "本轮还可能是 " + shortlist + "。OK 表示正常，T 为走线，V 为过孔。"
        : "当前没有相符假设，请先复核上面的记录。",
    );
  }
  function table() {
    empty("allpins");
    let usable = 0;
    for (const [i, item] of faces.entries()) {
      const f = item.f;
      if (f.low >= state.status.required) usable++;
      const row = put($("allpins"), "tr");
      button(put(row, "td"), item.k, () => focus(i, true));
      put(row, "td", name(f.face));
      for (const k of ["copper", "opening", "drilled"]) {
        const v = f.gaps?.[k];
        put(row, "td", v == null ? "—" : um(v, 2));
      }
      const d = f.low - state.status.required;
      put(row, "td", f.point ? marginText(d) : f.reason, d < 0 ? "no" : "");
    }
    msg("tableTitle", "逐面检查 " + faces.length + " 个位置，" + usable + " 个能放下所需圆");
  }
  function render() {
    overview();
    log();
    table();
    draw();
  }
  $("save").onclick = () => {
    if (!state) return;
    const { config, net, status, route } = state;
    const doc = {
      schema: "probesplit.contact.notes/1",
      source: config.fault === null ? "manual" : "simulation",
      sample: local ? null : examples[scene].key,
      version: board.version,
      net,
      diameter_um: config.diameter,
      offset_um: config.offset,
      mode: config.mode,
      calculation_reserve_um: 5,
      required_radius_um: status.required / 1000,
      coordinates: "mm, top-view artwork; not machine instructions",
      nominal_classes: plan.groups.length,
      visible_classes: status.count,
      assumption: config.fault,
      readings: route.rows.map((s) => {
        const pair = plan.edges.find((e) => e.pair.every((k, i) => k === s.pair[i]));
        return {
          value: s.value,
          diameter_um: s.diameter,
          required_radius_um: ContactPlan.radius(s.diameter, config.offset) / 1000,
          points: positions(pair).map((i) => {
            const { k, f } = faces[i];
            return { terminal: k, face: f.face, xy_mm: f.point, radius_floor_nm: f.low };
          }),
        };
      }),
      remaining: route.remaining,
      conflicts: route.conflict,
    };
    if (bound) {
      const { project, route, archive, packet, editor, isolated } = stock.capture;
      doc.capture = {
        editor,
        project_sha256: project,
        route_sha256: route,
        archive_sha256: archive,
        packet_sha256: packet,
        isolated,
      };
    }
    const a = document.createElement("a");
    const url = URL.createObjectURL(
      new Blob([JSON.stringify(doc, null, 2) + "\n"], { type: "application/json" }),
    );
    a.href = url;
    a.download = "ProbeSplit-contact-notes.json";
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 15000);
  };
  addEventListener("pagehide", () => {
    callback = null;
    $("confirm").close();
    clear();
    privateView(false);
    msg("headline", "落针余量");
    empty("intro");
  });
  addEventListener("pageshow", (e) => {
    if (e.persisted) openPage();
  });
  function originInfo(meta) {
    const { counts: c, times: t } = meta;
    const tone =
      new Set(Object.values(t)).size > 1 ? "图层跨秒写入，已核对各自时刻。" : "五层导出时刻相同。";
    msg(
      "originSummary",
      c.terminals +
        " 个端点，" +
        c.pairs +
        " 对通断相符，" +
        meta.masks +
        " 处开窗已配准。" +
        tone +
        (meta.isolated ? " 已按指定假设隔离 " + meta.isolated + " 个未命名端点。" : ""),
    );
    const box = $("originFields");
    box.replaceChildren();
    for (const [label, value] of [
      ["EDA 专业版", meta.editor],
      ["两档复算网格", meta.grid_um.join(" / ") + " µm"],
      ["顶层铜", t.top],
      ["底层铜", t.bottom],
      ["顶面阻焊", t.topMask],
      ["底面阻焊", t.bottomMask],
      ["板框", t.outline],
      ["工程 SHA-256", meta.project],
      ["路由 SHA-256", meta.route],
      ["原生 ZIP SHA-256", meta.archive],
      ["内置子集 SHA-256", meta.packet],
    ]) {
      const dt = document.createElement("dt"),
        dd = document.createElement("dd");
      dt.textContent = label;
      dd.textContent = value;
      box.append(dt, dd);
    }
    show("originDetails", true);
  }
  function openPage() {
    if (!bound) return sample(location.hash.slice(1));
    clear();
    privateView(true);
    localHeader();
    msg("originSummary", "已取得本机工程副本数据，正在独立核对内置图层。");
    try {
      if (!stock.capture || typeof stock.packet !== "string")
        return fail("缺少原生工程的内置复算数据。");
      const bytes = Uint8Array.from(atob(stock.packet), (c) => c.charCodeAt(0)).buffer;
      launch(bytes, null, initial(), false);
    } catch {
      fail("无法读取内置制版包，请从本地工程重新生成。");
    }
  }
  openPage();
})();
