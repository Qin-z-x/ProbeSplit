/* All board-derived strings go through textContent, including error messages. */
(() => {
  "use strict";
  const $ = (id) => document.getElementById(id);
  const mode = document.body.dataset.kind;
  const host = typeof eda === "undefined" ? null : ProbeHost.create(eda);
  const msg = (id, s) => {
    $(id).textContent = s;
  };
  const note = (s, bad = false) => {
    msg("notice", s);
    $("notice").dataset.bad = String(bad);
  };
  const fmt = (n) => n.toFixed(3);
  const xy = (pt) => pt.map(fmt).join(", ") + " mm";
  const face = (n) => (n === 1 ? "顶层" : "底层");
  const unit = (p) => `${p.name} · ${face(p.face)}`;
  const on = (id, yes) => ($(id).hidden = !yes);
  const put = (el, tag, value, cls = "") => {
    const x = document.createElement(tag);
    x.textContent = value;
    x.className = cls;
    el.append(x);
    return x;
  };
  const basis = () => (host ? "当前 PCB · 本次读取" : "本地 ZIP · 文件快照");
  let token = 0,
    worker,
    pending,
    id = null,
    active = false,
    busy = false,
    state,
    currentNet,
    pads = [],
    drawing,
    selected,
    clue,
    wide = true,
    callback,
    mask,
    retainedInput = null;
  const locked = () => !active || busy;
  const ready = () => active && !busy;
  function fail(s) {
    active = false;
    state = null;
    id = null;
    retainedInput = null;
    drawing = null;
    pads = [];
    clue = null;
    selected = null;
    if (worker) worker.terminate();
    worker = null;
    on("probe", false);
    on("compare", false);
    on("idle", true);
    msg("doc", "未绑定画布");
    note(s, true);
  }
  let reported = false;
  function report(tag, extra = {}) {
    // An optional, extension-private receipt. It contains counts, never pad, file or project names.
    if (!host || reported) return;
    reported = true;
    try {
      eda.sys_MessageBus.push("ps-window-" + mode, { event: tag, mode, ...extra });
    } catch {}
  }
  const readable = (error) =>
    typeof error?.message === "string" &&
    /[\u4e00-\u9fff]/.test(error.message) &&
    error.message.length < 250
      ? error.message
      : "未能完成读取。请确认 PCB 已加载，或改用网页版检查本地文件。";
  function makeWorker() {
    if (worker) worker.terminate();
    const url = URL.createObjectURL(
      new Blob([$("logic").textContent], { type: "text/javascript" }),
    );
    try {
      worker = new Worker(url);
    } finally {
      URL.revokeObjectURL(url);
    }
    worker.onmessage = (e) => {
      if (!pending || e.data.id !== pending.id) return;
      const task = pending;
      pending = null;
      clearTimeout(task.timer);
      if (e.data.error) task.reject(Error(e.data.error));
      else task.resolve(e.data.value);
    };
    worker.onerror = () => {
      if (!pending) return;
      const task = pending;
      pending = null;
      clearTimeout(task.timer);
      task.reject(Error("本地计算未启动。请使用支持离线 Worker 的编辑器或浏览器。"));
    };
  }
  function ask(cmd, ...args) {
    if (!worker || pending) throw Error("处理器未就绪，请重新读取。");
    const seq = ++token;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        worker.terminate();
        worker = null;
        pending = null;
        reject(Error("本次计算超过 30 秒。请缩小工程后重新读取。"));
      }, 30000);
      pending = { id: seq, resolve, reject, timer };
      worker.postMessage({ id: seq, cmd, args });
    });
  }
  function enable() {
    $("probe").inert = $("compare").inert = locked();
    $("reopen").disabled = $("openFile").disabled = busy;
    if (!ready() || mode !== "probe") return;
    $("undo").disabled = !state.step;
    $("locate").disabled = $("actions").inert = Boolean(mask);
    for (const n of ["open", "closed", "skip"]) $(n).disabled = Boolean(mask);
  }
  async function act(work, recover = false) {
    if (busy) return;
    busy = true;
    enable();
    try {
      await work();
    } catch (error) {
      const s = readable(error);
      if (recover && worker && active && !/锁定|已切换|变化|未就绪|超时/.test(s)) note(s, true);
      else fail(s);
      if (!active) report("unavailable");
    } finally {
      busy = false;
      enable();
    }
  }
  function dialog(title, body, then) {
    callback = then;
    msg("infoTitle", title);
    msg("infoText", body);
    on("continue", !!then);
    msg("close", then ? "保留本轮" : "关闭");
    $("info").showModal();
  }
  $("close").onclick = () => {
    $("info").close();
    callback = null;
  };
  $("continue").onclick = () => {
    const fn = callback;
    callback = null;
    $("info").close();
    fn?.();
  };
  $("help").onclick = () =>
    dialog(
      "适用范围",
      mode === "probe"
        ? "支持嘉立创 EDA 专业版双层直线、标准钻孔、矩形板框、飞针表和双面阻焊开窗。只考虑单个铜路完全断开或一处持续接触不良，不能证明好板。接触圆加单侧偏移和 5 µm 数值余量后必须落在开窗铜面内。每次记入读数和回到 PCB 定位前都会重核图层。修改设计后请重新读取。关闭窗口即清空本轮记录。"
        : "从独立保存的正确设计导出 IPC-D-356A。以位号、引脚和位置配准，核对当前制版包的铜层、飞针表和过孔。N/C 必须逐一确认独立后才可选择。通断相同不代表走线完全相同。本地文件复算无法替代实物电测。",
    );
  function replace(work) {
    if (busy) return;
    if (state?.step)
      dialog(
        "要清空本轮读数吗？",
        "重新读取或切换条件会清空此窗口的手录结果，工程文件不会改变。",
        work,
      );
    else work();
  }
  function present(d) {
    state = d.state;
    currentNet = d.net;
    pads = d.pads;
    drawing = d.drawing;
    mask = false;
    $("net").replaceChildren();
    for (const t of d.catalog) {
      const option = new Option(
        `${t.name} · ${t.count} 点${t.stop ? "（" + t.stop + "）" : ""}`,
        t.name,
      );
      option.disabled = Boolean(t.stop);
      $("net").add(option);
    }
    $("net").value = d.net;
    for (const k of ["mode", "diameter", "offset"]) $(k).value = String(state.settings[k]);
    render();
  }
  function scope() {
    return {
      net: $("net").value,
      mode: $("mode").value,
      diameter: $("diameter").valueAsNumber,
      offset: $("offset").valueAsNumber,
    };
  }
  function queued() {
    if (!state) return;
    const cfg = scope();
    mask =
      cfg.net !== currentNet ||
      ["mode", "diameter", "offset"].some((k) => cfg[k] !== state.settings[k]);
    note(
      mask
        ? "设置已改动。当前图和读数仍是原结果，点「重算」应用新条件。"
        : basis() + " · " + currentNet,
    );
    enable();
  }
  for (const k of ["net", "mode", "diameter", "offset"]) {
    $(k).oninput = queued;
    $(k).onchange = queued;
  }
  $("apply").onclick = () => {
    const cfg = scope();
    if (
      !Number.isInteger(cfg.offset) ||
      cfg.offset < 0 ||
      cfg.offset > 1000 ||
      !Number.isInteger(cfg.diameter) ||
      cfg.diameter < 1 ||
      cfg.diameter > 3000
    ) {
      note("接触直径为 1 到 3000 µm，偏移为 0 到 1000 µm，都需填整数。", true);
      return;
    }
    replace(() =>
      act(async () => {
        await verify();
        const d = await ask("configure", cfg);
        present(d);
        note(basis() + " · " + d.net);
      }, true),
    );
  };
  function drawingFor(t) {
    return pads.find((p) => p.name === t.name)?.faces.find((f) => f.face === t.face);
  }
  function select(t) {
    if (!drawingFor(t)) return;
    selected = t;
    draw();
  }
  function draw() {
    const svg = $("map");
    svg.onclick = null;
    svg.replaceChildren();
    $("whole").setAttribute("aria-pressed", String(wide));
    $("lens").setAttribute("aria-pressed", String(!wide));
    for (const b of $("padList").children)
      b.setAttribute("aria-pressed", String(b.textContent === unit(selected)));
    const point = drawingFor(selected);
    if (!point) return;
    const pass = point.point && point.low >= state.radius;
    msg("face", unit(selected) + (selected.face === 2 ? " · X 镜像" : ""));
    if (wide || !point.point) {
      ContactPlot.board(
        svg,
        drawing,
        pads,
        point,
        state.targets.map((t) => t.name),
        clue,
        (name, side) => select({ name, face: side }),
      );
    } else ContactPlot.lens(svg, drawing, point, state.radius, state.settings.diameter);
    msg(
      "legend",
      pass
        ? `可落针 · ${xy(point.point)} · 保守余量 ${Math.floor((point.low - state.radius) / 1000)} µm`
        : point.reason || "当前条件下不能确认落针，请核对开窗和钻孔。",
    );
  }
  $("whole").onclick = () => {
    wide = true;
    draw();
  };
  $("lens").onclick = () => {
    wide = false;
    draw();
  };
  function render() {
    const { targets, route, review, remaining, contacts, step, history } = state;
    const next = targets.length === 2;
    clue = null;
    wide = true;
    $("padList").replaceChildren();
    const all = [];
    for (const p of pads)
      for (const f of p.faces) {
        const t = { name: p.name, face: f.face };
        all.push(t);
        put($("padList"), "button", unit(t)).onclick = () => select(t);
      }
    if (!all.length) throw Error("未找到能显示的焊盘面。");
    selected = targets[0] || all[0];
    $("targets").replaceChildren();
    targets.forEach((t, i) => {
      const b = put($("targets"), "button", "");
      put(b, "b", i + 1 + "　" + unit(t));
      put(b, "small", `${xy(t.point)}　余量 ≥ ${Math.floor(t.clearance / 1000)} µm`);
      b.onclick = () => {
        wide = false;
        select(t);
      };
    });
    on("locate", !!host && next);
    on("actions", next);
    const box = $("results");
    box.replaceChildren();
    let title = next
      ? route.next
        ? `第 ${step + 1} 笔 · ${currentNet}`
        : "换一对测点复核接触"
      : "已有测点无法再区分";
    if (!next && !remaining.length) title = contacts.length ? "先查接触" : "读数与模型不相容";
    else if (!next && remaining.length === 1)
      title = contacts.length ? "还有接触不良的可能" : "仅剩一种模型解释";
    if (!next && state.allowed === 0) title = "当前条件下没有可测对";
    msg("task", title);
    put(box, "p", `${state.allowed} / ${state.tests} 对可测　·　剩 ${remaining.length} 种板况`);
    if (!next || remaining.length <= 3) {
      if (remaining.includes("OK")) put(box, "p", "仍不能排除没有开路。");
      for (const c of state.candidates.filter((c) => c.type !== "unchanged").slice(0, 12)) {
        const desc = (c.type === "via" ? "过孔" : face(c.face) + "走线") + " · " + xy(c.at);
        const item = put(box, "button", desc);
        item.onclick = () => {
          wide = true;
          clue = c;
          select(all.find((t) => t.face === c.face) || selected);
          note("标出的是模拟截面，不是断口实测位置。");
        };
      }
      if (state.candidates.length > 12) put(box, "p", "仅列前 12 处模拟位置。");
    }
    if (contacts.length) {
      put(
        box,
        "p",
        "持续接触不良也能解释读数。请复核 " +
          contacts
            .map((loss) => loss.terminal + (loss.face ? " " + face(loss.face) : ""))
            .join("、") +
          "。",
        "warning",
      );
    }
    if (route.conflict.length)
      put(
        box,
        "p",
        "单开路模型发生冲突，请复测第 " + route.conflict.join("、") + " 笔。",
        "warning",
      );
    if (!next && !contacts.length && !remaining.length)
      put(box, "p", "暂停定位，核对探头、网表与板号，也可能存在多处故障。", "warning");
    if (!next && state.allowed < state.tests)
      put(box, "p", "落针条件限制了可用测点。核对板面、接触直径和偏移后再试。");
    if (review?.limit) put(box, "p", "接触复测达到上限。");
    if (!next && remaining.length)
      put(box, "p", "候选位置来自文件模拟。不要仅凭通断判定实物好坏。");
    msg("count", "手录 " + step + " 笔");
    $("history").replaceChildren();
    history
      .map(
        (r, i) =>
          `${i + 1}　${r.pair.join(" – ")}　${{ open: "断", closed: "通", skip: "跳过" }[r.value]}${r.faces ? " · 复测" : ""}`,
      )
      .reverse()
      .forEach((s) => put($("history"), "div", s));
    draw();
  }
  async function verify(withPins = false) {
    if (!host) return null;
    try {
      note("正在重读当前工程，核对铜层、钻孔和测点…");
      const pins = withPins ? await host.inspectPins(id) : null;
      const fresh = await host.snapshot(id);
      await ask("revalidate", fresh.bytes);
      await host.guard(id);
      return pins;
    } catch (e) {
      fail(readable(e));
      throw e;
    }
  }
  async function locate(row) {
    if (!host || locked() || mask) return;
    await act(async () => {
      const pair = await ask("terminals", row);
      const pins = await verify(true);
      await host.locate(id, pair, pins);
      note("已定位 " + pair.map((p) => p.label).join(" 和 ") + "。最小化窗口可看 PCB。");
    }, true);
  }
  $("locate").onclick = () => locate(0);
  for (const k of ["open", "closed", "skip", "undo"]) {
    $(k).onclick = () => {
      if (locked() || mask) return;
      const step = state.step;
      act(async () => {
        await verify();
        state = await ask("enter", k, step);
        render();
        note(basis() + " · " + currentNet + " · 当前累计 " + state.step + " 笔");
      }, true);
    };
  }
  function table(el, labels) {
    const grid = put(el, "table", ""),
      head = grid.createTHead().insertRow();
    labels.forEach((s) => put(head, "th", s));
    const body = grid.createTBody();
    return (cells) => {
      const row = body.insertRow();
      return cells.map((v) => put(row, "td", v));
    };
  }
  function renderCheck(d) {
    const box = $("summary"),
      proof = $("proof");
    box.replaceChildren();
    proof.replaceChildren();
    const titles = {
      agree: "这些文件的已核对通断相符",
      "check-design": "铜图与飞针一致，和存档网表不同",
      "check-copper": "铜图与其余两份数据不符",
      "check-flying": "飞针表与其余两份数据不符",
      "check-vias": "涉及过孔的连通关系不同",
      "check-warning": "当前板仍有飞线提示",
      mixed: "三种来源都需要核对",
    };
    put(box, "h1", titles[d.status]);
    const add = table(box, ["对照", "总对数", "预期通、实际断", "预期断、实际通"]);
    for (const [name, v] of [
      ["存档 → 铜图", d.designCopper],
      ["存档 → 飞针", d.designFly],
      ["飞针 → 铜图", d.flyCopper],
      ["涉及过孔", d.viaCheck],
    ]) {
      add([name, v.pairs, v.opens, v.shorts]);
    }
    put(
      box,
      "p",
      `网名变化 ${d.changed} 处，尺寸信息有限 ${d.partial} 处，按独立处理的 N/C ${d.isolated} 处。${d.flyWarning ? "当前板有飞线提示。" : ""}核对范围是文件中的端点连通，不能据此判断实物。`,
    );
    if (d.contradictions.length) {
      put(proof, "p", "焊盘对差异，最多显示 48 对。");
      const pair = table(proof, ["焊盘对", "存档", "铜图", "飞针", ...(host ? ["定位"] : [])]);
      const show = (v) => (v ? "通" : "断");
      d.contradictions.forEach((v, i) => {
        const cells = pair([
          v.pair.join(" – "),
          show(v.designClosed),
          show(v.actual),
          show(v.fly),
          ...(host ? [""] : []),
        ]);
        if (host) put(cells[4], "button", "定位").onclick = () => locate(i);
      });
    }
    note(basis() + " · 已对照独立网表");
  }
  function clearCheck() {
    retainedInput = null;
    $("summary").replaceChildren();
    $("proof").replaceChildren();
    $("ipc").value = "";
  }
  async function compare() {
    if (!ready() || !retainedInput) return;
    const isolate = $("isolate").checked;
    $("summary").replaceChildren();
    $("proof").replaceChildren();
    await act(async () => {
      await verify();
      const data = await ask("compare", retainedInput, isolate);
      renderCheck(data);
    }, true);
  }
  $("pick").onclick = () => {
    if (ready()) $("ipc").click();
  };
  $("isolate").onchange = () => compare();
  $("ipc").onchange = async () => {
    const file = $("ipc").files[0];
    if (!file || locked()) return;
    clearCheck();
    $("isolate").checked = false;
    if (!file.size || file.size > 1048576) return note("网表为空或超过 1 MiB。", true);
    try {
      retainedInput = new Uint8Array(await file.arrayBuffer());
      await compare();
    } catch {
      note("未能读取存档网表。", true);
    }
  };
  async function open(file = null) {
    await act(async () => {
      active = false;
      state = null;
      mask = false;
      id = null;
      clearCheck();
      $("isolate").checked = false;
      on("idle", false);
      on("probe", false);
      on("compare", false);
      note("正在读取制版图并核对端点…");
      let bytes;
      if (host) {
        const capture = await host.snapshot();
        id = capture.id;
        bytes = capture.bytes;
      } else {
        if (!file?.size || file.size > 8388608) throw Error("请选择 8 MiB 以内的完整制版 ZIP。");
        bytes = new Uint8Array(await file.arrayBuffer());
      }
      makeWorker();
      const d = await ask("load", bytes, mode);
      if (host) await host.guard(id);
      msg("doc", host ? id.name : "本地制版 ZIP");
      on(mode, true);
      active = true;
      if (mode === "probe") {
        present(d);
        note(basis() + " · " + d.net + " · 修改设计后请重新读取");
        report("ready", {
          nets: d.catalog.length,
          pins: pads.length,
          pairs: state.tests,
          suggestions: state.targets.length,
        });
      } else {
        note(basis() + " · " + d.pins + " 个端点 · 等待存档网表");
        report("ready", { pins: d.pins });
      }
    });
  }
  $("reopen").onclick = () => replace(() => open());
  $("openFile").onclick = () =>
    replace(() => {
      $("zip").value = "";
      $("zip").click();
    });
  $("zip").onchange = () => {
    const file = $("zip").files[0];
    if (file) open(file);
  };
  on("reopen", Boolean(host));
  on("openFile", !host);
  if (host) open();
  else note("当前未连接编辑器。可选择本地制版 ZIP，文件只在此页读取。");
})();
