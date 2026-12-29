(() => {
  "use strict";
  const $ = (id) => document.getElementById(id),
    C = ProbeMotion;
  const data = JSON.parse($("motion-data").textContent);
  const cases = data.cases;
  const accessName = { both: "可跨面", same: "每笔同面", top: "仅顶面", bottom: "仅底面" };
  const methodName = {
    original: "原推荐",
    readings: "读数优先",
    landings: "落针优先",
    fixed: "固定首点",
    custom: "我来选点",
  };
  const side = (f) => (f === 1 ? "顶面" : "底面");
  const m2 = (n) => n.toFixed(2);
  const text = (id, value) => {
    $(id).textContent = value;
  };
  const show = (id, ok) => {
    $(id).hidden = !ok;
  };
  const elem = (tag, content, cls) => {
    const item = document.createElement(tag);
    if (content !== undefined) item.textContent = content;
    if (cls) item.className = cls;
    return item;
  };
  const buttons = Array.from(document.querySelectorAll("[data-task]"));
  let index = 0,
    mode = "both",
    kind = "landings",
    source = "example",
    truth,
    flip = false,
    events = [],
    first = "",
    second = "",
    active = "";
  let state, proposed, custom, projection;
  const model = () => cases[index];
  const board = () => data.boards[model().board];
  const free = () => model().profiles[mode];
  const profile = () => (kind === "fixed" ? free().fixed : free());
  const policy = () => (kind === "fixed" ? "landings" : kind);
  const simulated = () => source !== "manual";
  const mm = (pos) => "X " + m2(pos[0]) + "  Y " + m2(pos[1]);
  const pinKey = (name, face) => model().matrix.terminals.indexOf(name) + "-" + face;
  function list(id, options, key) {
    const select = $(id);
    select.replaceChildren(...options.map(([value, label]) => new Option(label, value)));
    select.value = String(key);
    if (select.selectedIndex < 0 && select.options.length) select.selectedIndex = 0;
  }
  function methods() {
    const available = Object.keys(methodName).filter(
      (key) => Object.hasOwn(free().plans, key) || key === "custom" || (key === "fixed" && free().fixed),
    );
    if (!available.includes(kind)) kind = free().exact ? "landings" : "original";
    list(
      "method",
      available.map((k) => [k, methodName[k]]),
      kind,
    );
  }
  function choices() {
    const c = model();
    if (!c.profiles[mode]) mode = Object.keys(c.profiles)[0];
    list(
      "access",
      Object.entries(accessName).filter(([k]) => Object.hasOwn(c.profiles, k)),
      mode,
    );
    $("access").disabled = Object.keys(c.profiles).length === 1;
    list(
      "truth",
      c.matrix.hypotheses.map((name) => [name, name === "OK" ? "OK 正常" : name]),
      truth,
    );
    $("model").value = String(index);
    $("source").value = source;
    show("truthRow", source === "example");
    methods();
    for (const b of buttons) b.setAttribute("aria-pressed", String(active === b.dataset.task));
  }
  function clearRound() {
    events = [];
    first = second = "";
    if ($("copied")) text("copied", "");
    if ($("clip")) show("clip", false);
  }
  function askReset() {
    return (
      !events.length ||
      simulated() ||
      window.confirm("更换条件会清空尚在页面上的手动读数。确认开始新一轮？")
    );
  }
  function preset(task) {
    const link = task === "LINK";
    const i = cases.findIndex((c) =>
      link
        ? c.net === "LINK" && c.matrix.terminals.length === 4
        : c.net === "GND" && c.matrix.terminals.length === 20,
    );
    if (i < 0) return;
    index = i;
    mode = link ? "same" : "both";
    kind = "landings";
    source = "example";
    truth = link ? "V01" : task;
    active = task;
    flip = false;
    clearRound();
    choices();
    render();
  }
  function randomTruth() {
    const pool = model().matrix.hypotheses;
    const options = pool.filter((t) => t !== truth);
    truth = options.length ? options[Math.floor(Math.random() * options.length)] : pool[0];
  }
  function synchronize() {
    if (!askReset()) {
      choices();
      return;
    }
    const last = index;
    const oldSource = source;
    index = Number($("model").value);
    mode = $("access").value;
    kind = $("method").value;
    source = $("source").value;
    truth = $("truth").value;
    if (last !== index) {
      truth = model().truth;
      flip = false;
    }
    if (source === "blind" && (last !== index || oldSource !== "blind")) randomTruth();
    active = "";
    clearRound();
    choices();
    render();
  }
  function pickOptions() {
    const c = model(),
      points = new Map();
    const pairs = state.possible.map((a) => {
      const keys = c.matrix.tests[a.test].map((name, i) => {
        const face = a.faces[i],
          key = pinKey(name, face);
        points.set(key, { key, name, face, xy: c.contacts[name][face].xy });
        return key;
      });
      return { a, keys };
    });
    if (!points.has(first)) first = second = "";
    const partner = new Map();
    for (const pair of pairs)
      if (pair.keys.includes(first))
        partner.set(
          pair.keys.find((k) => k !== first),
          pair.a,
        );
    if (!partner.has(second)) second = "";
    const options = (items) =>
      items.map((k) => [k, points.get(k).name + " · " + side(points.get(k).face)]);
    list("first", [["", "选第一点"], ...options([...points.keys()])], first);
    list("second", [["", "选第二点"], ...options([...partner.keys()])], second);
    $("second").disabled = !first;
    return {
      action: partner.get(second),
      firstPoint: points.get(first),
      points: [...points.values()].filter((pt) => !first || second || partner.has(pt.key)),
      select(key) {
        if (first && !second) {
          second = key;
        } else {
          first = key;
          second = "";
        }
        render();
      },
    };
  }
  function redraw() {
    if (projection) MotionMap.draw($("board"), board(), model(), projection);
  }
  function draw() {
    const p = profile(),
      c = model();
    text("boardName", board().name + "  /  " + c.net + (source === "example" ? "  ·  " + truth : ""));
    $("front").setAttribute("aria-pressed", String(!flip));
    $("back").setAttribute("aria-pressed", String(flip));
    text(
      "viewNote",
      state.done && state.remaining.length <= 5 && state.remaining.some((n) => n !== "OK")
        ? "紫色标记为候选位置"
        : (flip ? "底视 · X ←  Y ↑" : "顶视 · X →  Y ↑") + " · mm",
    );
    let tips = proposed ? C.pose(c, proposed, state.previous).tips : [];
    if (!tips.length && custom?.firstPoint) tips = [custom.firstPoint];
    projection = { flip, tips, done: state.done, remaining: state.remaining, pick: custom };
    redraw();
    let reach =
      "可辨 " +
      p.after.classes +
      " / " +
      p.before.classes +
      " 类 · " +
      p.available_pairs +
      " 对测点 · " +
      p.available_poses +
      " 种落针组合";
    if (p.hold) reach += " · 固定 " + p.hold[0] + " " + side(p.hold[1]);
    if (p.min_diameter) reach += " · 落针区直径 ≥ " + p.min_diameter + " mm";
    if (p.blocked.length) reach += " · 已禁用 " + p.blocked.join("、");
    text("reach", reach);
    text(
      "provenance",
      c.tips_checked ? "示例落针区经制造文件复算 · 无实物电测" : "按工程快照预测 · 请另核开窗与落针条件",
    );
  }
  function needles() {
    const root = $("needles");
    root.replaceChildren();
    if (!proposed) return;
    const move = C.pose(model(), proposed, state.previous);
    move.tips.forEach((t, i) => {
      const group = elem("div", undefined, "tip");
      const note = elem("div");
      note.append(elem("b", t.name), elem("span", side(t.face) + " · " + mm(t.xy)));
      note.title =
        "建议落针区直径 " +
        (t.radius * 2).toFixed(4) +
        " mm · 顶视坐标 " +
        t.xy.map((x) => x.toFixed(4)).join(", ");
      group.append(
        elem("div", i ? "B" : "A", "puck"),
        note,
        elem("em", t.kept ? "留在原位" : events.length ? "移动" : "落针", t.kept ? "keep" : ""),
      );
      root.append(group);
    });
    const keep = move.tips.find((t) => t.kept);
    const hint = keep
      ? "保留 " + keep.name + "，另一支换点。"
      : "两支表笔" + (events.length ? "都需换点。" : "各落一次。");
    text(
      "cue",
      hint +
        (move.mixed
          ? "这一笔需要同时接触顶底两面。"
          : events.length
            ? "本笔新增 " + move.landings + " 次落针。"
            : simulated()
              ? "点下方按钮，按模拟读数继续。"
              : "请按实读数选择通或断。"),
    );
  }
  function difference(a, b, unit) {
    const n = a - b;
    if (!n) return unit === "次落针" ? "落针次数相同" : "读数笔数相同";
    return (n < 0 ? "少 " : "多 ") + Math.abs(n) + " " + unit;
  }
  function gap(x, y) {
    if (x[0] === y[0] && x[1] === y[1]) return "读数和落针次数都一样";
    return difference(x[1], y[1], "次落针") + "，" + difference(x[0], y[0], "笔读数");
  }
  function resolve() {
    const out = $("resolution"),
      items = state.remaining;
    out.replaceChildren();
    const zero = !events.length;
    const certain = items.length === 1;
    out.append(elem("h2", certain ? "按当前模型只剩一种" : zero ? "当前无法区分" : "这些候选还分不开"));
    if (items.length <= 8) out.append(elem("strong", items.join(" / ")));
    else out.append(elem("strong", items.length + " 种候选"));
    const line =
      zero && !certain
        ? "没有一对可用测点能把它们分开。"
        : certain
          ? "这条路径已走完。结论依赖故障清单与每次读数。"
          : "任取一对可用测点，这些候选对它的通断预测都相同。";
    out.append(elem("p", line));
    if (simulated() && !zero) {
      const ref = free().plans.original.costs[truth];
      const comment =
        kind === "fixed" && free().after.classes !== profile().after.classes
          ? "固定首点后少分出一些类别，次数不能直接比较。"
          : kind === "original"
            ? "这轮作为对照。换个测法再试试。"
            : "与原推荐相比，" + gap([events.length, state.landings], ref) + "。";
      out.append(elem("p", comment, "outcome"));
    }
    text(
      "cue",
      (simulated() ? "模拟假设 " + truth + "。" : "手动读数，建议回放检查。") +
        (zero ? "先检查板面与可用端点。" : "下方可核对每一笔。"),
    );
  }
  function controls() {
    const done = state.done;
    const h = state.rows.at(-1);
    text("step", done ? "本轮结束" : "第 " + String(events.length + 1).padStart(2, "0") + " 笔");
    text(
      "live",
      h
        ? "上一笔" + (h.value === "closed" ? "通" : "断") + " · " + h.before + " → " + h.count + " 种"
        : simulated()
          ? source === "blind"
            ? "模拟 · 假设隐藏"
            : "模拟 · " + truth
          : "手动输入",
    );
    text("readCount", events.length);
    text("costCount", state.landings);
    text("leftCount", state.remaining.length);
    show("resolution", done);
    show("needles", proposed !== null);
    if (done) resolve();
    else if (proposed) needles();
    else text("cue", first ? "再选一个可用测点。" : "先选第一点。浅绿色圆圈是本笔可选位置。");
    show("closed", !done && !simulated());
    show("open", !done && !simulated());
    show("next", done || simulated());
    text(
      "next",
      done
        ? source === "blind"
          ? "换一道盲测"
          : kind === "custom"
            ? "试试推荐测法"
            : "我来选点"
        : "模拟读一笔 →",
    );
    for (const id of ["next", "closed", "open"]) $(id).disabled = !done && !proposed;
    $("undo").disabled = !events.length;
    $("download").disabled = !events.length;
    if ($("copy")) $("copy").disabled = !events.length || !simulated();
    text("swap", kind === "custom" ? "切回建议" : "我来选点");
    if (done && !events.length) {
      text(
        "next",
        mode !== "both" && free() !== model().profiles.both && model().profiles.both
          ? "放开板面限制"
          : kind === "fixed"
            ? "解除固定"
            : "当前无有效测量",
      );
      $("next").disabled = !((mode !== "both" && model().profiles.both) || kind === "fixed");
    }
    show("swap", !done || source === "blind");
  }
  function history() {
    const root = $("history");
    root.replaceChildren();
    state.rows.forEach((r, i) => {
      const item = elem("li"),
        names = elem("div");
      names.append(
        elem("b", r.tips.map((t) => t.name + " " + side(t.face)[0]).join("  +  ")),
        elem(
          "span",
          "候选 " +
            r.before +
            " → " +
            r.count +
            " · " +
            (r.source === "manual" ? "手录" : "模拟") +
            (r.mixed ? " · 跨面" : ""),
        ),
      );
      const on = r.value === "closed";
      item.append(
        elem("small", String(i + 1).padStart(2, "0")),
        names,
        elem("em", on ? "通" : "断", on ? "on" : ""),
        elem("span", "+" + r.landings + " 落针"),
      );
      root.append(item);
    });
    show("emptyLog", !events.length);
    text("mixed", "同时接触两面 " + state.mixed + " 笔");
    text("candidateTitle", "查看剩余 " + state.remaining.length + " 种候选");
    text("names", state.remaining.join("、"));
    const links = profile().groups.filter((g) => g.length > 1 && state.remaining.includes(g[0]));
    text(
      "groups",
      links.length
        ? "同组内无法再区分。" + links.map((g) => g.join(" / ")).join("　·　")
        : "剩余候选在当前限制下各自独立。",
    );
  }
  function compare() {
    const f = free(),
      reveal = state.done && simulated();
    text("comparison", reveal ? "同一假设，换个测法" : "同一网络，换个测法");
    text("basis", reveal ? "模拟 " + truth : "等权合计 " + model().matrix.hypotheses.length + " 种");
    const root = $("scores");
    root.replaceChildren();
    const line = (fields, on = false, main = false) => {
      const row = elem("div", undefined, "metric" + (on ? " active" : ""));
      fields.forEach((v, i) => row.append(elem(i === 2 && main ? "b" : "span", v)));
      root.append(row);
    };
    line(["方案", "读数", "落针", "跨面", reveal ? "可辨类" : "最坏笔数"]);
    const scores = {};
    for (const key of ["original", "readings", "landings", "fixed"]) {
      const p = key === "fixed" ? f.fixed : f,
        plan = p?.plans[key === "fixed" ? "landings" : key];
      if (!plan) continue;
      const t = plan.totals;
      const values = reveal ? plan.costs[truth] : [t.readings, t.landings, t.mixed];
      const sameClasses = p.after.classes === f.after.classes;
      scores[key] = values;
      line(
        [methodName[key], ...values, reveal ? p.after.classes : sameClasses ? plan.worst : "受限"],
        kind === key,
        key === "landings",
      );
    }
    if (reveal && kind === "custom")
      line(["我的选点", events.length, state.landings, state.mixed, profile().after.classes], true);
    const base = scores.original,
      better = scores.landings;
    let message;
    if (!better) message = "搜索达到上限，只显示原推荐。";
    else if (f.after.classes === 1) message = "没有能区分假设的测点对，零次测量不能证明无故障。";
    else message = (reveal ? "本轮" : "合计") + "从原推荐改为落针优先，" + gap(better, base) + "。";
    text("diff", message);
    let note = "跨面表示同一笔要接触两个板面。";
    if (f.fixed) {
      const pin = f.fixed.hold;
      note += "固定 " + pin[0] + " " + side(pin[1]) + " 后可辨 " + f.fixed.after.classes + " 类。";
      if (f.fixed.after.classes !== f.after.classes)
        note +=
          "固定方案少分出 " + (f.after.classes - f.fixed.after.classes) + " 类，代价不可直接比较。";
      else if (f.fixed.plans.landings.worst !== f.plans.original.worst)
        note += "最多要读 " + f.fixed.plans.landings.worst + " 笔。";
    }
    if (!reveal) note += "各行最坏笔数按单个假设计。";
    text("anchor", note);
  }
  function series() {
    if (!data.public) return;
    const s = data.summary.by_mode[mode],
      d = s.landings_vs_original,
      t = s.totals;
    show("series", true);
    text("summaryMode", accessName[mode] + " · " + s.models + " 个模型");
    text(
      "stats",
      s.paths_per_strategy +
        " 条模拟路径，从原推荐切换至落针优先，总落针 " +
        t.original.landings +
        " → " +
        t.landings.landings +
        " 次，总读数 " +
        t.original.readings +
        " → " +
        t.landings.readings +
        " 笔。其中 " +
        d.more_readings +
        " 条多读了至少一笔。" +
        (s.models_losing_distinctions
          ? s.models_losing_distinctions + " 个模型因限制少分出一些类别。"
          : "") +
        "同一批题反复复算，不能推算实物提效。",
    );
    const root = $("spectrum");
    root.replaceChildren();
    const bar = elem("div");
    root.append(bar);
    for (const [v, label] of [
      [d.fewer_landings, "少落针"],
      [d.same_landings, "持平"],
      [d.more_landings, "多落针"],
    ]) {
      const b = elem("i");
      b.style.flex = String(v);
      bar.append(b);
      root.append(elem("span", label + " " + v + " 条"));
    }
  }
  function render() {
    const c = model(),
      p = profile();
    state = C.state(c, p, policy(), events);
    const pick = kind === "custom" && !state.done;
    show("picking", pick);
    custom = pick ? pickOptions() : null;
    proposed = state.next || custom?.action || null;
    const warnings = [];
    if (!p.exact) warnings.push("达到搜索上限，保留原推荐，未证明最优。");
    if (p.lost)
      warnings.push(
        "当前条件使可辨类别从 " +
          p.before.classes +
          " 降到 " +
          p.after.classes +
          " 类，少区分 " +
          p.lost +
          " 对假设。",
      );
    if (p.after.classes === 1) warnings.push("所有允许的测法都无法继续区分，不能把零次测量当成更快。");
    if (!simulated())
      warnings.push(
        "手动输入仅用于断电、无外接、未装件的裸板。按清单内单开路且读数正确推演，错误读数可能得到错误结论。",
      );
    text("alert", warnings.join(" "));
    show("alert", !!warnings.length);
    let intro = "先读一笔，留意哪支表笔能留在原位。再用同一假设换个测法。";
    if (active === "T13") intro = "连续模拟四笔，数数两支表笔一共落针几次。";
    if (active === "T02") intro = "同一块板，换个断点还能少挪表笔吗？";
    if (active === "LINK") intro = "测完再换「可跨面」，看看能排除谁。";
    if (!data.public) intro = c.title + " · 当前只含本地工程数据，切换条件或刷新前请先保存记录。";
    text("lead", intro);
    text(
      "activeSettings",
      (simulated() ? (source === "blind" ? "盲测" : "模拟 " + truth) : "手录") +
        " · " +
        accessName[mode] +
        " · " +
        methodName[kind],
    );
    controls();
    draw();
    history();
    compare();
    series();
  }
  function changePlan() {
    if (!askReset()) return;
    clearRound();
    active = "";
    kind = kind === "custom" ? (free().exact ? "landings" : "original") : "custom";
    choices();
    render();
  }
  function record(value) {
    if (state.done || !proposed) return;
    const v = simulated() ? C.observe(model(), truth, proposed) : value;
    events.push(C.event(proposed, v, simulated() ? "simulation" : "manual"));
    first = second = "";
    render();
  }
  function save() {
    if (!events.length) return;
    const payload = C.log(model(), profile(), events);
    const url = URL.createObjectURL(
      new Blob([JSON.stringify(payload, null, 2) + "\n"], { type: "application/json" }),
    );
    const link = elem("a");
    link.href = url;
    link.download =
      "ProbeSplit-" +
      (simulated() ? "simulation" : "manual") +
      "-" +
      model().model.slice(0, 8) +
      ".json";
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  async function copy() {
    if (!data.public || !simulated() || !events.length) return;
    const p = profile(),
      sample = [
        data.version,
        model().title,
        model().model.slice(0, 10),
        accessName[mode],
        methodName[kind],
      ].join(" · ");
    const note = [
      sample,
      "仅为网页模拟 · " +
        (source === "blind" && !state.done ? "盲测未完成" : truth) +
        (p.hold ? " · 固定 " + p.hold[0] + " " + side(p.hold[1]) : ""),
    ];
    for (const [i, r] of state.rows.entries()) {
      note.push(
        i +
          1 +
          ". " +
          r.tips.map((t) => t.name + " " + side(t.face)).join(" + ") +
          " / " +
          (r.value === "closed" ? "通" : "断") +
          " / 新落针 " +
          r.landings,
      );
    }
    note.push(
      "记录 " +
        events.length +
        " 笔 / 落针 " +
        state.landings +
        " 次 / 剩余 " +
        state.remaining.length +
        " 种 / " +
        (state.done ? "本轮结束" : "未完成"),
    );
    const body = note.join("\n");
    try {
      await navigator.clipboard.writeText(body);
      text("copied", "已复制模拟步骤。可自行粘贴到反馈中。");
    } catch {
      show("clip", true);
      $("clip").value = body;
      $("clip").select();
      text("copied", "浏览器未开放自动复制。已选中文本，请手动复制。");
    }
  }
  function init() {
    $("settingsToggle").onclick = () => {
      const open = $("settingsToggle").getAttribute("aria-expanded") !== "true";
      $("settingsToggle").setAttribute("aria-expanded", String(open));
      $("settingsToggle").lastElementChild.textContent = open ? "收起 −" : "调设置 ＋";
    };
    text("version", "v" + data.version);
    show("modelRow", data.public);
    show("tasks", data.public);
    list(
      "model",
      cases.map((c, i) => [String(i), c.title]),
      index,
    );
    for (const id of ["model", "access", "method", "source", "truth"])
      $(id).addEventListener("change", synchronize);
    $("first").addEventListener("change", () => {
      first = $("first").value;
      second = "";
      render();
    });
    $("second").addEventListener("change", () => {
      second = $("second").value;
      render();
    });
    $("front").onclick = () => {
      flip = false;
      draw();
    };
    $("back").onclick = () => {
      flip = true;
      draw();
    };
    $("next").onclick = () => {
      if (!state.done) {
        record();
        return;
      }
      if (!events.length && mode !== "both" && model().profiles.both) {
        mode = "both";
        kind = "landings";
        active = "";
        choices();
        render();
        return;
      }
      if (!events.length && kind === "fixed") {
        kind = "landings";
        active = "";
        choices();
        render();
        return;
      }
      if (source === "blind") {
        randomTruth();
        clearRound();
        choices();
        render();
        return;
      }
      changePlan();
    };
    for (const name of ["closed", "open"]) $(name).onclick = () => record(name);
    $("undo").onclick = () => {
      if (events.length) events.pop();
      first = second = "";
      render();
    };
    $("restart").onclick = () => {
      if (askReset()) {
        clearRound();
        render();
      }
    };
    $("swap").onclick = changePlan;
    $("download").onclick = save;
    if ($("copy")) $("copy").onclick = copy;
    for (const button of buttons)
      button.onclick = () => {
        if (!askReset()) return;
        const key = button.dataset.task;
        preset(key);
        try {
          window.history.replaceState(null, "", "#" + key);
        } catch {}
      };
    if (data.public) {
      const key = location.hash.slice(1).toUpperCase();
      preset(["T13", "T02", "LINK"].includes(key) ? key : "T13");
    } else {
      text("title", "工位测量规划");
      const start = data.initial;
      mode = Object.keys(model().profiles)[0];
      kind = start.strategy;
      truth = start.truth ?? model().truth;
      source = start.truth ? "example" : "manual";
      events = C.fromRun(model(), start.steps);
      choices();
      render();
    }
    if (typeof ResizeObserver !== "undefined") new ResizeObserver(redraw).observe($("board"));
    else window.addEventListener("resize", redraw);
  }
  init();
})();
