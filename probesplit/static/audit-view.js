(() => {
  "use strict";
  const $ = (id) => document.getElementById(id);
  const set = (id, text) => {
    $(id).textContent = text;
  };
  const show = (id, visible = true) => {
    $(id).hidden = !visible;
  };
  const el = (tag, text, attrs = {}) => {
    const node = document.createElement(tag);
    for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, String(value));
    if (text != null) node.textContent = text;
    return node;
  };
  const button = (text, fn) => {
    const b = el("button", text, { type: "button" });
    b.addEventListener("click", fn);
    return b;
  };
  const topOfBench = () => document.querySelector(".bench").scrollIntoView({ block: "start" });
  const packet = JSON.parse($("packet").textContent);
  const publicPage = packet.public;
  const board = AuditDrawing.create($("pcb"), packet, pick);
  const fmt = board.format;
  const label = (p) => fmt(p.a) + " ↔ " + fmt(p.b);
  const connected = (yes) => (yes ? "通" : "断");
  let id,
    item,
    m,
    c,
    active = [],
    phase = 0,
    mode = "design",
    guess = "",
    step = 0;
  let filter = "changed",
    offset = 0,
    history = [],
    rowSet = [];
  const limit = 10;
  const guided = () => publicPage && id === "K04" && phase !== 2;
  const listed = (code) => Object.hasOwn(packet.cases, code);
  function launch(code) {
    id = code;
    item = packet.cases[id];
    c = item.report.counts;
    m = AuditCore.model(packet.pads, item.report);
    active = [];
    history = [];
    guess = "";
    step = 0;
    offset = 0;
    phase = publicPage && id === "K04" ? 0 : 2;
    mode = phase === 2 ? "diff" : "design";
    filter = m.different ? "changed" : "all";
    rowSet = m.filter(filter);
    set(
      "headline",
      publicPage && code === "K04" ? "同样 10 对导通，接法一样吗？" : item.title || item.outcome,
    );
    set(
      "deck",
      publicPage
        ? "点两个焊盘，比较设计和制版文件里的读数。无需安装或登录。"
        : "设计快照与制造文件逐对核对。坐标按顶视方向显示，点选两个焊盘可复核任意一对。",
    );
    set("code", publicPage ? id : "LOCAL");
    set("barTitle", publicPage ? "九焊盘挑战" : "端点与铜图核对");
    set(
      "kicker",
      publicPage ? "SplitLab   /   9 个焊盘 · 36 对" : "离线报告   /   " + c.terminals + " 个端点",
    );
    set("netCount", c.networks);
    set("regionCount", c.components);
    set("wantedOn", c.design_connected);
    set("actualOn", c.artwork_connected);
    set("lost", c.open);
    set("gained", c.short);
    set("pairTotal", "共 " + c.pairs.toLocaleString("zh-CN") + " 对，" + (c.open + c.short) + " 对改变");
    set("instruction", "点两个焊盘核对通断。放大后，可拖动查看细节。");
    set("version", "v" + packet.version);
    set("scale", board.scale);
    show("private", !publicPage);
    show("restart", publicPage);
    if (publicPage) {
      set("copyStatus", "");
      show("fallback", false);
      if (location.protocol !== "file:" && location.hash !== "#" + code) {
        try {
          window.history.replaceState(null, "", "#" + code);
        } catch {
          /* local embed */
        }
      }
    }
    $("verification").open = false;
    for (const select of [$("pinA"), $("pinB"), $("focusPin")]) {
      select.replaceChildren(...packet.pads.map((row) => el("option", fmt(row[0]), { value: row[0] })));
    }
    $("pinB").selectedIndex = 1;
    $("focusPin").value = m.witnesses[0]?.a || packet.pads[0][0];
    show("pairWarning", false);
    if (phase === 2) reveal(false);
    else update();
    board.adjust(0);
    buildCases();
  }

  function buildCases() {
    show("cases", publicPage);
    if (!publicPage) return;
    $("caseList").replaceChildren();
    for (const [key, sample] of Object.entries(packet.cases)) {
      const n = sample.report.counts;
      const b = button(null, () => {
        launch(key);
        document.querySelector(".intro").scrollIntoView({ block: "start" });
      });
      b.setAttribute("aria-pressed", String(key === id));
      b.append(
        el("b", key),
        el("small", n.components + " 组 · " + n.artwork_connected + " 对通"),
        el("span", key === "K04" ? "重做推理题 →" : sample.title),
      );
      $("caseList").append(b);
    }
  }

  function remember(p) {
    history.push(p);
    if (history.length > 96) history.shift();
  }
  function pick(name) {
    if (phase === 1) {
      phase = 0;
      guess = "";
      step = 0;
    }
    if (active.length !== 1) active = [name];
    else if (active[0] === name) active = [];
    else {
      active = [active[0], name];
      remember(m.pair(...active));
    }
    update();
  }
  function inspectPair(p, focus = true) {
    active = [p.a, p.b];
    remember(p);
    update();
    board.adjust(0);
    if (focus) topOfBench();
  }

  function update() {
    const done = phase === 2,
      p = active.length === 2 ? m.pair(...active) : null;
    for (const b of $("views").querySelectorAll("button")) {
      b.disabled = !done && b.dataset.mode !== "design";
      b.setAttribute("aria-pressed", String(mode === b.dataset.mode));
    }
    show("legendDiff", mode === "diff");
    show("details", done);
    show("print", done);
    show("choices", phase === 0 && !p);
    show("score", done);
    show("readout", !!p);
    show("next", phase === 1 || !!p || done);
    show("reveal", !done);
    show("resetPair", active.length > 0 && phase !== 1);
    show("progress", !done);
    if (p) {
      set("pair", label(p));
      set("left", connected(p.want));
      set("right", connected(p.got));
      $("right").dataset.changed = String(p.want !== p.got);
      $("pinA").value = p.a;
      $("pinB").value = p.b;
    }
    if (!done) {
      $("progress").replaceChildren(
        ...[0, 1, 2].map((n) => el("i", null, { class: n <= step ? "active" : "" })),
      );
    }
    if (active.length === 1) {
      set("step", "选点  1 / 2");
      set("question", "已选 " + fmt(active[0]));
      set("nudge", "再点一个焊盘，查看这一对的设计读数和制造图读数。重复点选可取消。");
      show("next", false);
      show("choices", false);
      show("resetPair", true);
    } else if (!done && p) {
      const hint =
        step === 1
          ? guess === "unsure"
            ? "总数没告诉我们谁和谁相连。"
            : guess === "same"
              ? "先看 A2 和 B2。"
              : ""
          : "";
      set("step", phase === 1 ? "复核  " + step + " / 2" : "自由选点");
      set(
        "question",
        p.kind === "same" ? "这一对相符" : p.kind === "open" ? "少了一对连接" : "多了一对连接",
      );
      set(
        "nudge",
        hint +
          (p.kind === "same"
            ? "这一对相同，还不能代表整块板。"
            : p.kind === "open"
              ? "图纸上两点应连在一起，铜图中却已分开。"
              : "图纸上这两点应隔离，铜图中却连在了一起。"),
      );
      set(
        "next",
        step === 0 ? "从 A2 ↔ B2 开始复核" : step === 1 ? "再查 A2 ↔ B1 →" : "揭晓全部 36 对 →",
      );
    } else if (!done) {
      set("step", "先猜一猜　/　01");
      set("question", "只看总数，能判断吗？");
      set("nudge", "两份文件都有三组、十对导通。你可以先选一个判断，也可以直接点图上的两个焊盘。");
    } else {
      set("step", publicPage ? "复盘  /  " + id : "文件核对");
      set("question", item.title || item.outcome);
      set(
        "nudge",
        item.lesson ||
          (m.different
            ? "点下方示例对，检查哪些设计网被拆开、哪些焊盘发生意外连通。"
            : item.report.positive_copper_changes.length
              ? "端点读数相同。请逐层检查标记出的正片变化。"
              : "本次端点关系和正片比较未见差异。该结果不涵盖其他制造资料及实物。"),
      );
      set("next", m.different ? "看 " + (c.open + c.short) + " 对差异 ↓" : "查看分组和铜图 ↓");
    }
    if (done) {
      if (active.length) $("focusPin").value = active[0];
      peers();
      renderTable();
    }
    board.show(item, mode, active);
  }

  function guidedStep() {
    if (!guided()) return;
    phase = 1;
    step++;
    if (step === 3) {
      reveal();
      return;
    }
    inspectPair(m.pair("A2.1", step === 1 ? "B2.1" : "B1.1"), false);
  }
  function reveal(move = true) {
    phase = 2;
    mode = "diff";
    active = [];
    const r = item.report;
    const list = $("patches");
    list.replaceChildren();
    set(
      "geometryNote",
      r.positive_copper_changes.length
        ? "选一个差异区放大。虚线框标缺铜，实线框标多铜。每类最多列出面积最大的八处。"
        : "两层正片比较没有超出 " + r.rounding_um + " µm 文件舍入范围的变化。",
    );
    for (const delta of r.positive_copper_changes) {
      delta.largest_bounds_mm.forEach((bounds, index) => {
        const [x, y, z, t] = bounds;
        const title =
          (delta.layer === 1 ? "顶层" : "底层") + (delta.kind === "missing" ? "缺铜" : "多铜");
        const b = button(title + "　" + (index + 1) + " / " + delta.regions + "　↗", () => {
          mode = "diff";
          active = [];
          update();
          board.target(bounds);
          topOfBench();
        });
        b.append(
          el("small", "中心 X " + ((x + z) / 2).toFixed(3) + " · Y " + ((y + t) / 2).toFixed(3) + " mm"),
        );
        list.append(b);
      });
    }
    const examples = $("witnesses");
    examples.replaceChildren();
    if (!m.different) examples.append(el("p", "设计与铜图的端点分组逐一相同。"));
    for (const q of m.witnesses) {
      const b = button(label(q) + "　" + AuditCore.relation[q.kind], () => inspectPair(q));
      b.append(
        el(
          "small",
          m.design.get(q.a) +
            " / " +
            m.design.get(q.b) +
            "　→　" +
            m.actual.get(q.a) +
            " / " +
            m.actual.get(q.b),
        ),
      );
      examples.append(b);
    }
    show("drc", publicPage);
    if (publicPage) {
      const drc = item.drc.map(
        (x) => ({ "Clearance Error": "间距", "Connection Error": "连接" })[x] || x,
      );
      set(
        "drc",
        "嘉立创 EDA 回读　·　" +
          item.ratlines +
          " 条飞线，" +
          (drc.length ? "DRC 报出" + drc.join("和") + "问题。" : "DRC 未报错。"),
      );
    }
    show("abstract", publicPage && id === "K04");
    set(
      "limits",
      r.grid_um.join(" / ") +
        " µm 栅格与矢量分组一致。铜边内缩和外扩各 5 µm 后分组不变。正片比较保留超过 3 µm 舍入范围的变化。这些数字只用于检查算法稳定性。",
    );
    show("isolated", r.isolated_by_request.length > 0);
    set("isolated", "按指定假设各自独立的未命名端点　" + r.isolated_by_request.join("、"));
    $("hashes").replaceChildren();
    for (const [name, hash] of [["设计快照", r.board_sha256], ...Object.entries(r.from_members)]) {
      $("hashes").append(el("div", name + " · SHA-256"), el("div", hash));
    }
    update();
    if (move) {
      board.adjust(0);
      buildCases();
    }
  }

  function peers() {
    const key = $("focusPin").value;
    const others = (groups) => {
      const name = groups.get(key);
      const found = [...groups.entries()].filter(([pin, group]) => pin !== key && name === group);
      return found.map(([pin]) => fmt(pin)).join("、") || "无其他端点";
    };
    set("designName", "设计 · " + m.design.get(key));
    set("plotName", "铜图 · " + m.actual.get(key));
    set("designPeers", others(m.design));
    set("plotPeers", others(m.actual));
  }
  function renderTable() {
    const rows = $("rows");
    rows.replaceChildren();
    for (const b of $("details").querySelectorAll("[data-filter]"))
      b.setAttribute("aria-pressed", String(b.dataset.filter === filter));
    const page = rowSet.slice(offset, offset + limit);
    for (const p of page) {
      const selected = active.length === 2 && active.includes(p.a) && active.includes(p.b);
      const tr = el("tr", null, { "data-current": selected });
      const td = el("td");
      td.append(button(label(p), () => inspectPair(p)));
      tr.append(
        td,
        el("td", connected(p.want)),
        el("td", connected(p.got)),
        el("td", AuditCore.relation[p.kind], { "data-kind": p.kind }),
      );
      rows.append(tr);
    }
    show("empty", page.length === 0);
    show("paging", rowSet.length > limit);
    $("prevRows").disabled = !offset;
    $("nextRows").disabled = offset + limit >= rowSet.length;
    set("rowCount", offset + 1 + "–" + (offset + page.length) + " / " + rowSet.length);
  }
  function events() {
    $("focusPin").addEventListener("change", peers);
    for (const b of $("views").querySelectorAll("button"))
      b.addEventListener("click", () => {
        if (phase !== 2) return;
        mode = b.dataset.mode;
        update();
      });
    for (const b of document.querySelectorAll("[data-guess]"))
      b.addEventListener("click", () => {
        guess = b.dataset.guess;
        guidedStep();
      });
    for (const b of document.querySelectorAll("[data-filter]"))
      b.addEventListener("click", () => {
        filter = b.dataset.filter;
        rowSet = m.filter(filter);
        offset = 0;
        renderTable();
      });
    $("next").addEventListener("click", () => {
      if (phase === 2) $("details").scrollIntoView({ block: "start" });
      else guidedStep();
    });
    $("reveal").addEventListener("click", () => reveal());
    $("resetPair").addEventListener("click", () => {
      active = [];
      phase = phase === 1 ? 0 : phase;
      step = 0;
      guess = "";
      update();
    });
    $("larger").addEventListener("click", () => board.adjust(1.6));
    $("smaller").addEventListener("click", () => board.adjust(1 / 1.6));
    $("fit").addEventListener("click", () => board.adjust(0));
    $("prevRows").addEventListener("click", () => {
      offset = Math.max(0, offset - limit);
      renderTable();
    });
    $("nextRows").addEventListener("click", () => {
      if (offset + limit < rowSet.length) offset += limit;
      renderTable();
    });
    $("testPair").addEventListener("click", () => {
      const a = $("pinA").value,
        b = $("pinB").value;
      show("pairWarning", a === b);
      if (a === b) {
        set("pairWarning", "需要两个不同端点。");
        return;
      }
      inspectPair(m.pair(a, b));
    });
    $("restart").addEventListener("click", () => {
      launch("K04");
      document.querySelector(".intro").scrollIntoView({ block: "start" });
    });
    $("print").addEventListener("click", () => window.print());
    $("saveResult").addEventListener("click", () => {
      const blob = new Blob([JSON.stringify(item.report, null, 2) + "\n"], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const link = el("a", "", { download: "ProbeSplit-" + id + ".json", href: url });
      document.body.append(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1500);
    });
  }

  function sharing() {
    const base = "https://qin-z-x.github.io/ProbeSplit/";
    if (location.protocol === "file:") {
      for (const a of document.querySelectorAll(".next a[href]")) {
        if (a.getAttribute("href") === "check.html") {
          a.remove();
          continue;
        }
        a.href = new URL(a.getAttribute("href"), base).href;
        a.removeAttribute("download");
      }
    }
    async function copy(text) {
      try {
        await navigator.clipboard.writeText(text);
        set("copyStatus", "已复制。请自行选择分享对象。");
        show("fallback", false);
      } catch {
        $("fallback").value = text;
        show("fallback");
        $("fallback").focus();
        $("fallback").select();
        set("copyStatus", "浏览器未允许复制，请手动复制选中的文字。");
      }
    }
    $("copyChallenge").addEventListener("click", () =>
      copy("九个焊盘，三组，十对导通。只看总数能判断接法吗？\n" + base + "check.html#K04"),
    );
    $("copyTrial").addEventListener("click", () => {
      if (!history.length && phase !== 2) {
        set("copyStatus", "先核对一对焊盘，再复制本次读数。");
        return;
      }
      copy(
        AuditCore.trialText(id, history, phase === 2 ? item.report : null) +
          "\n" +
          base +
          "check.html#" +
          id,
      );
    });
  }
  function initial() {
    if (!publicPage) return "LOCAL";
    const key = location.hash.slice(1);
    return /^K0[1-8]$/.test(key) && listed(key) ? key : "K04";
  }
  try {
    events();
    if (publicPage) sharing();
    launch(initial());
    if (publicPage) window.addEventListener("hashchange", () => launch(initial()));
  } catch (error) {
    set("failure", "核对页无法使用。请重新生成或取得完整文件。" + error.message);
    show("failure");
    document.querySelector(".bench").hidden = true;
  }
})();
