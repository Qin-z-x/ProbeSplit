/* Public board tutor. The same matrices and renderer also drive the full bench. */
(() => {
  "use strict";
  const $ = (id) => document.getElementById(id);
  const root = $("trial"),
    modal = $("ps-modal"),
    map = $("sample-map"),
    plot = $("ps-mini");
  const esc = BoardView.escape,
    data = JSON.parse($("data").textContent);
  const icons = {
    tools: "M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z",
    down: "m5 9 7 7 7-7",
    next: "m9 5 7 7-7 7",
    folder: "M3 18V5h7l2 3h8v3M3 19h16l3-8H6z",
    help: "M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0M9.5 9a2.5 2.5 0 1 1 4.1 2L12 12.5V14m0 2.7v.1",
    files: "M4 4h6l2 3h8v12H4zM4 10h16",
    board: "M4 3h16v18H4zM8 7h3v4H8zm5 7h3v3h-3zM9 11v5h4m3-9v3h-2",
    pin: "m5 19 4-5m-1-1 9-10 4 4-10 9zM4 20l-1 1",
    search: "M17 10a7 7 0 1 1-14 0 7 7 0 0 1 14 0m-2 5 6 6",
    minus: "M5 12h14",
    plus: "M5 12h14M12 5v14",
    fit: "M3 9V4h6M15 4h6v5M3 15v5h6m6 0h6v-5M9 9h6v6H9z",
    target:
      "M12 2v4m0 12v4M2 12h4m12 0h4M20 12a8 8 0 1 1-16 0 8 8 0 0 1 16 0M14 12a2 2 0 1 1-4 0 2 2 0 0 1 4 0",
    focus: "M3 8V3h5m8 0h5v5M3 16v5h5m8 0h5v-5M8 12h8m-4-4v8",
    play: "M8.5 7.5v9l8-4.5zM21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0",
    contrast: "M12 3a9 9 0 1 0 0 18 9 9 0 1 0 0-18v18m3-16v14m3-13v12",
    meter: "M4 3h16v18H4zM8 7h8v3H8zM14 15a2 2 0 1 1-4 0 2 2 0 1 1 4 0m-.6-1.4 1.5-1.5",
    undo: "M9 5 3 11l6 6m-6-6h11c5 0 7 3 7 8",
    reset: "M4 6v5h5m-5 0a8 8 0 1 1 2 6",
    shield: "M12 2 4 6v5c0 5 3 8 8 11 5-3 8-6 8-11V6zM8 12l3 3 5-6",
    close: "M5 5l14 14M5 19 19 5",
    open: "M7 14a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0m10 0a2.5 2.5 0 1 0 5 0 2.5 2.5 0 1 0-5 0M6 12l9-7",
    closed:
      "M7 12a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0m10 0a2.5 2.5 0 1 0 5 0 2.5 2.5 0 1 0-5 0M7 12h10",
    download: "M5 15v5h14v-5m-7 0V3m-5 7 5 5 5-5",
    go: "M5 12h14m-6-6 6 6-6 6",
  };
  const glyph = (k) =>
    `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round" aria-hidden="true"><path d="${icons[k]}"/></svg>`;
  const icon = (k) => `<i data-icon="${k}">${glyph(k)}</i>`;
  root.querySelectorAll("[data-icon]").forEach((n) => (n.innerHTML = glyph(n.dataset.icon)));
  const { catalog } = ProbeTrials;
  const keyList = Object.keys(catalog);
  const states = new Map();
  const blank = () => ({ rows: [], revised: false });
  const freshView = () => ({
    zoom: 1,
    pan: [0, 0],
    layer: 0,
    whole: false,
    dim: true,
    marks: null,
    focus: "",
    pin: "",
  });
  let key,
    slot,
    state,
    trial,
    board,
    view = freshView(),
    projection,
    frame,
    drag,
    noteTimer;
  const face = (p) => (p.layer === 12 ? "通孔" : p.layer === 2 ? "底层" : "顶层");
  const pad = (name) => board.pads.find((p) => p.net === trial.model.net && p.label === name);
  const label = (k) => ProbeTrials.label(trial.model, k);
  const reading = (v) => (v === "closed" ? "通" : "断");
  const mark = (v) => `<span class="ps-mark ps-${v}">${icon(v)}${reading(v)}</span>`;
  const formatPair = (pair) => pair.map(esc).join(" – ");
  const attrs = (selector, fn) =>
    root.querySelectorAll(selector).forEach((n) => n.setAttribute("aria-pressed", String(fn(n))));
  function startCase() {
    const hash = location.hash.slice(1);
    const lesson = ProbeTrials.lesson(data, ProbeEngine, hash);
    const next = lesson?.key ?? (keyList.includes(hash) ? hash : hash === "" ? "bat" : null);
    const on = Boolean(next);
    if (modal.open) modal.close();
    root.hidden = !on;
    $("full-workbench").hidden = on;
    if (!on) {
      document.title = "自由诊断 · 断点罗盘";
      return;
    }
    key = next;
    // A chapter gets its own scratch space. Visiting one never overwrites a
    // user's in-progress trial or another chapter's readings.
    slot = lesson ? hash : key;
    if (lesson) states.set(slot, { rows: lesson.rows, revised: lesson.revised, fromFilm: true });
    if (!states.has(slot)) states.set(slot, blank());
    state = states.get(slot);
    view = freshView();
    document.title = `${catalog[key].net} · ${catalog[key].title} · 断点罗盘`;
    $("ps-filter").value = "";
    $("ps-find").hidden = true;
    $("ps-tabs").innerHTML = keyList
      .map(
        (k) =>
          `<a href="#${k}" aria-current="${k === key ? "page" : "false"}" title="${catalog[k].title}">${icon("board")}${catalog[k].net}<small>${{ bat: "跨层供电", star: "三支路", loop: "并联回路" }[k]}</small></a>`,
      )
      .join("");
    let project = "",
      html = "";
    for (const [k, item] of Object.entries(catalog)) {
      if (project !== item.project) {
        project = item.project;
        html += `<div class="ps-project">${icon("down")}${icon("files")}${project}</div>`;
      }
      html += `<a href="#${k}" aria-current="${k === key ? "page" : "false"}">${icon("board")}<span><b>${item.net}</b><small>${item.title}</small></span></a>`;
    }
    $("ps-projects").innerHTML = html;
    $("ps-code").textContent = "v" + data.version + " ↗";
    $("ps-code").title = "查看源码和三例复现命令";
    $("ps-scroll").scrollTop = 0;
    window.scrollTo(0, 0);
    render();
    if (hash === "demo-pairs") matrix();
    if (hash === "demo-t2" && trial.boundary) matrix(true);
  }
  function note(message, reviewing = false) {
    root.querySelectorAll("[data-read]").forEach((button) => (button.disabled = reviewing));
    clearTimeout(noteTimer);
    const n = $("ps-note");
    n.textContent = message;
    n.hidden = !message;
    if (message)
      noteTimer = setTimeout(() => {
        note("");
        if (!root.hidden) draw();
      }, 4000);
  }
  function pinList() {
    const filter = $("ps-filter").value.trim().toUpperCase();
    const m = trial.model;
    $("ps-count").textContent = m.matrix.terminals.length;
    $("ps-pads").innerHTML =
      m.matrix.terminals
        .filter((k) => k.toUpperCase().includes(filter))
        .map((k) => {
          const p = pad(k);
          return `<button data-pin="${esc(k)}" aria-pressed="${view.pin === k}" title="定位 ${esc(k)} · ${p.xy.map((v) => v.toFixed(3)).join(", ")} mm"><i class="ps-dot ${p.layer === 1 ? "top" : p.layer === 2 ? "bot" : ""}"></i>${esc(k)}<span class="ps-spring"></span><small>${face(p)}</small></button>`;
        })
        .join("") || "<small>找不到这个测点</small>";
  }
  function mapSize() {
    const xs = board.outline.map((p) => p[0]),
      ys = board.outline.map((p) => p[1]);
    const xmin = Math.min(...xs),
      ymin = Math.min(...ys),
      xmax = Math.max(...xs),
      ymax = Math.max(...ys);
    return { xmin, ymin, xmax, ymax, w: xmax - xmin, h: ymax - ymin };
  }
  function mini() {
    const { xmin, ymin, ymax, w, h } = mapSize();
    $("ps-size").textContent = `${+w.toFixed(2)} × ${+h.toFixed(2)} mm`;
    if (!plot.clientWidth) return;
    const a = projection.xy(0, 0),
      b = projection.xy(map.clientWidth, map.clientHeight);
    const points = (pts) => pts.map(([x, y]) => [x, ymax - y + ymin].join(",")).join(" ");
    const paint = (t) =>
      t.net === trial.model.net ? (t.layer === 2 ? "#5fb6ff" : "#ffb781") : "#537084";
    let svg = `<svg viewBox="${xmin} ${ymin} ${w} ${h}" aria-hidden="true"><defs><clipPath id="ps-outline"><polygon points="${points(board.outline)}"/></clipPath></defs><polygon points="${points(board.outline)}" stroke="#97a9c0" stroke-width=".3" fill="#1b3145"/>`;
    for (const t of board.traces)
      svg += `<polyline points="${points([t.a, t.b])}" fill="none" stroke="${paint(t)}" stroke-width="${t.width}" stroke-linecap="round"/>`;
    for (const p of board.pads)
      svg += `<circle cx="${p.xy[0]}" cy="${ymax - p.xy[1] + ymin}" r="${Math.min(...p.shape.slice(1)) / 2}" fill="${paint(p)}"/>`;
    svg += `<rect x="${a[0]}" y="${ymax - a[1] + ymin}" width="${b[0] - a[0]}" height="${a[1] - b[1]}" clip-path="url(#ps-outline)" fill="#d8ebff22" stroke="#fdfcff" stroke-width="1" vector-effect="non-scaling-stroke"/></svg>`;
    plot.innerHTML = svg;
  }
  function draw() {
    if (root.hidden || !trial || !map.clientWidth) return;
    const { model, result, pair } = trial;
    const remaining = (view.marks ?? result.remaining.length <= 2) ? result.remaining : [];
    projection = BoardView.draw(map, board, model, { ...view, remaining, pair: pair || [] });
    const vs = projection.xy(map.clientWidth / 2, map.clientHeight / 2);
    if (view.pin) {
      const pt = pad(view.pin).xy;
      const x = map.clientWidth / 2 + (pt[0] - vs[0]) * projection.scale;
      const y = map.clientHeight / 2 - (pt[1] - vs[1]) * projection.scale;
      map.firstElementChild.insertAdjacentHTML(
        "beforeend",
        `<circle cx="${x}" cy="${y}" r="22" fill="none" stroke="#66e8cb" stroke-width="2.2" stroke-dasharray="4 3" pointer-events="none"/>`,
      );
    }
    attrs("[data-face]", (n) => Number(n.dataset.face) === view.layer);
    $("ps-whole").setAttribute("aria-pressed", String(view.whole));
    $("ps-dim").setAttribute("aria-pressed", String(view.dim));
    $("ps-marks").setAttribute("aria-pressed", String(view.marks ?? result.remaining.length <= 2));
    $("ps-net").textContent = trial.spec.net;
    $("ps-pos").textContent = `${Math.round(projection.scale)} px/mm`;
    mini();
  }
  function queue() {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(draw);
  }
  function fit(whole = false) {
    view = { ...freshView(), dim: view.dim, whole };
    note("");
    pinList();
    draw();
  }
  function center(pt, zoom = 1.55) {
    view = { ...view, whole: false, zoom, layer: 0, pan: [0, 0] };
    draw();
    view.pan = projection.offset(pt);
    draw();
  }
  function zoom(f, x = map.clientWidth / 2, y = map.clientHeight / 2) {
    const xy = projection.xy(x, y);
    view.zoom = Math.max(0.4, Math.min(12, view.zoom * f));
    draw();
    view.pan = projection
      .offset(xy)
      .map((v, i) => v + view.pan[i] + (i ? y - map.clientHeight / 2 : x - map.clientWidth / 2));
    draw();
  }
  function focusPin(k) {
    const p = pad(k);
    if (!p) return;
    view.focus = "";
    view.pin = k;
    pinList();
    center(p.xy);
    note(`${k}　${face(p)}　${p.xy.map((n) => n.toFixed(3)).join(", ")} mm`);
  }
  function focusFault(k) {
    const p = trial.model.sites.find((s) => s.key === k);
    if (!p) {
      fit();
      note("OK 表示模型中没有开路，不对应某个断点。");
      return;
    }
    view.pin = "";
    view.focus = k;
    pinList();
    center(p.xy, 1.4);
    attrs("[data-candidate]", (n) => n.dataset.candidate === k);
    note(`${k}　${label(k)} · 模拟截面，非实测坐标`);
  }

  function explanation() {
    const { model, result, pair, branches, sample } = trial;
    const n = state.rows.length,
      r = result.remaining;
    const questions = {
      bat: [
        "电源线不通，先量哪两点？",
        "这块裸板的 BAT 从顶层绕到底层。先量电容和插座之间，再看该查走线还是过孔。",
      ],
      star: [
        "三条支路，断的是哪一条？",
        "一支表笔固定在 A1，另一支先碰 B1，再换到 C1。两笔能排除哪条支路？",
      ],
      loop: [
        "蜂鸣器响了，两条线都好吗？",
        "A3 和 B3 之间有两条并联走线。量一次通断，看看上、下两条路径能否分开判断。",
      ],
    };
    let [heading, reason] = questions[key],
      info = "",
      after = "",
      warn = false;
    if (n) {
      if (result.state === "conflict") {
        heading = "这一笔解释不通";
        warn = true;
        reason =
          key === "loop"
            ? "任一支路断开，另一条路仍能导通。当前模型里没有一种情况会读到断。"
            : "已有读数与当前模型不相容。";
        info =
          "请复测第 " + result.conflict.join("、") + " 笔。核对接触和板号，也可能存在多处开路。";
      } else if (result.state === "unique") {
        const pick = r[0];
        const ps = state.rows.find((row) => row.pair.includes("@PS1") && row.pair.includes("C2.1"));
        heading = pick === "OK" ? "只剩无开路这一项" : pick + " · " + label(pick);
        reason =
          pick === "OK"
            ? "现有读数只符合模型中的完好板。模型未覆盖的故障仍需另查。"
            : ps && pick === "T"
              ? "C2.1 到 PS1 不通。若只有过孔失联，这一对应该仍然导通。"
              : ps && pick === "V"
                ? "C2.1 到 PS1 导通，排除了主干的模拟断点。现在只剩过孔失联。"
                : "对照各支路的通断组合，只有这个候选符合全部读数。可在下方点选候选，回到图上看位置。";
        info =
          (result.witness?.needed ? `还有 ${result.witness.needed} 对需要交叉核对。` : "") +
          "这是单处开路模型内的结果，无法给出真实断口坐标。";
      } else if (result.state === "indistinguishable") {
        if (key === "bat" && r.includes("T") && r.includes("V")) {
          heading = "停在这里，六对都分不开";
          reason =
            "主干 T 开路和过孔 V 失联，都能解释当前读数。即使把原板四个测点两两量完，仍会得到相同读数。";
          info = "把 PS1 加在主干截面与过孔之间，试量 C2.1 和 PS1。";
        } else {
          heading = "导通也不能判定两条线都好";
          reason = "上支路断、下支路断、两条都好，表笔都会读到通。仅有这两个端点，无法区分。";
          info = "换一个读数做反例。如果这次测到断，单处开路还能解释吗？";
        }
      } else {
        heading = `还有 ${r.length} 种可能`;
        reason =
          key === "bat" && state.revised && r.length === 2 && r.includes("V") && r.includes("T")
            ? "PS1 落在主干断点和过孔之间，下一笔就能区分两者。"
            : `上一笔为「${reading(state.rows[n - 1].value)}」，排除了 ${(n === 1 ? model.matrix.hypotheses.length : result.history[n - 2].remaining) - r.length} 种情况。换到图中标出的两点再测。`;
      }
    }
    if (trial.boundary) {
      warn = true;
      info = "若 PS1 和过孔之间的走线断了，所有测点也会给出同样的读数。请一并检查这段线。";
    }
    if (trial.contacts.length && !pair) {
      warn = true;
      const where = trial.contacts.join(" 或 ");
      info =
        (result.state === "conflict" ? "请复测第 " + result.conflict.join("、") + " 笔。" : "") +
        `即使板子完好，${where} 一直没接触好，也会得到同样的读数。请先换落点复测。`;
    }
    if (pair) {
      const branchesTxt = `通，剩 ${branches.closed.length} 种。断，剩 ${branches.open.length} 种。`;
      after = `<div class="ps-probes">${pair
        .map((k, i) => {
          const p = pad(k);
          return `<button data-pin="${esc(k)}" title="单击放大 ${esc(k)}"><em>${i + 1}</em><b>${esc(k)}</b><span>${face(p)}</span><small>${p.xy.map((x) => x.toFixed(2)).join(", ")}</small></button>`;
        })
        .join("")}</div>`;
      if (sample)
        after += `<button class="ps-primary" data-read="${sample}">${icon("play")}模拟一笔 · ${reading(sample)}</button>`;
      after += `<div class="ps-options">${["closed", "open"].map((v) => `<button data-read="${v}" aria-label="输入${reading(v)}，剩 ${branches[v].length} 种">${mark(v)} <small>剩 ${branches[v].length} 种</small></button>`).join("")}</div>`;
      after += `<p class="ps-after">${!sample ? "你已改变样例读数，可自行选通或断。" : n ? branchesTxt : "按样例模拟，或自己选通、断。数字是输入后剩余的候选数。"}</p>`;
    } else {
      after = `<div class="ps-replay">`;
      if (key === "bat" && !state.revised && r.includes("T") && r.includes("V")) {
        after += `<button class="ps-primary" data-revision="new">切换到加点版 · 试量 PS1 ${icon("go")}</button>`;
      } else {
        const last = state.rows.at(-1);
        const next = keyList[(keyList.indexOf(key) + 1) % keyList.length];
        after += `<button class="ps-primary" data-flip>${icon("undo")}把第 ${n} 笔改成${last.value === "closed" ? "断" : "通"}</button>
      <a class="ps-secondary" href="#${next}">下一例 · ${catalog[next].net} ${icon("go")}</a>`;
      }
      if (trial.boundary)
        after += `<button class="ps-secondary" data-boundary>加入裂纹假设 T2，比较十对读数 ${icon("go")}</button>`;
      after += "</div>";
    }
    return `${trial.badge ? `<p class="ps-result">${esc(trial.badge)}</p>` : ""}<h1>${esc(heading)}</h1><p>${esc(reason)}</p>${info ? `<p class="ps-message ${warn ? "ps-caution" : ""}">${esc(info)}</p>` : ""}${after}`;
  }
  function render() {
    trial = ProbeTrials.run(data, ProbeEngine, key, state.rows, state.revised);
    board = data.boards[trial.model.board];
    const { model, result } = trial;
    const rows = state.rows;
    $("ps-free").href = "#case-" + trial.index;
    $("ps-version").hidden = key !== "bat";
    const metrics = model.matrix.metrics;
    $("ps-distinct").innerHTML =
      `可分辨的假设对　<b>${metrics.distinguished} / ${metrics.pairs}</b>`;
    attrs(".ps-switch [data-revision]", (n) => (n.dataset.revision === "new") === state.revised);
    $("ps-diagnosis").innerHTML = explanation();
    $("ps-source").textContent = state.fromFilm
      ? "演示 · 已带入 " + rows.length + " 笔模拟读数"
      : "模拟测量";
    $("ps-undo").disabled = !rows.length;
    $("ps-total").textContent = rows.length;
    $("ps-rest").textContent = result.remaining.length + " / " + model.matrix.hypotheses.length;
    $("ps-keys").innerHTML =
      result.remaining
        .map(
          (k) =>
            `<button data-candidate="${esc(k)}" aria-pressed="false"><code>${esc(k)}</code>${esc(label(k))}</button>`,
        )
        .join("") || "<small>没有符合全部读数的候选</small>";
    $("ps-history").innerHTML =
      rows
        .map(
          ({ pair, value }, i) =>
            `<button class="ps-log" data-history="${i}" title="回看第 ${i + 1} 笔的位置"><small>${i + 1}</small><span>${formatPair(pair)}</span>${mark(value)}${icon("focus")}</button>`,
        )
        .join("") || "<small>第一笔会记在这里，可随时撤销。</small>";
    $("ps-recenter").textContent = trial.pair ? "定位表笔" : "回到网络";
    pinList();
    note("");
    draw();
  }
  function afterInput() {
    state.fromFilm = false;
    view = { ...freshView(), dim: view.dim };
    render();
    $("ps-scroll").scrollTop = 0;
    if (matchMedia("(max-width:760px)").matches && map.getBoundingClientRect().bottom < 100)
      map.scrollIntoView({ block: "center" });
  }
  function toggleVersion(revised) {
    if (key !== "bat" || state.revised === revised) return;
    const count = state.rows.length;
    state.revised = revised;
    if (!revised) state.rows = state.rows.filter((row) => !row.pair.includes("@PS1"));
    afterInput();
    note(
      count !== state.rows.length
        ? "回到原板，已移除涉及 PS1 的模拟读数"
        : count
          ? "仅对照改版效果，沿用相同测点的模拟读数"
          : "已切换样板版本",
    );
  }
  function show(title, body) {
    $("ps-modal-title").textContent = title;
    $("ps-modal-body").innerHTML = body;
    if (!modal.open) modal.showModal();
    modal.scrollTop = 0;
  }
  function matrix(boundary = false) {
    const { model, result } = boundary ? trial.boundary : trial,
      { tests, hypotheses, signature } = model.matrix;
    const keys = result.remaining.length ? result.remaining : hypotheses;
    let separating = 0;
    const rows = tests
      .map(([a, b], i) => {
        const line = state.rows.find((r) => r.pair.includes(a) && r.pair.includes(b));
        const values = keys.map((k) => signature[k][i]);
        const diff = new Set(values).size > 1;
        if (diff) separating++;
        return `<tr class="${diff ? "ps-same" : ""}"><td>${formatPair([a, b])}</td><td>${line ? mark(line.value) : "—"}</td>${values.map((v) => `<td>${v === "1" ? "通" : "断"}</td>`).join("")}</tr>`;
      })
      .join("");
    show(
      boundary ? "过孔失联，还是孔前的走线断了？" : "逐对核对读数",
      `${boundary ? "<p>保留本轮读数，把 PS1 到过孔之间的一处裂纹 T2 也列入候选。仍只假设一处开路，原试量记录不变。</p>" : ""}<p>${result.remaining.length ? "每列对应一种剩余解释。" : "当前读数与所有解释矛盾，下面显示全部假设。"}${keys.length === 1 ? "可逐行对照已记读数。" : separating ? `蓝底的 ${separating} 对测点能排除部分解释。` : `这 ${tests.length} 对测点的预测完全一样，没有一对能区分这些解释。`}破折号表示这对测点还没量。</p><div class="ps-matrix"><table><thead><tr><th>测点对</th><th>已记</th>${keys.map((k) => `<th>${esc(k)}</th>`).join("")}</tr></thead><tbody>${rows}</tbody></table></div><p>${keys.map((k) => `<code>${esc(k)}</code> ${esc(ProbeTrials.label(model, k))}`).join("　")}</p><p>${esc(board.name)} · ${esc(model.title)} · ${tests.length} 对可测端点。候选只反映已建模的位置，测量表不包含接触不良、短路或多处开路。</p>`,
    );
  }
  const videoLink = root.querySelector(".ps-film");
  function tools() {
    const items = [
      ["自由诊断", "自己选测点，导入或导出记录", "#case-" + trial.index, "meter"],
      ["测试点优化", "比较可测板面与加点收益", "#design-" + trial.index, "pin"],
      ["落针余量", "打开制版 ZIP 看可落针范围", "contact.html#bat", "target"],
      ["查裸板开路", "从铜图生成单处开路候选", "open.html", "search"],
      ["网表认版", "设计网表对照出图数据", "ipc.html#swap", "files"],
      ["检查制版包", "分层核对飞针、铜与钻孔", "inspect.html", "board"],
      ["缺铜实验", "比较原生走线与缺铜副本", "#lab-P02", "contrast"],
      ["整板测量表", "查看端点分组与误读", "netcheck.html", "closed"],
      ["工位测量", "比较固定表笔与翻板成本", "move.html", "focus"],
      ["裸板盲测", "从空表开始选下一对", "blind.html#B39", "open"],
      ["八对挑战", "有限测量能识别几种错接", "eight.html", "target"],
      ["九焊盘挑战", "看哪些复测能查出接错线", "check.html", "meter"],
      ["嘉立创 EDA 扩展", "下载本地扩展包 · 专业版 4.1.148", "ProbeSplit.eext", "download"],
      ["操作演示", "查看视频与文字步骤", videoLink.href, "play"],
      [
        "下载离线包",
        "在 GitHub 查看版本与源码",
        "https://github.com/Qin-z-x/ProbeSplit/releases/latest",
        "download",
      ],
    ];
    show(
      "工具箱",
      `<div class="ps-tool-list">${items.map(([title, desc, url, symbol]) => `<a href="${url}" ${url.endsWith(".eext") ? "download" : url.startsWith("#") ? "" : 'target="_blank" rel="noreferrer"'}>${icon(symbol)}<b>${title}</b><small>${desc}</small></a>`).join("")}</div>`,
    );
  }
  function help() {
    show(
      "怎样试量一块裸板",
      `<h3>先试测，再做反例</h3><p>选 BAT，点两次「模拟一笔」。保留 T 和 V 后，点「看依据」核对六对读数。换到增加 PS1 的版本，量第三笔并把它改成通。STAR 和 LOOP 也能直接切换，每个案例单独保留本次的读数。从视频跳入时会标明带入的模拟读数，试量记录与普通样板分开。点重置可以从空表开始。</p><h3>定位与换层</h3><p>点测点名或候选可放大查看。鼠标滚轮或加减键缩放，拖动画布或按方向键平移。按 0 回到当前网络，F 查看全板。单层模式只隐藏另一层的图形，读数仍按双层计算。</p><h3>从自己的文件开始</h3><p>用右上角「打开制版 ZIP」检查图层和落针。要查原生工程，请按<a href="https://github.com/Qin-z-x/ProbeSplit#readme" target="_blank" rel="noreferrer">项目说明 ↗</a>在本机生成报告。样板网页不上传文件，刷新后清空试量记录。</p><h3>数据范围</h3><p>仅读取已支持的双层无源裸板几何，假设断电、无装件且无外部连接。测点名和坐标取自嘉立创 EDA 工程快照。示例为文件计算与模拟，未做实物电测。开发和演示使用 AI 辅助。</p>`,
    );
  }

  root.addEventListener("click", (event) => {
    const link = event.target.closest("a");
    if (link && modal.open) modal.close();
    const btn = event.target.closest("button");
    if (!btn || btn.disabled) return;
    const ds = btn.dataset;
    if (ds.read && trial.pair) {
      state.rows.push({ pair: [...trial.pair], value: ds.read });
      afterInput();
    } else if (ds.flip !== undefined) {
      const last = state.rows.at(-1);
      last.value = last.value === "closed" ? "open" : "closed";
      afterInput();
    } else if (ds.boundary !== undefined && trial.boundary) matrix(true);
    else if (ds.revision) toggleVersion(ds.revision === "new");
    else if (ds.pin) focusPin(ds.pin);
    else if (ds.candidate) focusFault(ds.candidate);
    else if (ds.face !== undefined) {
      view.layer = Number(ds.face);
      view.pin = "";
      view.focus = "";
      pinList();
      draw();
      if (view.layer) {
        const hidden = (trial.pair || []).filter((k) => ![view.layer, 12].includes(pad(k).layer));
        note(
          hidden.length
            ? "当前层隐藏了 " + hidden.join("、") + "，切回双层可见"
            : "仅改变显示，通断仍按双层计算",
        );
      } else note("");
    } else if (ds.history !== undefined) {
      fit();
      const index = Number(ds.history),
        row = state.rows[index];
      projection = BoardView.draw(map, board, trial.model, { ...view, pair: row.pair });
      note(
        `回看第 ${index + 1} 笔 · ${formatPair(row.pair)}　${reading(row.value)} · 回看时暂停输入`,
        true,
      );
    } else {
      switch (btn.id) {
        case "ps-in":
          zoom(1.28);
          break;
        case "ps-out":
          zoom(1 / 1.28);
          break;
        case "ps-fit":
        case "ps-locate":
          fit();
          break;
        case "ps-whole":
          fit(!view.whole);
          break;
        case "ps-dim":
          view.dim = !view.dim;
          draw();
          break;
        case "ps-marks":
          view.marks = !(view.marks ?? trial.result.remaining.length <= 2);
          view.focus = "";
          draw();
          break;
        case "ps-why":
          matrix();
          break;
        case "ps-info":
          help();
          break;
        case "ps-tools":
          tools();
          break;
        case "ps-close":
          modal.close();
          break;
        case "ps-search":
          toggleSearch();
          break;
        case "ps-reset":
          states.set(slot, blank());
          state = states.get(slot);
          afterInput();
          break;
        case "ps-undo":
          state.rows.pop();
          afterInput();
          break;
      }
    }
  });
  function toggleSearch() {
    const box = $("ps-find"),
      field = $("ps-filter");
    box.hidden = !box.hidden;
    field.value = "";
    pinList();
    if (!box.hidden) field.focus();
  }
  $("ps-filter").oninput = pinList;
  $("ps-filter").onkeydown = (e) => {
    if (e.key === "Escape") {
      toggleSearch();
      $("ps-search").focus();
    }
  };
  plot.onclick = (e) => {
    if (!e.detail) {
      fit(true);
      return;
    }
    const svg = plot.firstElementChild;
    const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(svg.getScreenCTM().inverse());
    const { xmin, xmax, ymin, ymax } = mapSize();
    center(
      [Math.max(xmin, Math.min(p.x, xmax)), ymax + ymin - Math.max(ymin, Math.min(p.y, ymax))],
      view.whole ? 1 : view.zoom,
    );
  };
  map.addEventListener(
    "wheel",
    (e) => {
      if (e.ctrlKey || e.metaKey) return;
      e.preventDefault();
      const box = map.getBoundingClientRect();
      zoom(e.deltaY < 0 ? 1.16 : 1 / 1.16, e.clientX - box.left, e.clientY - box.top);
    },
    { passive: false },
  );
  map.onpointerdown = (e) => {
    if (e.button !== 0 || drag) return;
    const el = e.target.closest("[data-contact],[data-fault]");
    drag = {
      x: e.clientX,
      y: e.clientY,
      id: e.pointerId,
      pan: [...view.pan],
      target: el?.dataset,
      moved: false,
    };
    map.setPointerCapture(e.pointerId);
  };
  map.onpointermove = (e) => {
    if (!projection) return;
    if (!drag) {
      const rect = map.getBoundingClientRect();
      const values = projection.xy(e.clientX - rect.left, e.clientY - rect.top);
      $("ps-pos").textContent =
        values.map((n, i) => (i ? "Y " : "X ") + n.toFixed(2)).join("  ") + " mm";
      return;
    }
    if (drag.id !== e.pointerId) return;
    const dx = e.clientX - drag.x,
      dy = e.clientY - drag.y;
    if (!drag.moved && Math.hypot(dx, dy) < 4) return;
    drag.moved = true;
    view.pan = [drag.pan[0] + dx, drag.pan[1] + dy];
    queue();
  };
  map.onpointerup = (e) => {
    if (drag?.id !== e.pointerId) return;
    const hit = !drag.moved && drag.target;
    drag = null;
    if (hit?.contact) focusPin(hit.contact);
    if (hit?.fault) focusFault(hit.fault);
  };
  map.onlostpointercapture = map.onpointercancel = (e) => {
    if (drag?.id === e.pointerId) drag = null;
  };
  document.addEventListener("keydown", (e) => {
    if (
      root.hidden ||
      modal.open ||
      e.ctrlKey ||
      e.altKey ||
      e.metaKey ||
      e.target.closest("input,select,textarea,button,a")
    )
      return;
    const delta = {
      ArrowLeft: [28, 0],
      ArrowRight: [-28, 0],
      ArrowUp: [0, 28],
      ArrowDown: [0, -28],
    }[e.key];
    if (delta && e.target === map) {
      view.pan = view.pan.map((n, i) => n + delta[i]);
      draw();
    } else if (e.key === "0") fit();
    else if (e.key.toLowerCase() === "f") fit(!view.whole);
    else if (e.key === "-" || e.key === "_") zoom(1 / 1.3);
    else if (e.key === "+" || e.key === "=") zoom(1.3);
    else if (e.key === "/" && $("ps-search").offsetWidth) toggleSearch();
    else return;
    e.preventDefault();
  });
  window.addEventListener("hashchange", startCase);
  new ResizeObserver(queue).observe(map);
  startCase();
})();
