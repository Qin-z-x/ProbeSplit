/* All replay addresses contain only public net-pair ranks and a condition. */
(() => {
  "use strict";
  const E = EightChecks,
    D = FabGap;
  const $ = (id) => document.getElementById(id);
  const put = (id, value) => {
    $(id).textContent = value;
  };
  const hide = (id, hidden = true) => {
    $(id).hidden = hidden;
  };
  const toggle = (b, on) => b.setAttribute("aria-pressed", String(!!on));
  const el = (name, txt, cls = "") => {
    const n = document.createElement(name);
    n.className = cls;
    n.textContent = txt;
    return n;
  };
  const button = (txt, fn, cls = "") => {
    const b = el("button", txt, cls);
    b.onclick = fn;
    return b;
  };
  const pad = (i) => String(i).padStart(2, "0");
  const match = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);
  const plus = (n) => (n > 0 ? "+" + n : String(n));
  const labels = {
    gained: "新发现",
    lost: "新漏掉",
    missed: "全漏项",
    unsure: "不计分",
    every: "全部",
  };
  let data, plan, order, preset, columns, config, events, base, score, delta;
  let selected = [],
    slot = 0,
    trial = 8,
    revealed = false,
    detail = true,
    wire = true,
    guess = "";
  let category = "every",
    indices = [],
    filters = {},
    memory = [],
    bridgeWorker,
    watchdog;
  const rank = (id) => order.indexOf(id) + 1;
  const pair = (id) => {
    const r = plan.rows[id];
    return plan.nets[r.a].name + " ↔ " + plan.nets[r.b].name;
  };
  const edge = (id) => D.microns(plan.rows[id].all.distance) + " µm";
  const href = () => E.replayKey(order, config.key, trial, selected);
  const publicUrl = () => "https://qin-z-x.github.io/ProbeSplit/eight.html" + href();
  const changed = (a, b) => E.diff(a, b);
  const chosenIndices = (code) =>
    selected.map((v, i) => (code & (1 << i) ? i + 1 : null)).filter(Boolean);
  function prepare(key) {
    config = E.conditions.find((c) => c.key === key);
    events = data.runs[key];
    columns = E.columns(events, order.length);
    base = E.score(events, order.length, preset.all);
  }
  function begin() {
    revealed = false;
    selected = preset.all.slice();
    prepare("base");
    memory = [];
    guess = "";
    slot = 0;
    trial = 8;
    detail = wire = true;
    hide("reveal");
    hide("restart");
    hide("opening", false);
    hide("steps");
    hide("introChoices", false);
    $("firstDock").append($("figure"));
    $("principle").open = false;
    $("ninth").open = false;
    put("fullCount", order.length);
    put("initialScore", base.detected + " / " + base.stable);
    for (const [name, id] of [
      ["out", order[0]],
      ["in", order[8]],
    ]) {
      put(name === "out" ? "outgoing" : "incoming", pair(id));
      put(name + "Length", edge(id));
    }
    put(
      "caution",
      "默认在原图副本上一次加一条 60 µm 宽的线。" +
        order.length +
        " 次里有 " +
        (order.length - base.stable) +
        " 次边界不稳定，不计分。未实物电测。",
    );
    illustrate();
  }
  function renderImage() {
    if (!data) return;
    const event = events[trial],
      row = plan.rows[event.id];
    if (!config.kind) return;
    FabGapMap.draw(
      $("board"),
      data.board,
      plan,
      row,
      config.kind,
      wire && event.affected ? event : null,
      detail ? 1 : 0,
    );
  }
  function illustrate() {
    const ev = events[trial],
      row = plan.rows[ev.id],
      s = row[config.kind];
    const meaningful = !!(s && ev.affected);
    toggle($("case1"), trial === 0);
    toggle($("case9"), trial === 8);
    put("caseTag", "#" + pad(trial + 1));
    put("caseName", pair(ev.id));
    hide("board", !s);
    hide("abstract", !!s);
    hide("zoom", !s);
    hide("wire", !meaningful);
    put("wire", wire ? "隐去红线" : "显示红线");
    put("zoom", detail ? "看全板" : "看近处");
    const a = plan.nets[row.a].name,
      b = plan.nets[row.b].name;
    if (s) {
      const face = s.face === 1 ? "顶面" : "底面";
      let extra = "";
      if (meaningful && wire)
        extra = ev.touched
          .filter((i) => i !== row.a && i !== row.b)
          .map((i) => plan.nets[i].name)
          .join("、");
      put("mapNames", face + " · 黄 " + a + "　蓝 " + b + (extra ? "　橙 " + extra : ""));
      put("abstract", "");
      $("board").setAttribute(
        "aria-label",
        face +
          "，" +
          pair(ev.id) +
          "，边距 " +
          D.microns(s.distance) +
          " 微米。" +
          (wire && meaningful ? "模拟线宽 " + D.microns(ev.width) + " 微米。" : "未显示加线。"),
      );
    } else {
      $("abstract").replaceChildren(el("span", a), el("strong", "＋"), el("span", b));
      put("mapNames", "抽象合并两张网 · 不采用几何直线");
    }
    renderImage();
    if (!revealed) {
      put("verdict", "第 " + (trial + 1) + " 对 · 相距 " + edge(ev.id));
      put(
        "explain",
        "红线是假设多出来的铜。每次都从原图开始，只加一条。可以切换两对网，看看线从哪里经过。",
      );
      return;
    }
    const code = score.signature[trial],
      old = base.signature[trial];
    const evidence =
      code === null
        ? "两种边界的通断分组不一致"
        : code
          ? "第 " + chosenIndices(code).join("、") + " 笔能发现"
          : "八笔全都看不出变化";
    const lead =
      code === null
        ? "不计分"
        : code && !old
          ? "新发现"
          : !code && old
            ? "新漏掉"
            : code
              ? "两份名单都发现"
              : "两份名单都漏掉";
    put("verdict", lead + " · " + evidence);
    if (code === null) {
      put(
        "explain",
        "把铜边分别内缩和外扩 5 µm 后结论不同。保留原图位置，不画未经确认的线，也不计入分母。",
      );
      return;
    }
    const other = ev.touched
      .filter((i) => i !== row.a && i !== row.b)
      .map((i) => plan.nets[i].name);
    const impact = other.length ? "还连到 " + other.join("、") + "。" : "只连到这两张网。";
    const occurrences = score.signature.filter((q) => q === code).length;
    const comparison = code
      ? "本组有 " + occurrences + " 道题给出相同的八笔读数。"
      : "这次和没有短接时的读数相同。";
    put("explain", impact + ev.different + " 对端点通断变化。" + comparison);
  }
  function viewCase(index) {
    if (!Number.isInteger(index) || index < 0 || index >= order.length) return;
    trial = index;
    detail = wire = true;
    if (revealed) {
      showSlots();
      showNumbers();
      remember();
    }
    illustrate();
  }
  function showResult() {
    const gained = delta.gained.length,
      lost = delta.lost.length;
    const limit = data.curve[E.LIMIT].maximum;
    const intro = match(selected, preset.all);
    const isBase = config.key === "base";
    const reached = isBase && score.detected === limit;
    const label = "相对铜边前八";
    const actual = Math.sign(score.detected - base.detected);
    const correct = { more: 1, same: 0, less: -1 };
    let tag = guess ? (correct[guess] === actual ? "猜中了" : "再看这两个例子") + "　/　" : "";
    put("source", tag + config.title + "　·　" + label);
    let title;
    if (intro) title = "从八对最近的网开始";
    else if (!gained && !lost) title = "两份清单发现了同一批短接";
    else
      title = "新发现 " + gained + " 次，" + (lost ? "也漏了 " + lost + " 次" : "没丢掉原来的发现");
    put("resultTitle", title);
    const change = score.detected - base.detected;
    const compare = intro
      ? "点一笔换对，看看成绩和漏项怎么变。"
      : change === 0
        ? "总数相同。"
        : "从 " +
          base.detected +
          " 次变为 " +
          score.detected +
          " 次，净变化 " +
          plus(change) +
          "。";
    const second = reached
      ? "已到默认题库的八笔上限。"
      : isBase
        ? "点下方题号可以逐条查对。"
        : "试验条件改变了，八笔保持不变。";
    const swapped = match(selected, E.swap(preset.all, 0, order[8], order.length));
    const summary = swapped ? "用 " + pair(order[8]) + " 换掉 " + pair(order[0]) + "。" : "";
    put("resultNote", summary + compare + second);
    put("compared", "本次发现 / 可判定");
    put("found", score.detected);
    put("total", " / " + score.stable);
    put(
      "unseen",
      "漏掉 " +
        (score.stable - score.detected) +
        " 次　不计 " +
        (order.length - score.stable) +
        " 次",
    );
    put(
      "pattern",
      score.detected +
        " 次发现中有 " +
        score.patterns +
        " 种不同读数，其中 " +
        score.unique +
        " 种在本组只出现一次。发现短接仍可能定位不到具体位置。",
    );
    put(
      "caution",
      "题号固定按全部铜边排序。新发现、新漏掉均相对同条件下的「铜边前八」。模拟长线可能同时连入其他网，题库分数不能解释成真实检出率。未实物电测。",
    );
  }
  function showSlots() {
    const code = score.signature[trial];
    const nodes = selected.map((id, i) => {
      const active = !!(code & (1 << i));
      const b = button("", () => pickSlot(i, true), "slot" + (active ? " lit" : ""));
      const mark = active ? "发现" : code === null ? "待定" : "断开";
      b.setAttribute("aria-label", "第 " + (i + 1) + " 笔 " + pair(id) + "，" + mark);
      b.append(el("span", pad(i + 1)), el("strong", pair(id)), el("small", mark));
      toggle(b, i === slot);
      return b;
    });
    $("slots").replaceChildren(...nodes);
    $("undo").disabled = !memory.length;
    document
      .querySelectorAll("[data-preset]")
      .forEach((b) => toggle(b, match(preset[b.dataset.preset], selected)));
  }
  function preview() {
    if (!$("choice").value) {
      $("apply").disabled = true;
      put("preview", "选好下一对后显示预计变化。");
      return;
    }
    const id = Number($("choice").value);
    const next = E.swap(selected, slot, id, order.length);
    const result = E.score(events, order.length, next);
    const delta = changed(score, result);
    $("apply").disabled = id === selected[slot];
    put(
      "preview",
      id === selected[slot]
        ? "这对网已在当前行。"
        : "若换这一笔，预计 " +
            result.detected +
            " 次。新发现 " +
            delta.gained.length +
            "，新漏掉 " +
            delta.lost.length +
            "。",
    );
  }
  function loadChoices(suggest) {
    put("slotTitle", "替换第 " + (slot + 1) + " 笔");
    const choices = order.filter((id) => !selected.includes(id));
    const old = $("choice").value;
    const items = choices.map(
      (id) => new Option("#" + pad(rank(id)) + "   " + pair(id) + "   ·  " + edge(id), String(id)),
    );
    $("choice").replaceChildren(new Option("选择另一对网…", ""), ...items);
    if (suggest) {
      const totals = E.replacements(columns, selected, slot);
      const preferred = choices.reduce(
        (best, id) => (totals[id] > totals[best] ? id : best),
        choices[0],
      );
      $("choice").value = String(preferred);
    } else if (old && choices.includes(Number(old))) $("choice").value = old;
    preview();
  }
  function pickSlot(i, focus) {
    slot = i;
    showSlots();
    loadChoices(false);
    if (focus) $("slots").children[i].focus({ preventScroll: true });
  }
  function showNumbers() {
    showFollowup();
    const items = indices.map((i) => {
      const code = score.signature[i],
        was = base.signature[i];
      const type =
        code === null
          ? "uncertain"
          : code && !was
            ? "gain"
            : !code && was
              ? "loss"
              : code
                ? "detected"
                : "miss";
      const b = button(
        pad(i + 1),
        () => {
          viewCase(i);
          $("numbers").querySelector('[aria-pressed="true"]').focus({ preventScroll: true });
        },
        "number " + type,
      );
      b.title =
        "第 " +
        (i + 1) +
        " 题 · " +
        pair(order[i]) +
        " · " +
        (code === null ? "不计分" : code ? "有变化" : "未发现");
      b.setAttribute("aria-label", b.title);
      toggle(b, i === trial);
      return b;
    });
    $("numbers").replaceChildren(...items);
    $("prev").disabled = $("next").disabled = indices.length <= 1;
    put(
      "caption",
      indices.length > 1
        ? "点题号看模拟位置。绿为发现，橙为漏项，斜线为不计分。"
        : "这组只有一题。试试其他分类。",
    );
  }
  function showFollowup() {
    const extra = E.followup(events, order, score.signature, trial);
    hide("ninth", !extra);
    if (!extra) return;
    const group = $("nextGroups");
    group.replaceChildren();
    const { size, pair: id, clean, connected, open } = extra;
    put(
      "whyNinth",
      size > 1
        ? "有 " + size + " 种情况读数相同。第九笔查哪里？"
        : "这组读数只出现一次，能下结论吗？",
    );
    if (id === null) {
      put(
        "nextExplanation",
        size === 1
          ? "这八笔在本组题库中能区分出当前题，题库之外仍可能有其他原因。"
          : "这些题连通的网对完全相同。即使检查全部网对，也无法仅靠通断找出具体位置。",
      );
      return;
    }
    const origin = clean ? "全断开也可能是原图。" : "";
    put(
      "nextExplanation",
      origin +
        "再查 " +
        pair(id) +
        "，可把候选分为 " +
        connected.length +
        " 和 " +
        (open.length + Number(clean)) +
        " 种。选题号看铜图。",
    );
    for (const [title, list] of [
      ["变通", connected],
      ["仍断", open],
    ]) {
      const section = el("div", "", "candidates");
      section.append(el("strong", title));
      if (clean && list === open) section.append(el("span", "原图"));
      for (const i of list) {
        const b = button(pad(i + 1), () => {
          chooseCategory(indices.includes(i) ? category : "every", i);
          $("caseName").focus({ preventScroll: true });
          $("figure").scrollIntoView({ block: "start" });
        });
        b.setAttribute(
          "aria-label",
          "第九笔" + title + "，对照第 " + (i + 1) + " 题 " + pair(order[i]),
        );
        toggle(b, i === trial);
        section.append(b);
      }
      group.append(section);
    }
  }
  function chooseCategory(name, requested) {
    if (!filters[name]?.length) return;
    category = name;
    indices = filters[category];
    document.querySelectorAll("[data-filter]").forEach((b) => {
      const k = b.dataset.filter;
      toggle(b, k === name);
      b.disabled = !filters[k].length;
      b.textContent = labels[k] + " " + filters[k].length;
    });
    viewCase(indices.includes(requested) ? requested : indices[0]);
  }

  function showConditions() {
    const results = E.conditions.map((c) => {
      const v = E.score(data.runs[c.key], order.length, selected);
      const b = button("", () => {
        guess = "";
        prepare(c.key);
        renderExperiment(trial);
        $("conditions").querySelector('[aria-pressed="true"]').focus({ preventScroll: true });
      });
      toggle(b, c.key === config.key);
      b.append(
        el("span", c.title),
        el("strong", v.detected + " / " + v.stable),
        el("small", "不计 " + (order.length - v.stable) + " 次"),
      );
      return b;
    });
    $("conditions").replaceChildren(...results);
    put(
      "conditionText",
      config.key === "ideal"
        ? "只允许目标两网相连时，105 种变化里任何八笔都只能发现 8 种。其他试验里能多发现，往往因为一条线碰到了更多网。"
        : "当前为「" +
            config.title +
            "」。分母只取两种边界分组一致的模拟。变化在同一块板上复算，不能代表其他板。",
    );
  }
  function remember() {
    hide("fallback");
    put("copied", "");
    try {
      history.replaceState(null, "", revealed ? href() : location.pathname + location.search);
    } catch {
      /* The share button also works with read-only local HTML. */
    }
  }
  function renderExperiment(index, message = "") {
    score = E.score(events, order.length, selected);
    put(
      "currentScore",
      (message || config.title + " · 当前发现 ") + score.detected + " / " + score.stable,
    );
    delta = changed(base, score);
    const every = order.map((_, i) => i);
    filters = {
      ...delta,
      missed: every.filter((i) => score.signature[i] === 0),
      unsure: every.filter((i) => score.signature[i] === null),
      every,
    };
    showResult();
    showConditions();
    const group = ["gained", "lost", "missed", "unsure"].find((k) => filters[k].includes(index));
    if (index === undefined) {
      const first = ["gained", "lost", "missed", "every"].find((k) => filters[k].length);
      chooseCategory(first);
    } else chooseCategory(group || "every", index);
    loadChoices(false);
  }
  function edit(items, index, action = "换表") {
    if (match(items, selected)) return;
    memory.push({ selected, trial, slot });
    if (memory.length > 100) memory.shift();
    guess = "";
    selected = items;
    $("choice").value = "";
    renderExperiment(index, action + "　" + score.detected + " → ");
  }
  function enter(items, which, index, answer, focus) {
    E.validate(items, order.length);
    selected = items.slice();
    guess = answer;
    revealed = true;
    slot = 0;
    memory = [];
    $("choice").value = "";
    $("ninth").open = false;
    prepare(which);
    hide("opening");
    hide("introChoices");
    hide("reveal", false);
    hide("steps", false);
    hide("restart", false);
    $("resultDock").append($("figure"));
    renderExperiment(index);
    if (focus) {
      $("resultTitle").focus({ preventScroll: true });
      window.scrollTo({ top: 0 });
    }
  }
  function route() {
    if (!data) return;
    const token = location.hash;
    hide("notice");
    const replay = E.decode(order, token);
    if (replay) enter(replay.items, replay.condition, replay.index, "", false);
    else if (token === "#swap")
      enter(E.swap(preset.all, 0, order[8], order.length), "base", 8, "", false);
    else if (token === "#best") enter(preset.fixed, "base", 8, "", false);
    else {
      if (token) {
        put("notice", "没有识别这条复算地址，已回到开始题。");
        hide("notice", false);
      }
      begin();
    }
  }
  function move(d) {
    const pos = indices.indexOf(trial);
    viewCase(indices[(pos + d + indices.length) % indices.length]);
  }
  function copyFallback(url) {
    if (url !== publicUrl()) return;
    hide("fallback", false);
    $("publicUrl").value = url;
    $("publicUrl").focus();
    $("publicUrl").select();
    put("copied", "已选中公开地址，可手动复制。");
  }
  async function copy() {
    const url = publicUrl();
    try {
      await navigator.clipboard.writeText(url);
      if (url === publicUrl()) {
        hide("fallback");
        put("copied", "已复制。打开链接即可复算本题、条件和八笔选择。");
      }
    } catch {
      copyFallback(url);
    }
  }
  function save() {
    const dataFile = {
      schema: "probesplit.eight-readings/1",
      physical_test: false,
      fixture: "Pulse",
      condition: config.key,
      selected_ranks: selected.map(rank),
      current_event: trial + 1,
      comparison: "first_eight_all_copper",
      replay: publicUrl(),
      meaning: "读数从左到右对应清单顺序。1 表示应断变通，0 表示未变，null 表示两种边界结论不同。",
      selected: selected.map((id) => pair(id)),
      stable: score.stable,
      detected: score.detected,
      distinct_nonzero: score.patterns,
      new_detections: delta.gained.map((i) => i + 1),
      new_misses: delta.lost.map((i) => i + 1),
      records: events.map((ev, i) => ({
        event: i + 1,
        between: pair(ev.id),
        touched: ev.touched?.map((id) => plan.nets[id].name) ?? null,
        vector:
          score.signature[i] === null
            ? null
            : selected.map((_, j) => (score.signature[i] >> j) & 1).join(""),
      })),
    };
    const blob = new Blob([JSON.stringify(dataFile, null, 2) + "\n"], { type: "application/json" });
    const a = el("a", ""),
      url = URL.createObjectURL(blob);
    a.href = url;
    a.download = "ProbeSplit-eight-" + config.key + ".json";
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 15000);
  }
  function connect() {
    document.querySelectorAll("[data-guess]").forEach(
      (b) =>
        (b.onclick = () => {
          enter(E.swap(preset.all, 0, order[8], order.length), "base", 8, b.dataset.guess, true);
        }),
    );
    document.querySelectorAll("[data-preset]").forEach(
      (b) =>
        (b.onclick = () => {
          const next = preset[b.dataset.preset];
          if (!match(next, selected)) {
            edit(next);
            pickSlot(0, false);
          }
        }),
    );
    document
      .querySelectorAll("[data-filter]")
      .forEach((b) => (b.onclick = () => chooseCategory(b.dataset.filter)));
    $("undo").onclick = () => {
      const old = memory.pop();
      if (!old) return;
      guess = "";
      selected = old.selected;
      slot = old.slot;
      $("choice").value = "";
      renderExperiment(old.trial, "撤销　" + score.detected + " → ");
    };
    $("case1").onclick = () => viewCase(0);
    $("case9").onclick = () => viewCase(8);
    $("skip").onclick = () => enter(preset.all, "base", 8, "", true);
    $("restart").onclick = () => {
      hide("notice");
      begin();
      remember();
      window.scrollTo({ top: 0 });
    };
    $("zoom").onclick = () => {
      detail = !detail;
      illustrate();
    };
    $("wire").onclick = () => {
      wire = !wire;
      illustrate();
    };
    $("prev").onclick = () => move(-1);
    $("next").onclick = () => move(1);
    $("choice").onchange = preview;
    $("hint").onclick = () => loadChoices(true);
    $("apply").onclick = () => {
      if (!$("choice").value) return;
      const candidate = Number($("choice").value);
      const before = score;
      const next = E.swap(selected, slot, candidate, order.length);
      const after = E.score(events, order.length, next);
      const changedCases = changed(before, after);
      edit(
        next,
        changedCases.gained[0] ?? changedCases.lost[0] ?? trial,
        "已换第 " + (slot + 1) + " 笔",
      );
      $("choice").focus({ preventScroll: true });
    };
    $("share").onclick = copy;
    $("save").onclick = save;
    new ResizeObserver(renderImage).observe($("board"));
    addEventListener("hashchange", route);
  }
  function renderProof() {
    const rows = data.curve.slice(1).map((r) => {
      const li = el("div", "");
      li.append(el("span", r.budget + " 笔"), el("b", r.maximum + " 次"));
      return li;
    });
    $("curve").replaceChildren(...rows);
    const best = data.curve[E.LIMIT];
    put(
      "proof",
      "默认的 60 µm 铜边试验有 " +
        data.runs.base.filter((e) => e.affected).length +
        " 道可判定的题。最多用八笔，可以发现 " +
        best.maximum +
        " 次。上限仅适用于这个题库和这套条件。",
    );
  }
  function closeWorker() {
    clearTimeout(watchdog);
    bridgeWorker?.terminate();
    bridgeWorker = null;
  }
  function fail() {
    closeWorker();
    data = null;
    hide("loading");
    hide("exercise");
    put(
      "failure",
      "这次没能完成本机复算。请在支持 Web Worker 和 BigInt 的新版浏览器直接打开完整网页。未显示任何预设成绩。",
    );
    hide("failure", false);
  }
  function start() {
    const workerScript = $("logic").textContent + "\n" + $("task").textContent;
    try {
      const zipBytes = Uint8Array.from(atob(JSON.parse($("zip").textContent)), (c) =>
        c.charCodeAt(0),
      );
      const url = URL.createObjectURL(new Blob([workerScript], { type: "text/javascript" }));
      try {
        bridgeWorker = new Worker(url);
      } finally {
        URL.revokeObjectURL(url);
      }
      watchdog = setTimeout(fail, 45000);
      bridgeWorker.onmessage = (e) => {
        const msg = e.data;
        if (msg.phase) {
          $("loadProgress").value = msg.phase;
          put("stage", "已复算 " + msg.phase + " / " + E.conditions.length + " 组条件。");
          return;
        }
        if (!msg.result) {
          fail();
          return;
        }
        closeWorker();
        try {
          data = msg.result;
          plan = data.plan;
          order = data.sequence;
          preset = data.preset;
          hide("loading");
          hide("exercise", false);
          renderProof();
          route();
        } catch {
          fail();
        }
      };
      bridgeWorker.onerror = (e) => {
        e.preventDefault();
        fail();
      };
      bridgeWorker.postMessage(zipBytes, [zipBytes.buffer]);
    } catch {
      fail();
    }
  }
  if (/^https?:$/.test(location.protocol)) {
    $("offline").href = location.pathname;
    hide("offline", false);
  }
  connect();
  addEventListener("pagehide", closeWorker);
  addEventListener("pageshow", (e) => {
    if (e.persisted && !data && !bridgeWorker && $("failure").hidden) start();
  });
  start();
})();
