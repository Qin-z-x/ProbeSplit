/* The browser stores only session state. Records move through explicit files. */
(() => {
  "use strict";
  const el = (id) => document.getElementById(id),
    esc = BoardView.escape;
  const data = JSON.parse(el("data").textContent);
  const { label, mm, pair: pairName } = ProbeInsights;
  const caption = { open: "断", closed: "通", skip: "跳过" };
  const sources = { manual: "手动", simulation: "模拟", import: "导入" };
  const sessions = new Map();
  const tabs = ["bench", "design", "evidence", "overview", "lab"];
  let lab;
  const options = (items) =>
    items
      .map(([v, title]) => '<option value="' + esc(v) + '">' + esc(title) + "</option>")
      .join("");
  let model,
    board,
    engine,
    current,
    index,
    tab = "bench",
    result,
    redrawMini;
  let projection,
    view,
    tips,
    shownTips,
    nextProbe = 0,
    toastTimer;
  function toast(t) {
    el("toast").textContent = t;
    el("toast").hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => (el("toast").hidden = true), 3550);
  }
  const blank = () => ({
    rows: [],
    blocked: [],
    truth: model.truth,
    pair: [],
    focus: "",
    recheck: false,
    inject: false,
  });
  const sourceLabel = (row) => sources[row.source] + (row.inverted ? " · 记反" : "");
  function loadCase(i, nextTab = tab) {
    index = i;
    model = data.cases[i];
    shownTips = "";
    board = data.boards[model.board];
    engine = ProbeEngine.create(model, data.exact);
    if (!sessions.has(i)) sessions.set(i, blank());
    current = sessions.get(i);
    view = { layer: 0, whole: false, zoom: 1, pan: [0, 0] };
    nextProbe = 0;
    el("case").value = String(i);
    el("board-id").textContent = board.name;
    el("board-id").title = board.name;
    const m = model.matrix;
    el("metrics").innerHTML = [
      ["端点", m.terminals.length],
      ["假设", m.hypotheses.length],
      ["可辨类别", m.metrics.classes],
    ]
      .map(([k, v]) => "<span><b>" + v + "</b>" + k + "</span>")
      .join("");
    el("truth").innerHTML = options(m.hypotheses.map((k) => [k, k + " · " + label(model, k)]));
    el("truth").value = current.truth;
    el("stamp").textContent = "ProbeSplit " + data.version + "  /  " + model.model.slice(0, 10);
    el("access").open = current.blocked.length > 0;
    changeTab(nextTab);
  }
  function changeTab(name) {
    tab = name;
    const isOverview = name === "overview" || name === "lab";
    document.querySelector(".context").hidden = isOverview;
    el("export").hidden = isOverview;
    el("import").hidden = name === "lab";
    el("stamp").textContent =
      "ProbeSplit " + data.version + (isOverview ? "" : "  /  " + model.model.slice(0, 10));
    for (const key of tabs) el(key).hidden = key !== tab;
    for (const node of document.querySelectorAll("nav button")) {
      node.classList.toggle("on", node.dataset.tab === tab);
      node.setAttribute("aria-pressed", String(node.dataset.tab === tab));
    }
    if (tab === "bench") update(false);
    if (tab === "design") {
      redrawMini = ProbeInsights.showDesign(el(tab), data, model);
      redrawMini();
    }
    if (tab === "evidence") ProbeInsights.showEvidence(el(tab), data, model);
    if (tab === "overview") ProbeInsights.showOverview(el(tab), data);
    if (tab === "lab" && data.lab) {
      lab ??= ProbeLab.mount(el("lab"), data, location.hash.slice(5));
      lab.draw();
    }
  }
  const enabled = () => model.matrix.terminals.filter((n) => !current.blocked.includes(n));
  const suggestion = () => result.next || result.witness?.checks[0];
  function pickPair(useNext) {
    const active = enabled();
    const invalid = current.pair.length !== 2 || !current.pair.every((p) => active.includes(p));
    if (useNext || invalid) {
      current.pair = suggestion()
        ? [...suggestion().pair]
        : !invalid
          ? current.pair
          : active.length >= 2
            ? active.slice(0, 2)
            : [];
      nextProbe = 0;
    }
  }
  function update(useNext = true) {
    if (!current.rows.some((row) => row.source === "simulation")) current.expected = null;
    result = engine.analyze(current.rows, current.blocked, current.recheck);
    if (useNext && !result.remaining.includes(current.focus)) current.focus = "";
    pickPair(useNext);
    showSummary();
    showControls();
    showLog();
    draw();
  }
  function verdict() {
    const initial = !current.rows.length;
    const conflict = result.conflict.map((n) => "#" + n).join("、");
    const selected = result.remaining[0];
    if (result.state === "conflict" && current.recheck)
      return ["一条误读解释不了", "请重测 " + conflict + "。检查接触、板号或模型外故障。"];
    if (result.state === "unique" && current.recheck)
      return [
        selected === "OK"
          ? "复核只剩无故障"
          : "复核只剩 " + selected + " · " + label(model, selected),
        result.exact.length
          ? "整轮至多一次误读的前提下，现有记录只支持这一种假设。"
          : "仅与第 " + result.exceptions[0].row + " 条不符。请重新落针确认，原记录已保留。",
      ];
    if (current.recheck && result.state === "indistinguishable" && !result.exact.length) {
      return [
        "需复测，故障仍分不开",
        "全部候选都与第 " + result.exceptions[0].row + " 条不符。其余读数相同，不能据此唯一定位。",
      ];
    }
    switch (result.state) {
      case "unique":
        return [
          selected === "OK"
            ? "模型内仅剩无故障"
            : "模型内剩 " + selected + " · " + label(model, selected),
          result.additional
            ? "假定每笔读数正确。若有一条记反，另有 " + result.additional + " 种可能。"
            : "在本次清单中唯一。仍需复核接触与模型外故障。",
        ];
      case "blocked":
        return ["可用测量不足", "解除禁测或撤回跳过的组合，才能继续区分。"];
      case "indistinguishable":
        return result.remaining.includes("OK")
          ? ["开路也可能导通", "这些故障与无故障的指纹相同。不能据此判定正常。"]
          : ["现有测点无法区分", "剩余假设的全部读数相同。换测量顺序也无法分开。"];
      case "conflict":
        return ["读数互相矛盾", "请复测 " + conflict + "，核对探针接触、板号或多处开路。"];
      default:
        return [
          initial ? "从第一对测点开始" : "还剩 " + result.remaining.length + " 种可能",
          initial
            ? "按图放置两支表笔，输入通断。也可以在下方运行模拟。"
            : current.recheck
              ? "整轮最多一笔记反。两种答案都可能保留同一候选，重复测量时请重新落针。"
              : "选择候选编号可在图上查看断点位置。",
        ];
    }
  }
  function simulationLabel() {
    if (!current.expected) return "";
    const survives = result.remaining.includes(current.expected);
    const outcome = survives
      ? result.remaining.length === 1
        ? "与结论一致"
        : "仍在候选中"
      : "已被排除";
    return "模拟真值 " + current.expected + " · " + outcome;
  }

  function witnessText(w) {
    const step = w.checks[0];
    const head = "端点核对 " + w.known + "/" + w.total + " 对";
    const status = w.unavailable
      ? "有 " + w.unavailable + " 次受限"
      : w.needed
        ? "建议补测 " + w.needed + " 次"
        : "通断表已核齐";
    const why =
      "直接测过 " +
      w.direct +
      " 对，其余已知关系由组内连通和组间断开推得。" +
      (step
        ? "先测 " +
          pairName(step.pair) +
          "，预期" +
          caption[step.value] +
          "。若不符请复测，留意多处开路。"
        : "") +
      (w.unavailable ? "恢复禁测点或跳过的组合后才能核齐。" : "") +
      "仅适用于稳定、准确的读数。核齐也无法排除通断表相同的其他缺陷。";
    return [head + " · " + status, why];
  }
  function showSummary() {
    const [title, text] = verdict();
    const focus = current.focus;
    const f = model.sites.find((s) => s.key === focus);
    const hint = f
      ? focus + " · " + label(model, focus) + " · " + mm(f.xy)
      : focus === "OK"
        ? "OK 表示未发生清单内的开路。"
        : text;
    const count = result.remaining.length;
    const original = model.matrix.hypotheses.length;
    const summary = el("verdict");
    summary.dataset.state = result.state;
    summary.classList.toggle(
      "fragile",
      result.state === "unique" && !current.recheck && result.additional > 0,
    );
    const mode = current.rows.some((r) => r.source === "simulation")
      ? "含模拟读数"
      : !current.rows.length
        ? "准备测量"
        : "已记录 " + current.rows.length + " 次";
    const progress = result.next
      ? "STEP " + String(current.rows.length + 1).padStart(2, "0")
      : result.state === "conflict"
        ? "RECHECK"
        : result.state === "blocked"
          ? "PAUSED"
          : "RESULT";
    let html =
      '<div class="kicker">' +
      progress +
      "<span>" +
      mode +
      "</span></div>" +
      '<div class="status-title"><h1>' +
      esc(title) +
      "</h1><i>" +
      count +
      "/" +
      original +
      "</i></div>";
    if (count)
      html +=
        '<div class="chips">' +
        result.remaining
          .map(
            (k) =>
              '<button data-site="' +
              esc(k) +
              '" class="' +
              (k === focus ? "active" : "") +
              '" title="' +
              esc(label(model, k)) +
              '" aria-pressed="' +
              (k === focus) +
              '">' +
              esc(k) +
              (count === 2 ? "<span>" + esc(label(model, k)) + "</span>" : "") +
              "</button>",
          )
          .join("") +
        "</div>";
    if (current.expected) {
      const retained = result.remaining.includes(current.expected);
      html +=
        '<p class="ground-truth ' +
        (retained ? "correct" : "missed") +
        '">' +
        esc(simulationLabel()) +
        "</p>";
    }
    html += "<p>" + esc(hint) + "</p>";
    if (result.witness) {
      const [head, description] = witnessText(result.witness);
      html +=
        '<details class="partition-check"><summary>' +
        esc(head) +
        "</summary><p>" +
        esc(description) +
        "</p></details>";
    }
    if (current.recheck && result.exceptions.length) {
      html +=
        '<details class="misread-evidence" ' +
        (result.remaining.length <= 5 && result.state === "continue" ? "open" : "") +
        "><summary>逐条吻合 " +
        result.exact.length +
        " · 差一条 " +
        result.additional +
        "</summary><div>";
      if (result.exact.length) html += "<p>全吻合　" + esc(result.exact.join(" / ")) + "</p>";
      for (const item of result.exceptions)
        html += "<p>仅 #" + item.row + " 不符　" + esc(item.hypotheses.join(" / ")) + "</p>";
      html += "</div></details>";
    }
    if (result.state === "indistinguishable" && model.plan.gain)
      html += '<button class="link" data-tab="design">查看测试点优化 →</button>';
    if (result.state === "conflict")
      html += '<button class="link" id="review">查看要复测的记录 ↓</button>';
    if (result.state === "blocked" || result.witness?.unavailable)
      html += '<button class="link" id="release">恢复全部可测组合</button>';
    summary.innerHTML = html;
  }
  function showControls() {
    el("recheck").checked = current.recheck;
    el("inject").checked = !!current.inject;
    el("check-hint").textContent = current.recheck
      ? "整轮最多记反一次"
      : result.additional && !result.next
        ? "可直接复核原记录"
        : "默认每笔都准确";
    const active = enabled();
    const pair = current.pair,
      next = suggestion();
    const valid = pair.length === 2;
    const recommended = !!next && next.pair.every((p) => pair.includes(p));
    el("pair-title").textContent = !valid
      ? "至少需要两个端点"
      : recommended
        ? result.next
          ? "推荐测量"
          : "补测核对"
        : "手动选测";
    el("suggest").hidden = !next || recommended;
    el("depth").hidden = !recommended;
    el("depth").textContent = recommended
      ? next.value
        ? "按当前候选应" + caption[next.value]
        : next.worst !== null
          ? "最坏还需 " + next.worst + " 次"
          : "均衡拆分"
      : "";
    const items = active.map((n) => [n, n]);
    ["first", "second"].forEach((name, i) => {
      el(name).innerHTML = valid ? options(items) : options([["", "—"]]);
      el(name).value = pair[i] || "";
      el(name).disabled = !valid;
      el(name).title = pair[i] || "";
    });
    const split = valid
      ? engine.split(result.remaining, pair, current.recheck ? result.exact : [])
      : null;
    for (const key of ["closed", "open"]) {
      const button = el(key);
      button.disabled = !valid || result.state === "conflict" || current.rows.length >= 512;
      button.querySelector("small").textContent = !button.disabled ? "余 " + split[key].length : "";
      button.title = button.disabled
        ? ""
        : split[key].length
          ? "若" + caption[key] + "，保留 " + split[key].join(" / ")
          : "若" + caption[key] + "，与本模型冲突";
    }
    el("skip").disabled =
      !next ||
      !valid ||
      current.rows.length >= 512 ||
      current.rows.some((r) => r.value === "skip" && r.pair.every((n) => pair.includes(n)));
    el("skip").title = "跳过此组合，不改变候选集合";
    el("simulate").disabled = active.length < 2;
    el("disabled-count").textContent =
      current.blocked.length + " / " + model.matrix.terminals.length;
    el("blocks").innerHTML =
      model.matrix.terminals
        .map(
          (p, i) =>
            '<label><input type="checkbox" data-block="' +
            i +
            '"' +
            (current.blocked.includes(p) ? " checked" : "") +
            ">" +
            esc(p) +
            "</label>",
        )
        .join("") + '<p class="minor">勾选后停用该端点，已记录的读数仍参与判断。</p>';
    el("undo").disabled = !current.rows.length;
    el("clear").disabled =
      !current.rows.length &&
      !current.blocked.length &&
      !current.focus &&
      !current.recheck &&
      !current.inject;
  }
  function showLog() {
    el("row-count").textContent = String(current.rows.length);
    el("log").innerHTML = current.rows.length
      ? result.history
          .map((row, i) => {
            const conflict = result.conflict.includes(i + 1);
            return (
              '<div class="log-row' +
              (conflict ? " conflict" : "") +
              '"><span class="mono ' +
              (conflict ? "red" : "minor") +
              '">#' +
              (i + 1) +
              "</span>" +
              '<span class="mono">' +
              esc(pairName(row.pair)) +
              '</span><b class="' +
              (row.value === "open" ? "red" : row.value === "closed" ? "green" : "minor") +
              '">' +
              caption[row.value] +
              "</b><span>余 " +
              row.remaining +
              ' 种</span><span class="origin ' +
              (conflict ? "red" : "minor") +
              '">' +
              sourceLabel(current.rows[i]) +
              (conflict ? " · 请复测" : "") +
              '</span><button data-remove="' +
              i +
              '" aria-label="移除第 ' +
              (i + 1) +
              ' 条记录">移除</button></div>'
            );
          })
          .join("")
      : '<p class="empty">' +
        esc(model.guide || "从板图或下拉菜单选两个探测点，录入读数。记录仅保存在当前页面内。") +
        "</p>";
  }
  function draw() {
    if (tab !== "bench") return;
    view = ProbeTips.follow(view, current.pair);
    const face = view.layer || (view.flipped ? 2 : 1);
    tips = ProbeTips.plan(model, current.pair, face);
    const key = JSON.stringify([current.pair, face, view.layer]);
    if (shownTips !== key) {
      shownTips = key;
      el("tips").hidden = !tips;
      const hidden = tips && view.layer && tips.points.some((p) => p.side !== view.layer);
      el("tip-face").textContent = tips ? tips.title + (hidden ? " · 有落点隐藏" : "") : "";
      el("tip-face").classList.toggle(
        "mixed",
        !!tips && (!!hidden || tips.points[0].side !== tips.points[1].side),
      );
      el("tip-body").innerHTML = tips ? ProbeTips.controls(board, tips, model.tips_checked) : "";
    }
    el("flip").textContent = view.flipped ? "翻回正面" : "翻到背面";
    el("flip").setAttribute("aria-pressed", String(!!view.flipped));
    projection = BoardView.draw(el("drawing"), board, model, {
      ...view,
      tips,
      pair: current.pair,
      blocked: current.blocked,
      focus: current.focus,
      remaining: result.remaining,
    });
    for (const control of el("layers").querySelectorAll("button")) {
      const active = Number(control.dataset.layer) === view.layer;
      control.classList.toggle("on", active);
      control.setAttribute("aria-pressed", String(active));
    }
    el("fit").textContent = view.whole ? "局部" : "全板";
    el("fit").title = view.whole ? "查看目标网络" : "查看全板";
    el("zoom-in").disabled = view.zoom >= 8;
    el("zoom-out").disabled = view.zoom <= 0.35;
    el("coords").textContent =
      board.name +
      "  ·  " +
      model.net +
      "  ·  " +
      (view.whole ? "全板" : "网络") +
      " " +
      Math.round(view.zoom * 100) +
      "%";
  }
  function changePair(pos, name) {
    const pair = current.pair;
    if (!pair.length || !enabled().includes(name))
      return toast("此焊盘当前不可用，请检查禁测列表或阻焊限制。");
    if (pair[1 - pos] === name) pair[1 - pos] = pair[pos];
    pair[pos] = name;
    nextProbe = 1 - pos;
    showControls();
    draw();
  }
  function selectFault(key) {
    current.focus = key === current.focus ? "" : key;
    const point = model.sites.find((s) => s.key === current.focus);
    if (point && view.layer && point.layer !== 12 && point.layer !== view.layer) view.layer = 0;
    showSummary();
    draw();
  }
  function add(value) {
    current.rows.push({ pair: [...current.pair], value, source: "manual" });
    current.focus = "";
    update();
  }
  function simulate() {
    if (
      current.rows.some((r) => r.source !== "simulation") &&
      !confirm("本次模拟会替换此网络的当前记录。需要保留时请先导出。继续模拟吗？")
    )
      return;
    const rows = [];
    const push = (pair) => {
      const value = engine.valueAt(current.truth, pair);
      const invert = current.inject && rows.length === 0;
      rows.push({
        pair,
        value: invert ? (value === "open" ? "closed" : "open") : value,
        source: "simulation",
        ...(invert ? { inverted: true } : {}),
      });
    };
    let step = engine.analyze([], current.blocked, current.recheck);
    while (step.next && rows.length < 512) {
      push(step.next.pair);
      step = engine.analyze(rows, current.blocked, current.recheck);
    }
    // A direct check in a fully redundant network illustrates why continuity is inconclusive.
    if (!rows.length && enabled().length >= 2) push(enabled().slice(0, 2));
    current.rows = rows;
    current.expected = current.truth;
    current.pair = rows.length ? [...rows.at(-1).pair] : [];
    current.focus = "";
    update();
    toast(
      "模拟 " +
        current.truth +
        (rows[0]?.inverted ? " · 首笔已记反" : "") +
        " · " +
        rows.length +
        " 次读数已写入下方记录",
    );
  }

  function transfer(revised) {
    const from = sessions.get(model.compare.base);
    if (!from?.rows.length) return toast("先在原板运行一次模拟，或录入测量结果。");
    if (
      sessions.get(revised)?.rows.length &&
      !confirm("将覆盖加点版的现有记录。确认用原板的读数模拟重放吗？")
    )
      return;
    const rev = data.cases[revised];
    const rows = from.rows.map((r) => ({ ...r, pair: [...r.pair], source: "simulation" }));
    const blocked = [...from.blocked];
    ProbeEngine.create(rev, data.exact).analyze(rows, blocked, from.recheck);
    sessions.set(revised, {
      recheck: from.recheck,
      expected: rev.matrix.hypotheses.includes(from.expected) ? from.expected : null,
      inject: false,
      rows,
      blocked,
      pair: [],
      truth: rev.matrix.hypotheses.includes(from.truth) ? from.truth : rev.truth,
      focus: "",
    });
    loadCase(revised, "bench");
    toast("原板读数已在加点版模拟重放。请查看新的推荐组合。");
  }
  function exportLog() {
    const log = {
      schema: current.recheck ? "probesplit.log/2" : "probesplit.log/1",
      ...(current.recheck ? { policy: "one-error" } : {}),
      model: model.model,
      net: model.net,
      blocked: current.blocked,
      readings: current.rows,
    };
    download(JSON.stringify(log, null, 2) + "\n", "application/json", ".json");
  }
  function download(content, type, suffix) {
    const link = document.createElement("a");
    const url = URL.createObjectURL(new Blob([content], { type }));
    link.href = url;
    link.download =
      "probesplit-" +
      model.net.replace(/[^a-zA-Z0-9_-]+/g, "_") +
      "-" +
      model.model.slice(0, 8) +
      suffix;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
  }
  async function importLog() {
    const file = el("file").files[0];
    el("file").value = "";
    if (!file) return;
    try {
      if (file.size > 2 * 1024 * 1024) throw Error("记录文件超过 2 MiB");
      const text = new TextDecoder("utf-8", { fatal: true }).decode(await file.arrayBuffer());
      const raw = ProbeEngine.decodeLog(text);
      const dest = data.cases.findIndex((c) => c.model === raw?.model && c.net === raw?.net);
      if (dest < 0) throw Error("当前诊断台没有匹配的板卡、测点或截面清单。");
      const target = data.cases[dest];
      const restored = ProbeEngine.create(target, data.exact).parse(raw);
      if (
        sessions.get(dest)?.rows.length &&
        !confirm("将替换 “" + target.title + "” 的现有记录。确认导入吗？")
      )
        return;
      sessions.set(dest, { ...restored, inject: false, pair: [], truth: target.truth, focus: "" });
      loadCase(dest, "bench");
      toast("已用本机求解器重算 " + restored.rows.length + " 条记录");
    } catch (err) {
      toast(err instanceof SyntaxError ? "请选择有效的 JSON 记录。" : err.message);
    }
  }
  async function copySummary() {
    const [title, message] = verdict();
    const text = [
      board.name + " / " + model.net + " / " + model.model.slice(0, 12),
      "断电裸板 · 仅考虑清单内单处开路或无故障",
      current.recheck ? "复核模式 · 全部读数合计最多一条记反" : "普通模式 · 假定每条读数准确",
      ...result.history.map(
        (r, i) =>
          "#" +
          (i + 1) +
          "  " +
          pairName(r.pair) +
          "  " +
          caption[r.value] +
          " [" +
          sourceLabel(current.rows[i]) +
          "]",
      ),
      title + "。" + message,
      simulationLabel(),
      ...result.exceptions.map((r) => "仅与第 " + r.row + " 条不符　" + r.hypotheses.join(" / ")),
      result.remaining.map((k) => k + " " + label(model, k)).join(" / "),
      result.next ? "建议测量 " + pairName(result.next.pair) : "",
      ...(result.witness ? witnessText(result.witness) : []),
      current.blocked.length ? "禁测 " + current.blocked.join("、") : "",
    ]
      .filter(Boolean)
      .join("\n");
    try {
      await navigator.clipboard.writeText(text);
      toast("已复制诊断结论与读数来源");
    } catch {
      const area = document.createElement("textarea");
      area.value = text;
      area.readOnly = true;
      el("intro-body").innerHTML =
        "<h2>复制结论</h2><p>浏览器未允许直接复制。请选择下列文字后复制。</p>";
      el("intro-body").append(area);
      el("intro").showModal();
      area.select();
    }
  }
  function intro() {
    el("intro-body").innerHTML =
      '<div class="kicker">PROBESPLIT · QUICK START</div><h2>从一块断电裸板开始</h2>' +
      "<p>仅适用于没有装元件、没有外部连接的双层裸板。每次考虑一个指定截面开路或一个过孔失联，也保留无故障的可能。</p><ol>" +
      "<li>选择网络。橙色代表顶层，蓝色代表底层。图中菱形是考虑的断点，圆环是探针。</li>" +
      "<li>展开“落针位置”看白心标记，通孔要落在焊环上。点击小图定位。板图的顶层和底层按钮只切换显示，点“翻到背面”才会左右镜像。坐标始终沿用原设计。</li>" +
      "<li>按图测量或用下拉框自选。点击“通”或“断”，按钮里的数字是对应结果会留下的假设数。跳过只移除此测量组合。</li>" +
      "<li>模型内只剩一个分组时，端点核对会建议补测。若读数和预期不符，请复测并检查是否有多处开路。核齐后仍不能排除通断表相同的其他缺陷。</li>" +
      "<li>没有实物时选一个故障，按“运行”模拟完整过程。切换网络会保留当前记录。关闭页面或刷新前请导出。</li>" +
      "<li>怀疑接触不良时打开“一次误读复核”，允许整轮有一条通断读数记反。不能排除持续接触不良。“首笔故意记反”只影响下一轮模拟，求解器不会利用这个标记。</li>" +
      "<li>如仍有歧义，查看“测试点优化”。在“验证与说明”里可核对指纹、假设位置与模拟依据。</li></ol>" +
      "<p>" +
      esc(model.guide) +
      "</p>";
    el("intro").showModal();
  }

  // Buttons with data attributes also appear inside the two report views.
  document.addEventListener("click", (e) => {
    const target = e.target.closest("button");
    if (!target || target.disabled || target.closest("#trial")) return;
    const ds = target.dataset;
    if (ds.tab) changeTab(ds.tab);
    if (ds.case !== undefined) loadCase(Number(ds.case), "bench");
    if (ds.plan !== undefined) loadCase(Number(ds.plan), "design");
    if (ds.transfer !== undefined) transfer(Number(ds.transfer));
    if (ds.locate !== undefined) {
      changeTab("bench");
      view = { layer: 0, whole: false, zoom: 1, pan: [0, 0] };
      current.focus = "";
      selectFault(ds.locate);
      if (!result.remaining.includes(ds.locate)) toast("此处已由现有读数排除，仅查看位置。");
    }
    if (ds.site !== undefined) selectFault(ds.site);
    if (ds.layer !== undefined) {
      view.layer = Number(ds.layer);
      draw();
    }
    if (ds.tip !== undefined && tips) {
      const loc = tips.points[Number(ds.tip)];
      view.focusedPair = [...current.pair];
      view.flipped = loc.side === 2;
      view.layer = loc.side;
      view.whole = false;
      view.pan = [0, 0];
      view.zoom = 1;
      draw();
      view.zoom = Math.max(1.5, Math.min(8, 85 / projection.scale));
      view.pan = projection.offset(loc.xy).map((v) => v * view.zoom);
      draw();
      const map = el("drawing");
      if (map.getBoundingClientRect().top < 0) map.scrollIntoView({ block: "center" });
    }
    if (ds.remove !== undefined) {
      current.rows.splice(Number(ds.remove), 1);
      update();
    }
    if (
      ds.case !== undefined ||
      ds.plan !== undefined ||
      ds.transfer !== undefined ||
      ds.locate !== undefined ||
      ds.tab
    )
      window.scrollTo(0, 0);
    if (target.id === "review") el("log").scrollIntoView({ block: "center" });
    if (target.id === "release") {
      current.blocked = [];
      current.rows = current.rows.filter((row) => row.value !== "skip");
      update();
    }
  });
  el("case").onchange = (e) => loadCase(Number(e.target.value));
  el("truth").onchange = (e) => (current.truth = e.target.value);
  el("blocks").onchange = (e) => {
    const key = model.matrix.terminals[Number(e.target.dataset.block)];
    current.blocked = e.target.checked
      ? [...current.blocked, key]
      : current.blocked.filter((n) => n !== key);
    update();
    el("blocks")
      .querySelector('[data-block="' + e.target.dataset.block + '"]')
      ?.focus({ preventScroll: true });
  };
  el("first").onchange = (e) => changePair(0, e.target.value);
  el("second").onchange = (e) => changePair(1, e.target.value);
  el("suggest").onclick = () => update();
  el("simulate").onclick = simulate;
  el("inject").onchange = (e) => {
    current.inject = e.target.checked;
    showControls();
  };
  el("recheck").onchange = (e) => {
    current.recheck = e.target.checked;
    current.focus = "";
    update();
    toast(
      current.recheck
        ? "已按整轮最多一条误读复核，原读数保留。"
        : "恢复普通模式，按每条读数都准确重算。",
    );
  };
  for (const value of Object.keys(caption)) el(value).onclick = () => add(value);
  el("undo").onclick = () => {
    current.rows.pop();
    update();
  };
  el("clear").onclick = () => {
    if (
      current.rows.some((r) => r.source !== "simulation") &&
      !confirm("重置此网络的全部读数和禁测选择吗？")
    )
      return;
    sessions.delete(index);
    loadCase(index);
  };
  el("guide").onclick = intro;
  el("intro-close").onclick = () => {
    el("intro").close();
    changeTab("bench");
  };
  el("copy").onclick = copySummary;
  el("import").onclick = () => el("file").click();
  el("file").onchange = importLog;
  el("export").onclick = exportLog;

  function zoom(amount, anchor = [0, 0]) {
    const level = Math.min(8, Math.max(0.35, view.zoom * amount));
    view.pan = view.pan.map((a, i) => anchor[i] + ((a - anchor[i]) * level) / view.zoom);
    view.zoom = level;
    draw();
  }
  function fit(whole) {
    delete view.focusedPair;
    view.whole = whole;
    view.zoom = 1;
    view.pan = [0, 0];
    draw();
  }
  el("zoom-in").onclick = () => zoom(1.32);
  el("zoom-out").onclick = () => zoom(1 / 1.32);
  el("fit").onclick = () => fit(!view.whole);
  el("reset-map").onclick = () => {
    view.layer = 0;
    fit(false);
  };
  el("flip").onclick = () => {
    view.flipped = !view.flipped;
    view.pan = [-view.pan[0], view.pan[1]];
    draw();
  };
  el("save-tips").onclick = () => {
    if (!tips) return;
    download(ProbeTips.card(board, model, tips), "image/svg+xml;charset=utf-8", "-tips.svg");
    toast("落针卡含板图与坐标，仅向有权查看者分享。");
  };
  const map = el("drawing");
  let drag;
  map.onpointerdown = (e) => {
    if (!e.isPrimary || e.button !== 0) return;
    drag = {
      start: [e.clientX, e.clientY],
      id: e.pointerId,
      pan: view.pan,
      moved: false,
      hit: e.target.closest("[data-contact],[data-fault]")?.dataset,
    };
    map.setPointerCapture(e.pointerId);
  };
  map.onpointermove = (e) => {
    if (!e.isPrimary) return;
    if (drag) {
      const dx = e.clientX - drag.start[0],
        dy = e.clientY - drag.start[1];
      if (Math.hypot(dx, dy) > 3) drag.moved = true;
      if (drag.moved) {
        view.pan = [drag.pan[0] + dx, drag.pan[1] + dy];
        draw();
      }
    }
    const r = map.getBoundingClientRect();
    const [x, y] = projection.xy(e.clientX - r.left, e.clientY - r.top);
    el("coords").textContent = "X " + x.toFixed(3) + "   Y " + y.toFixed(3) + " mm";
  };
  map.onpointerup = (e) => {
    if (!drag || drag.id !== e.pointerId) return;
    const { hit, moved } = drag;
    drag = undefined;
    if (moved) return;
    if (hit?.contact !== undefined) changePair(nextProbe, hit.contact);
    if (hit?.fault !== undefined) selectFault(hit.fault);
  };
  map.onlostpointercapture = map.onpointercancel = (e) => {
    if (e.pointerId === drag?.id) drag = undefined;
  };
  map.addEventListener(
    "wheel",
    (e) => {
      if (e.ctrlKey || e.metaKey) return;
      e.preventDefault();
      const rect = map.getBoundingClientRect();
      zoom(e.deltaY > 0 ? 0.84 : 1.19, [
        e.clientX - rect.left - rect.width / 2,
        e.clientY - rect.top - rect.height / 2,
      ]);
    },
    { passive: false },
  );
  map.onkeydown = (e) => {
    const keys = {
      ArrowUp: [0, -24],
      ArrowDown: [0, 24],
      ArrowLeft: [-24, 0],
      ArrowRight: [24, 0],
    };
    if (Object.hasOwn(keys, e.key)) {
      e.preventDefault();
      view.pan = view.pan.map((x, i) => x + keys[e.key][i]);
      draw();
    } else if (e.key === "+" || e.key === "=") zoom(1.32);
    else if (e.key === "-") zoom(1 / 1.32);
    else if (e.key === "0") fit(false);
  };
  el("case").innerHTML = options(data.cases.map((c, i) => [i, c.title]));
  el("summary-nav").hidden = !data.inventory.length;
  el("lab-nav").hidden = !data.lab;
  function routeBench() {
    if (data.lab && el("trial") && !el("trial").hidden) return;
    const initial = Number(location.hash.match(/^#(?:case|design)-(\d+)$/)?.[1]);
    const hasCase = Number.isInteger(initial) && initial >= 0 && initial < data.cases.length;
    loadCase(
      hasCase ? initial : 0,
      hasCase
        ? location.hash.startsWith("#design-")
          ? "design"
          : "bench"
        : data.lab && /^#lab(?:-[MP]\d\d)?$/.test(location.hash)
          ? "lab"
          : location.hash === "#overview" && data.inventory.length
            ? "overview"
            : data.initial,
    );
    if (data.lab) window.scrollTo(0, 0);
  }
  routeBench();
  if (data.lab) window.addEventListener("hashchange", routeBench);
  new ResizeObserver(() => {
    if (model && map.clientWidth) draw();
  }).observe(map);
  window.addEventListener("resize", () => {
    if (tab === "design") redrawMini();
  });
})();
