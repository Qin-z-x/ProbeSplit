/* A local workbench. All variable strings are text nodes, never HTML.
   Only fixed public example identifiers may enter the URL. */
(() => {
  "use strict";
  const $ = (id) => document.getElementById(id);
  const S = ZipOpenSession,
    F = S.FILE;
  const task = $("logic").textContent + "\n" + $("job").textContent;
  const zips = JSON.parse($("zips").textContent);
  const cases = {
    arm: {
      label: "缺一截",
      basis: "K01",
      second: "K02",
      net: "LINK",
      title: "找对了支路，断口在哪？",
      note: "按亮起的焊盘逐笔读图，找出哪条支路不通。再放大 K02 的铜图，核对断口。",
    },
    loop: {
      label: "环路",
      basis: "K01",
      second: "K05",
      net: "LOOP",
      title: "两头都通，能排除断线吗？",
      note: "A3 和 B3 之间有两条路。读一次副本，再看看它从原版里拿掉了什么。",
    },
    bat: {
      label: "过孔",
      basis: "Pulse",
      net: "BAT",
      fault: "V01",
      title: "到底是走线断了，还是过孔失效？",
      note: "这块 555 板上的 BAT 网只有四个端点。按模拟读数走两笔，看看哪两个位置总是给出同一个答案。",
    },
    cost: {
      label: "多测四笔",
      basis: "Pulse",
      net: "GND",
      fault: "T13",
      title: "明明一笔就够，为什么测了五笔？",
      note: "让推荐顺序走完，再看下方的逐项对比。同一块 555 板，同一组焊盘，换一个故障，省下的笔数会完全不同。",
    },
    mixed: {
      label: "混合故障",
      basis: "K01",
      second: "K04",
      net: "LINK",
      title: "有地方断，也有地方接错",
      note: "把 K04 当成一处断线会怎样？先核对整板的跨网导通，再决定能不能按单开路推演。",
    },
    practice: {
      label: "练习板",
      basis: "Practice",
      net: "R01A",
      title: "换一块板，自己录一遍",
      note: "从 76 个端点里选一张网。手录模式只接受你的输入。也可以在读数菜单换成一个明确的假设再练习。",
    },
  };
  const catalogNames = { Pulse: "555", Practice: "练习板" };
  const boardName = (k) => catalogNames[k] || k;
  const side = (n) => (n === 1 ? "顶层" : "底层");
  const describe = (v) => ({ open: "断", closed: "通", skip: "跳过" })[v];
  const f = (x, n = 4) => String(Number(x.toFixed(n)));
  const xy = (p) => "(" + p.map((x) => f(x)).join(", ") + ")";
  const distance = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
  const msg = (id, t) => {
    $(id).textContent = t;
  };
  const show = (id, value) => {
    $(id).hidden = !value;
  };
  const toggle = (id, v) => $(id).setAttribute("aria-pressed", String(!!v));
  const blank = (...ids) => ids.forEach((id) => $(id).replaceChildren());
  const put = (p, tag, t, cls) => {
    const el = document.createElement(tag);
    if (t !== undefined) el.textContent = t;
    if (cls) el.className = cls;
    p.append(el);
    return el;
  };
  const opt = (sel, k, label) => {
    const item = new Option(label, String(k));
    sel.add(item);
    return item;
  };
  const button = (el, label, fn, cls) => {
    const btn = put(el, "button", label, cls);
    btn.addEventListener("click", fn);
    return btn;
  };
  let worker = null,
    watchdog = 0,
    generation = 0,
    busy = false,
    local = false,
    current = "arm",
    quick = false;
  let b = null,
    partner = null,
    m = null,
    s = null,
    r = null,
    id = null,
    cost = null,
    audit = null,
    lens = null;
  let index = null,
    seed = null,
    focus = null,
    mode = "near",
    free = false,
    fallback = null;
  let tid = 0,
    lengthAtSave = -1;
  const holding = () => Boolean(s?.rows.length && s.rows.length !== lengthAtSave);
  const sample = () => cases[current];
  const hasSource = () => s.fault !== null;
  const pos = (p) => m.matrix.terminals.indexOf(p);
  const at = (i) => m.matrix.tests[i];
  const keyName = (k) =>
    k === "OK" ? "OK · 原图" : k.startsWith("V") ? k + " · 过孔" : k + " · 走线";
  const pairId = (q) => m.matrix.tests.findIndex((p) => p[0] === q[0] && p[1] === q[1]);
  const sourceName = () => (local ? "待查副本" : sample().second || "副本");
  function busyNow(on) {
    busy = on;
    show("loading", on);
    $("config").inert = $("work").inert = on;
    $("analyze").disabled = on || !$("basis").files.length;
    window.clearTimeout(watchdog);
    if (on)
      watchdog = window.setTimeout(() => {
        stop();
        failure("本机计算超过 45 秒，已经停止。请改用更小的双层工程。");
      }, 45000);
  }
  function note(message = "") {
    msg("notice", message);
    show("notice", !!message);
  }
  function question(work, text, unless = holding()) {
    if (!unless) {
      work();
      return;
    }
    if ($("confirm").open) return;
    msg("question", text || "切换会替换当前读数。如果要保留，请先导出记录。");
    fallback = work;
    $("confirm").showModal();
  }
  $("ok").onclick = () => {
    const fn = fallback;
    fallback = null;
    $("confirm").close();
    fn?.();
  };
  $("cancel").onclick = () => $("confirm").close();
  $("confirm").onclose = () => {
    fallback = null;
  };
  function stop() {
    ++generation;
    worker?.terminate();
    worker = null;
    busyNow(false);
  }
  function clearFiles() {
    for (const id of ["basis", "second", "log"]) $(id).value = "";
    $("analyze").disabled = true;
  }
  function clearData() {
    stop();
    b = partner = m = s = r = cost = audit = id = index = seed = focus = lens = null;
    mode = "near";
    free = false;
    alternatives = replayChoice = null;
    lengthAtSave = -1;
    cancelAnimationFrame(tid);
    fallback = null;
    if ($("confirm").open) $("confirm").close();
    for (const k of ["work", "config", "stopped", "found", "scores"]) show(k, false);
    show("console", true);
    show("srcWrap", true);
    $("forbid").open = $("except").open = false;
    $("log").value = "";
    blank(
      "net",
      "source",
      "stopWhy",
      "stopHelp",
      "version",
      "a",
      "b",
      "circuit",
      "decision",
      "progress",
      "counter",
      "explain",
      "split",
      "caption",
      "boardName",
      "history",
      "chips",
      "pads",
      "omitted",
      "facts",
      "totals",
      "focusNote",
      "witnessText",
      "witness",
      "recheckText",
      "scope",
      "revealTag",
      "revealTitle",
      "revealNote",
      "comparisonNote",
      "lossDetail",
      "payoff",
      "numbers",
      "item",
      "route",
      "costNote",
      "localNote",
      "blockCount",
      "exceptTitle",
      "legal",
      "scale",
      "faceA",
      "faceB",
    );
    $("circuit").setAttribute("aria-label", "原版制版图");
    $("log").value = "";
    note();
  }
  function failure(why) {
    clearData();
    show("stopped", true);
    msg("stopTitle", why.includes("跨网") ? "先查跨网导通" : "本次未建立开路表");
    msg("stopWhy", why);
    const mixed = !local && current === "mixed";
    msg(
      "stopHelp",
      mixed
        ? "K04 还存在开路。按一条断线解释，会漏掉另一侧的错接。先去制版包自查，看看哪几对端点接错了。"
        : "先单独检查原版。若只有一份带故障的制版包，需要另找经过核对的正常设计作为参照。",
    );
    $("inspect").href = "https://qin-z-x.github.io/ProbeSplit/inspect.html" + (mixed ? "#K04" : "");
    msg("inspect", mixed ? "查看 K04 的跨网路径" : "去制版包自查");
  }
  function send(input, transfer = []) {
    if (!worker || busy) return;
    note();
    busyNow(true);
    worker.postMessage(input, transfer);
  }
  function launch(baseline, second, net, fault) {
    const token = generation,
      url = URL.createObjectURL(new Blob([task], { type: "text/javascript" }));
    try {
      worker = new Worker(url);
    } catch {
      failure("当前浏览器不能启动本机计算。请使用支持 Web Worker 的浏览器。");
      return;
    } finally {
      URL.revokeObjectURL(url);
    }
    worker.onerror = (e) => {
      e.preventDefault();
      if (token === generation) failure("浏览器无法运行本机计算。请检查文件和浏览器权限。");
    };
    worker.onmessage = (e) => {
      if (token !== generation) return;
      try {
        receive(e.data);
      } catch {
        failure("未完成绘制，已清空读数。请检查浏览器是否支持 SVG。");
      }
    };
    busyNow(false);
    send(
      { type: "begin", baseline, second, net, fault },
      second ? [baseline.buffer, second.buffer] : [baseline.buffer],
    );
  }
  function setPublicHash(key) {
    try {
      history.replaceState(null, "", key ? "#" + key : location.href.split("#")[0]);
    } catch {
      /* File URLs may restrict history. */
    }
  }
  function privacy(v) {
    local = v;
    show("private", v);
    show("examples", !v);
    show("feedback", !v);
    $("mine").setAttribute("aria-expanded", String(v));
    msg("mineLabel", v ? "回到样例" : "用我的 ZIP");
    show("clearBoard", v);
  }
  function loadExample(key, replay = false, link = true) {
    if (!Object.hasOwn(cases, key)) key = "arm";
    clearData();
    clearFiles();
    privacy(false);
    current = key;
    quick = replay && key === "arm";
    const item = sample();
    if (link) setPublicHash(quick ? "offset" : key);
    $("which").value = key;
    for (const btn of $("picks").children)
      btn.setAttribute("aria-pressed", String(btn.dataset.sample === key));
    msg("title", item.title);
    msg("intro", item.note);
    msg(
      "kicker",
      boardName(item.basis) + (item.second ? " → " + item.second : "") + "  /  " + item.net,
    );
    const bytes = (k) => Uint8Array.from(atob(zips[k]), (c) => c.charCodeAt(0));
    launch(bytes(item.basis), item.second ? bytes(item.second) : null, item.net, item.fault);
  }
  function pick(key) {
    question(() => loadExample(key), "换题会清空当前读数。", holding() && s?.fault === null);
  }
  for (const [key, item] of Object.entries(cases)) {
    button($("picks"), item.label, () => pick(key)).dataset.sample = key;
    opt($("which"), key, "换题 · " + item.label);
  }
  $("which").onchange = () => {
    const key = $("which").value;
    $("which").value = current;
    pick(key);
  };
  $("back").onclick = () => loadExample("arm");
  $("mine").onclick = () =>
    question(
      () => {
        if (local) {
          loadExample(current);
          return;
        }
        clearData();
        clearFiles();
        privacy(true);
        setPublicHash(null);
      },
      "切换将清空当前文件和读数。",
      holding() && (local || s?.fault === null),
    );
  $("forget").onclick = () => question(() => loadExample(current));
  $("clearBoard").onclick = $("discard").onclick = () =>
    question(() => {
      clearData();
      clearFiles();
    });
  async function readFile(file) {
    if (!file) return null;
    if (!/\.zip$/i.test(file.name) || file.size < 22 || file.size > FabZip.MAX_BYTES)
      throw Error("请选择不超过 8 MiB 的制版 ZIP。");
    return new Uint8Array(await file.arrayBuffer());
  }
  function chooseFiles() {
    if (!local) return;
    const first = $("basis").files[0],
      second = $("second").files[0];
    if (!first) return;
    clearData();
    const token = generation;
    busyNow(true);
    Promise.all([readFile(first), readFile(second)])
      .then(([a, b]) => {
        if (token !== generation) return;
        clearFiles();
        launch(a, b);
      })
      .catch((e) => {
        if (token === generation)
          failure(e.message?.startsWith("请选择") ? e.message : "无法在本机读取文件。");
      });
  }
  $("basis").onchange = () => ($("analyze").disabled = busy || !$("basis").files.length);
  $("analyze").onclick = () => question(chooseFiles);

  function receive(d) {
    if (d.type === "catalog") {
      b = d.board;
      partner = d.partner;
      blank("net");
      for (const n of d.nets) {
        const e = opt(
          $("net"),
          n.name,
          n.name + " · " + n.count + " 端" + (n.stop ? " · " + n.stop : ""),
        );
        e.disabled = !!n.stop;
      }
      msg(
        "version",
        "专业版 " +
          b.version +
          (partner ? " · 副本 " + partner.version : "") +
          " · " +
          b.pins.length +
          " 端",
      );
      show("config", true);
      return;
    }
    busyNow(false);
    if (d.type === "choose") {
      show("srcWrap", false);
      $("net").selectedIndex = -1;
      note(d.error + " 可在下方换一张网。");
      return;
    }
    if (d.type === "error") {
      replayChoice = null;
      quick = false;
      if (m) {
        note(d.error);
        return;
      }
      failure(d.error);
      return;
    }
    if (d.type === "cost") {
      cost = d.cost;
      renderCost();
      return;
    }
    if (d.type === "file") {
      save(d.doc);
      return;
    }
    if (d.type === "audit") {
      audit = d;
      drawAudit();
      return;
    }
    if (d.type !== "state") return;
    const previous = s;
    if (d.model) {
      m = d.model;
      id = d.saveable;
      mode = "near";
      focus = null;
      cost = null;
      $("net").value = m.net;
      show("srcWrap", true);
      blank("source", "a", "b", "pads");
      if (partner) opt($("source"), F, "读图 · " + sourceName());
      opt($("source"), "", "手录通断");
      for (const c of m.candidates) opt($("source"), c.key, "模拟 · " + keyName(c.key));
      for (const [i, p] of m.matrix.terminals.entries()) {
        opt($("a"), i, p);
        opt($("b"), i, p);
        const label = put($("pads"), "label");
        const box = put(label, "input");
        box.type = "checkbox";
        box.value = p;
        box.onchange = apply;
        label.append(document.createTextNode(p));
      }
      $("except").open = $("forbid").open = false;
      $("save").disabled = $("loadLog").disabled = !id;
      msg(
        "localNote",
        id
          ? "仅在本机保存 JSON。记录含网名、焊盘名、板面及读数，请勿公开私板记录。"
          : "当前浏览器不支持文件核对，记录导出与重放已停用。",
      );
    }
    r = d.result;
    s = d.state;
    if (!previous || s.mode !== previous.mode) cost = null;
    if (
      !previous ||
      previous.rows.length !== s.rows.length ||
      JSON.stringify(previous) !== JSON.stringify(s)
    )
      lengthAtSave = -1;
    show("work", true);
    show("scores", !!cost);
    free = false;
    seed = null;
    focus = null;
    resetLens();
    if (quick) {
      if (!s.rows.length && r.next) {
        send({ type: "run" });
        return;
      }
      quick = false;
      if (s.fault === F) {
        update();
        send({ type: "reveal" });
        return;
      }
    }
    if (replayChoice !== null && !local) {
      if (!s.rows.length) {
        send({ type: "read", index: r.suggested, action: "measure" });
        return;
      }
      if (s.rows.length === 1) {
        const k = replayChoice;
        replayChoice = null;
        send({ type: "swap", index: k });
        return;
      }
      replayChoice = null;
    }
    update();
    if (d.model && !local && current === "cost" && m.net === "GND") send({ type: "study" });
  }
  function save(doc) {
    const url = URL.createObjectURL(
      new Blob([JSON.stringify(doc, null, 2) + "\n"], { type: "application/json" }),
    );
    const link = document.createElement("a");
    link.href = url;
    link.download = "probesplit-open.json";
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 15000);
    lengthAtSave = s.rows.length;
  }
  $("save").onclick = () => send({ type: "save" });
  $("loadLog").onclick = () => $("log").click();
  $("log").onchange = async () => {
    const file = $("log").files[0],
      token = generation;
    $("log").value = "";
    if (!file) return;
    if (file.size > 524288 || !file.size) {
      note("请选择不超过 512 KiB 的 JSON 记录。");
      return;
    }
    try {
      const text = new TextDecoder("utf-8", { fatal: true }).decode(await file.arrayBuffer());
      if (token === generation)
        question(() => send({ type: "restore", text }), "这会用保存的记录替换本轮读数。");
    } catch {
      if (token === generation) note("无法读取 UTF-8 记录。");
    }
  };
  $("net").onchange = () => {
    const net = $("net").value;
    if (m) $("net").value = m.net;
    question(() => send({ type: "net", net }), "换网会清空当前读数和板面限制。");
  };
  $("source").onchange = () => {
    const fault = $("source").value || null;
    $("source").value = s.fault ?? "";
    question(() => send({ type: "source", fault }), "读图、模拟和手录分开记录。切换后会重新开始。");
  };
  function apply() {
    const blocked = Array.from($("pads").querySelectorAll("input:checked"), (q) => q.value);
    send({ type: "settings", mode: $("mode").value, recheck: $("recheck").checked, blocked });
  }
  $("mode").onchange = $("recheck").onchange = apply;
  $("undo").onclick = () => send({ type: "undo" });
  $("reset").onclick = () =>
    question(
      () => send({ type: "restart" }),
      "清空读数并保留本轮测点限制？",
      holding() && (local || s.fault === null),
    );
  const checkId = () => (r.witness?.checks.length ? pairId(r.witness.checks[0].pair) : null);
  const remainingSpot = (k) => m.candidates.find((c) => c.key === k);
  let swapped = false;
  const selectedPair = () => {
    if (index === null) return [];
    const p = at(index).map(pos);
    return swapped ? p.reverse() : p;
  };
  function redraw() {
    cancelAnimationFrame(tid);
    tid = requestAnimationFrame(() => {
      if (!m || !s || $("work").hidden) return;
      const svg = $("circuit");
      if (lens) {
        ZipOpenMap.compare(svg, b, audit.board, lens.site, lens.missing);
        return;
      }
      const pair = selectedPair();
      svg.setAttribute(
        "aria-label",
        "原版 " +
          m.net +
          "，俯视图。" +
          (pair.length ? pair.map((i) => m.matrix.terminals[i]).join(" 和 ") : "未选测点"),
      );
      msg(
        "scale",
        ZipOpenMap.boardMap(svg, {
          board: b,
          model: m,
          pair,
          remaining: r.remaining,
          focus,
          mode,
          pin: pickPin,
          site: (key) => highlight(remainingSpot(key)),
        }),
      );
    });
  }
  new ResizeObserver(redraw).observe($("circuit"));
  function setMode(next) {
    mode = next;
    toggle("pairView", mode === "pair");
    toggle("near", mode === "near");
    toggle("all", mode === "all");
    redraw();
  }
  $("near").onclick = () => setMode("near");
  $("all").onclick = () => setMode("all");
  $("pairView").onclick = () => setMode("pair");
  function pickPin(i) {
    if (!r.poses.size || busy) return;
    const name = m.matrix.terminals[i];
    if (!Array.from(r.poses.keys()).some((k) => at(k).includes(name))) {
      note("这个端点在当前板面或禁测设置下不可用。");
      return;
    }
    if (seed === null || seed === i) {
      seed = i;
      msg("caption", "已选 " + name + "，再点一个可用焊盘。也可使用右侧或下方的下拉菜单。");
      return;
    }
    const pair = [seed, i].sort((a, b) => a - b).map((j) => m.matrix.terminals[j]);
    const k = pairId(pair);
    if (!r.poses.has(k)) {
      note("这两个焊盘无法在当前板面限制下配对。");
      return;
    }
    const reverse = seed > i;
    free = !r.next;
    note();
    selectPair(k, reverse);
  }
  function chooseHand(which) {
    const name = m.matrix.terminals[Number($(which).value)];
    const other = m.matrix.terminals[Number($(which === "a" ? "b" : "a").value)];
    const choices = Array.from(r.poses.keys()).filter((k) => at(k).includes(name));
    const next =
      choices.find((k) => at(k).includes(other) && name !== other) ??
      (choices.includes(index) ? index : choices[0]);
    if (next !== undefined) selectPair(next, at(next)[which === "a" ? 0 : 1] !== name);
  }
  $("a").onchange = () => chooseHand("a");
  $("b").onchange = () => chooseHand("b");
  function selectPair(k, reverse = false) {
    swapped = reverse;
    index = k ?? null;
    seed = null;
    const reached = !r.next && !free && !(checkId() !== null && !s.rows.length);
    const test = !reached && index !== null;
    const probe = test && s.rows.length < S.LIMIT;
    show("probe", probe);
    show("endActions", !probe);
    show("reveal", s.fault === F);
    show("witness", checkId() !== null && s.rows.length < S.LIMIT);
    show("free", !!r.poses.size && s.rows.length < S.LIMIT);
    msg("reveal", local ? "对照副本铜图" : "揭开 " + sourceName() + " 铜图");
    msg("witness", checkId() !== null ? "补核 " + at(checkId()).join(" ↔ ") : "");
    $("pairView").disabled = index === null;
    if (index === null && mode === "pair") setMode("near");
    if (probe) {
      const [a, b] = selectedPair();
      const faces = r.poses.get(index).slice();
      if (swapped) faces.reverse();
      $("a").value = String(a);
      $("b").value = String(b);
      msg("faceA", side(faces[0]));
      msg("faceB", side(faces[1]));
      const count = (v) =>
        r.remaining.filter(
          (key) => (s.recheck && r.exact.includes(key)) || m.matrix.signature[key][index] === v,
        ).length;
      const status = index === r.suggested ? "推荐" : index === checkId() ? "复核" : "自选";
      msg(
        "split",
        r.remaining.length
          ? status +
              " · 通会剩 " +
              count("1") +
              " 种，断会剩 " +
              count("0") +
              " 种" +
              (s.recheck ? "，可重叠" : "")
          : "当前记录已矛盾，建议先撤销。",
      );
      show("read", hasSource());
      show("connected", !hasSource());
      show("disconnected", !hasSource());
      show("invert", hasSource());
      show("go", hasSource() && r.next !== null);
      show("rec", free || (r.suggested !== null && index !== r.suggested));
      msg("rec", free ? "回到结论" : "用推荐对");
      msg(
        "read",
        s.fault === F
          ? local
            ? "从副本读一次"
            : "读取 " + sourceName() + " 的通断"
          : "读取模拟值",
      );
      msg("go", index === r.suggested ? "按推荐连读" : "改按推荐连读");
      $("skip").disabled = s.rows.some((row) => row.value === "skip" && pairId(row.pair) === index);
    }
    caption();
    redraw();
  }
  $("free").onclick = () => {
    free = true;
    selectPair(r.suggested ?? checkId() ?? r.poses.keys().next().value);
  };
  $("witness").onclick = () => {
    free = true;
    selectPair(checkId());
  };
  $("rec").onclick = () => {
    free = false;
    selectPair(defaultIndex());
  };
  function defaultIndex() {
    if (r.next) return r.suggested;
    if (!s.rows.length) return checkId();
    return null;
  }
  function take(action, flip = false) {
    if (index !== null) send({ type: "read", index, action, flip });
  }
  $("read").onclick = () => take("measure");
  $("connected").onclick = () => take("closed");
  $("disconnected").onclick = () => take("open");
  $("invert").onclick = () => take("measure", true);
  $("skip").onclick = () => take("skip");
  $("go").onclick = () => send({ type: "run" });
  $("reveal").onclick = () => send({ type: "reveal" });

  function verdict() {
    const count = r.remaining.length;
    const who = s.fault === F ? "文件读图" : s.fault === null ? "手录" : "模拟";
    const number = s.rows.filter((v) => v.value !== "skip").length;
    msg(
      "progress",
      who + " · " + (r.next ? "第 " + (number + 1) + " 笔" : "已读 " + number + " 笔"),
    );
    msg("counter", "剩 " + count + " / " + m.candidates.length + " 种");
    let title, why;
    if (r.next) {
      title = !s.rows.length ? "先测这一对" : "下一笔测哪里？";
      const c = r.next;
      why =
        c.worst !== null
          ? "现有测点能分出 " + r.reachable.length + " 组。按推荐走，最多还需 " + c.worst + " 笔。"
          : "还有 " + r.reachable.length + " 组可分，先选能把它们分得较均匀的一对。不能保证最少。";
      if (s.recheck) why += " 复核时可能重测同一对。";
    } else if (r.state === "unique") {
      const k = r.remaining[0];
      title = k === "OK" ? "表里只剩原图" : "只剩 " + k + " 这一种解释";
      why =
        k === "OK"
          ? "现有读数排除了表中的故障。没抽到的地方仍可能有问题。"
          : remainingSpot(k).type === "via"
            ? "读数与过孔的跨层连接失效相符。还需独立核实孔壁和外部通路。"
            : "读数指向这一段。代表点取在区间中间，断口未必正好在那里。";
    } else if (r.state === "indistinguishable") {
      title = r.remaining.includes("OK") ? "全通也排除不了断线" : count + " 种情况，读数完全一样";
      why =
        !s.rows.length && checkId() !== null
          ? "所有假设都预测这对会通。读一次，核对预测。"
          : "即使遍历原版上的 " + m.matrix.tests.length + " 对端点，余下假设也无法区分。";
    } else if (r.state === "blocked") {
      title = "现有测点分不开";
      why =
        "理论上还分 " + r.groups.length + " 组。放宽板面、解除禁测或撤销跳过的记录，再算下一笔。";
    } else {
      title = "这轮读数相互冲突";
      why =
        "第 " + r.conflict.join("、") + " 条合在一起超出模型。先核对端点和接触，也要考虑多处故障。";
    }
    if (s.recheck && !r.next && r.remaining.length && !r.exact.length)
      why += " 该结果必须有一笔读错才成立，请先核对记录。";
    if (s.rows.length === S.LIMIT) {
      title = "本轮已达记录上限";
      why = "可导出后重新开始。";
    }
    msg("decision", title);
    msg("explain", why);
    const w = r.witness;
    msg(
      "witnessText",
      w
        ? "共 " +
            w.total +
            " 对，直接读过 " +
            w.direct +
            " 对，由已读通断关系可确定 " +
            w.known +
            " 对。" +
            (w.needed
              ? "不依赖故障表，补齐分组还需 " +
                w.needed +
                " 笔。" +
                (w.unavailable ? "其中 " + w.unavailable + " 笔目前不可达。" : "")
              : "已能由读数还原端点分组。")
        : "",
    );
  }
  function trail() {
    blank("history");
    show("empty", !s.rows.length);
    $("undo").disabled = $("reset").disabled = !s.rows.length;
    s.rows.forEach((row, i) => {
      const li = put(
        $("history"),
        "li",
        undefined,
        r.conflict.includes(i + 1) || r.exceptions.some((e) => e.row === i + 1) ? "flag" : "",
      );
      put(li, "small", String(i + 1).padStart(2, "0"));
      const label = put(li, "span", row.pair.join(" ↔ "));
      label.title = row.faces.map(side).join(" ↔ ");
      put(
        li,
        "b",
        describe(row.value) + (row.flip ? " · 反录" : ""),
        row.value === "open" ? "warn" : "",
      );
      put(li, "small", "余 " + r.history[i].remaining);
    });
    $("history").scrollTop = $("history").scrollHeight;
  }
  function caption() {
    if (lens) return;
    msg("boardName", (local ? "原版" : boardName(sample().basis)) + " / " + m.net);
    let words = "俯视，底层未翻转。";
    if (focus?.at) words += focus.key + " 位于 " + xy(focus.at) + " mm。";
    else if (focus?.reason) words += "橙红色表示未抽样的走线。";
    else if (index !== null) words += "点两处焊盘可改选测点。";
    else words += "选下方编号，可在原图查看位置。";
    if (seed === null) msg("caption", words);
  }
  function describeSpot(c) {
    if (!c) return "OK 保留原图。T 表示走线切口，V 表示过孔失效。选编号可以看位置。";
    if (c.reason)
      return (
        (c.reason === "short" ? "直线过短" : "被附近铜区挡住") +
        " · " +
        side(c.face) +
        " " +
        xy(c.a) +
        " → " +
        xy(c.b) +
        " mm。"
      );
    if (c.key === "OK") return "OK 表示原图的铜和金属化孔都不变。";
    if (c.type === "via")
      return (
        c.key +
        " · 过孔 " +
        xy(c.at) +
        " mm，孔径 " +
        f(c.bore) +
        " mm。仅假设层间不通，保留两面孔环。"
      );
    return (
      c.key +
      " · " +
      side(c.face) +
      "，线宽 " +
      f(c.w) +
      " mm。代表点 " +
      xy(c.at) +
      " mm，抽样区间 " +
      xy(c.run[0]) +
      " → " +
      xy(c.run[1]) +
      " mm。"
    );
  }
  function highlight(c) {
    if (audit) resetLens();
    focus = c === focus ? null : c;
    seed = null;
    setMode("near");
    caption();
    chipState();
  }
  function chipState() {
    for (const el of $("chips").children)
      el.setAttribute("aria-pressed", String(el.dataset.key === focus?.key));
    for (const [i, el] of Array.from($("omitted").children).entries())
      el.setAttribute("aria-pressed", String(m.excluded[i] === focus));
    msg("focusNote", describeSpot(focus));
  }
  function chips() {
    blank("chips", "omitted");
    msg("totals", m.tracks + " 处走线 · " + m.via + " 个过孔");
    const left = new Set(r.remaining);
    for (const c of m.candidates) {
      const item = button($("chips"), c.key, () => highlight(c), left.has(c.key) ? "" : "dim");
      item.dataset.key = c.key;
      item.title = describeSpot(c);
      item.setAttribute("aria-label", keyName(c.key) + (left.has(c.key) ? "，仍可能" : "，已排除"));
    }
    msg(
      "facts",
      "原始直线 " +
        m.raw +
        " 条，归并后 " +
        m.merged +
        " 条。有分叉时，同一直线可取多个区间。划去的是已排除项。",
    );
    const short = m.excluded.filter((t) => t.reason === "short").length;
    show("except", m.excluded.length > 0);
    msg(
      "exceptTitle",
      "未抽样 " +
        m.excluded.length +
        " 条 · 过短 " +
        short +
        "，附近有铜 " +
        (m.excluded.length - short),
    );
    for (const [i, c] of m.excluded.entries())
      button($("omitted"), "#" + (i + 1) + (c.reason === "short" ? " 过短" : " 相邻"), () =>
        highlight(c),
      ).title = describeSpot(c);
    chipState();
  }
  let replayChoice = null,
    alternatives = null;
  function choicePanel() {
    const first = s.rows[0];
    const on =
      !local &&
      current === "arm" &&
      m.net === sample().net &&
      s.fault === F &&
      s.mode === "both" &&
      !s.recheck &&
      !s.blocked.length &&
      !!first &&
      !first.flip &&
      first.value === "open" &&
      pairId(first.pair) === S.create(b, m).analyze(S.start()).suggested;
    show("swap", on);
    if (!on) {
      alternatives = null;
      return;
    }
    const chosen = replayChoice ?? (s.rows.length > 1 ? pairId(s.rows[1].pair) : null);
    if (!alternatives) {
      alternatives = S.secondChoices(b, m, first);
      blank("secondPair");
      for (const o of alternatives.options)
        opt(
          $("secondPair"),
          o.index,
          at(o.index).join(" ↔ ") + (o.index === alternatives.recommended ? " · 推荐" : ""),
        );
    }
    if (alternatives.options.some((o) => o.index === chosen))
      $("secondPair").value = String(chosen);
    msg(
      "premise",
      "第一笔 " +
        first.pair.join(" ↔ ") +
        " 断，剩下 " +
        alternatives.options[0].rows.length +
        " 种。原本推荐 " +
        at(alternatives.recommended).join(" ↔ ") +
        "。",
    );
    trade();
  }
  function trade() {
    if (!alternatives) return;
    const j = Number($("secondPair").value),
      pick = (k) => alternatives.options.find((t) => t.index === k);
    const old = pick(alternatives.recommended),
      current = pick(j);
    blank("trade");
    const labels = ["少测", "持平", "多测"];
    current.rows.forEach((t, i) => {
      const before = old.rows[i].steps,
        change = Math.sign(t.steps - before);
      const card = put($("trade"), "div", undefined, ["better", "even", "more"][change + 1]);
      put(card, "strong", t.key + " · " + labels[change + 1]);
      put(card, "span", before + " → " + t.steps + " 笔");
      put(card, "small", "改后第二笔" + describe(t.second));
    });
    msg(
      "impact",
      j === alternatives.recommended
        ? "这是原推荐。改选另一对，看哪种故障会更早露出来。"
        : current.rows.length +
            " 种情况合计从 " +
            old.total +
            " 笔变为 " +
            current.total +
            " 笔。" +
            (current.worst === old.worst
              ? "最坏仍需 " + current.worst + " 笔。"
              : "最坏从 " + old.worst + " 笔变为 " + current.worst + " 笔。"),
    );
    $("swapLink").href =
      "https://qin-z-x.github.io/ProbeSplit/open.html#" + (j === 0 ? "two" : "second-" + j);
  }
  $("secondPair").onchange = trade;
  $("playChoice").onclick = () => {
    const k = Number($("secondPair").value);
    setPublicHash(k === 0 ? "two" : "second-" + k);
    send({ type: "swap", index: k });
    $("work").scrollIntoView({ block: "start" });
  };
  function update() {
    if (!local) {
      const c = sample(),
        standard = c.net === m.net && (c.second ? F : (c.fault ?? null)) === s.fault;
      const lbl = s.fault === F ? "副本读图" : s.fault === null ? "手录通断" : "模拟 " + s.fault;
      msg("kicker", boardName(c.basis) + (s.fault === F ? " → " + c.second : "") + "  /  " + m.net);
      msg("title", standard ? c.title : m.net + " · " + lbl);
      msg("intro", standard ? c.note : "你已更换网络或读数来源。可点选样例，恢复题目的原始设置。");
    }
    $("source").value = s.fault ?? "";
    $("mode").value = s.mode;
    $("recheck").checked = s.recheck;
    for (const input of $("pads").querySelectorAll("input"))
      input.checked = s.blocked.includes(input.value);
    const allowed = new Set(Array.from(r.poses.keys()).flatMap(at));
    for (const name of ["a", "b"])
      for (const [i, o] of Array.from($(name).options).entries())
        o.disabled = !allowed.has(m.matrix.terminals[i]);
    msg(
      "blockCount",
      "禁用够不到的焊盘" + (s.blocked.length ? " · 已禁 " + s.blocked.length + " 个" : ""),
    );
    msg("legal", "可选 " + r.poses.size + " / " + m.matrix.tests.length + " 对");
    msg(
      "recheckText",
      s.recheck
        ? "严格相符 " +
            r.exact.length +
            " 种，容许一次误读后多保留 " +
            r.additional +
            " 种。" +
            (r.exceptions.length
              ? "需核对第 " + r.exceptions.map((v) => v.row).join("、") + " 条。"
              : "")
        : "板面限制和禁测仅作用于下一笔。跳过会停用这一对的推荐，仍可自行录入。",
    );
    const warning =
      s.fault === F
        ? "读数取自待查铜图" + (partner.fly ? "，副本带飞线提示" : "") + "。推荐只用已读记录。"
        : s.fault === null
          ? "仅限无电、无外接通路、未装件的裸板。先确认阻焊开窗与接触条件。"
          : "程序按所选单一假设回答，未做实物电测。";
    msg("scope", warning + " 仅把焊盘当端点。过孔、孔心和绿色代表点都不作为探针落点。");
    if (r.remaining.length === 1) focus = remainingSpot(r.remaining[0]);
    verdict();
    choicePanel();
    trail();
    chips();
    selectPair(defaultIndex());
    setMode(mode);
  }

  function resetLens() {
    audit = lens = null;
    show("console", true);
    show("found", false);
    show("legend", true);
    show("views", true);
    show("backMap", false);
    show("lensKey", false);
    $("circuit").classList.remove("closeup");
    redraw();
  }
  function closeLens() {
    resetLens();
    caption();
    chipState();
  }
  $("backMap").onclick = $("again").onclick = closeLens;
  $("tryNext").onclick = () => loadExample(current === "arm" ? "loop" : "bat");
  function drawAudit() {
    if ($("work").getBoundingClientRect().top < 0)
      $("work").scrollIntoView({ block: "start", behavior: "instant" });
    const q = audit.audit;
    const changed = q.missing.filter((t) => t.lost.length);
    show("console", false);
    show("found", true);
    show("backMap", true);
    show("views", false);
    show("tryNext", !local);
    msg("tryNext", current === "arm" ? "再看环路" : "再看过孔");
    msg("again", "回看读数");
    msg("revealTag", sourceName() + " · " + m.net + " / 全部 " + q.measured.length + " 对");
    const survived = r.remaining.filter((k) => q.matches.includes(k));
    msg(
      "comparisonNote",
      "用副本核对全部端点对，" +
        (q.matches.length
          ? "与表中 " + q.matches.length + " 种假设相符。"
          : "没有任何单处假设完全相符。") +
        (survived.length !== q.matches.length
          ? "本轮记录排除了部分或全部相符项，请检查反录与手动设置。"
          : "") +
        (audit.changes.addedHoles || audit.changes.removedHoles ? "两份钻孔不同。" : "") +
        "只检查所选网的直线中心线。增铜、侧边缺口和孔壁状态仍要另查。",
    );
    blank("lossDetail");
    const doc = $("lossDetail");
    if (!changed.length) {
      msg("boardName", "原版 / " + m.net);
      msg("revealTitle", "在抽到的区间内没看到缺铜");
      msg("revealNote", "此图保留原版。对比范围只包括表中代表段的中心线，不能由此证明两张图相同。");
      msg("caption", "原版俯视图。副本的增铜与其他网络不显示在这里。");
      redraw();
      return;
    }
    const select = put(doc, "select");
    select.setAttribute("aria-label", "查看缺铜区间");
    for (const row of changed) opt(select, row.key, row.key + " · " + row.lost.length + " 段缺铜");
    select.hidden = changed.length < 2;
    const stats = put(doc, "div", undefined, "linefacts");
    const details = put(doc, "p");
    const sub = put(doc, "p", undefined, "muted");
    show("legend", false);
    show("lensKey", true);
    $("circuit").classList.add("closeup");
    function view() {
      const z = changed.find((t) => t.key === select.value);
      const site = remainingSpot(z.key),
        gap = z.lost[0];
      lens = { site, missing: z };
      const dx = distance(site.at, gap.middle);
      const length = (a) => a.reduce((v, g) => v + g.length, 0);
      const one = z.lost.length === 1;
      const delta = dx >= 1 ? f(dx) + " mm" : f(dx * 1000, 2) + " µm";
      const windowed = Math.abs(gap.length - distance(...site.run)) < 1e-7;
      const kind =
        z.at === "present"
          ? "代表点上仍有铜"
          : z.at === "absent"
            ? "代表点上已缺铜"
            : "代表点靠近铜边";
      let reason = kind + "。";
      if (q.matches.includes("OK") && q.matches.includes(site.key))
        reason += "端点之间还有另一条路。这一段消失，通断表照旧。";
      else if (q.matches.includes(site.key))
        reason += "通断读数能指出支路。缺口的具体位置要靠两张图对照。";
      else reason += "这处铜差未必能解释全部读数。";
      const title =
        windowed && q.matches.includes("OK")
          ? "少了一段，端点仍通"
          : z.at === "present" && one
            ? "两个位置相差 " + delta
            : kind;
      msg("revealTitle", title);
      msg("revealNote", reason);
      msg("boardName", site.key + "  /  沿线对照");
      stats.replaceChildren();
      for (const [key, value, unit] of [
        [one ? "两点相距" : "距首段中点", delta, "沿原版中心线"],
        [
          one ? "区间内缺铜" : "区间内合计缺铜",
          f(length(z.lost)) + " mm",
          side(site.face) + " · " + site.key,
        ],
      ]) {
        const box = put(stats, "div");
        put(box, "small", key);
        put(box, "strong", value);
        put(box, "small", unit);
      }
      details.textContent =
        site.key +
        " 在 " +
        xy(site.at) +
        "，" +
        (one ? "缺铜区间" : "首段") +
        "从 " +
        xy(gap.a) +
        " 到 " +
        xy(gap.b) +
        "，中点 " +
        xy(gap.middle) +
        " mm。";
      sub.textContent = windowed
        ? "这一段覆盖了整个抽样区间，区间外没有计入。"
        : "铜边和孔边分别扰动 5 µm，区间内总长为 " +
          f(length(z.sure)) +
          "–" +
          f(length(z.possible)) +
          " mm。仅表示计算敏感性。";
      msg(
        "caption",
        one
          ? "两图等比例。虚框是模型假设的 0.12 mm 切口。右侧长度来自副本。"
          : "显示首段缺铜。长度合计只包括当前区间。",
      );
      $("circuit").setAttribute("aria-label", "原版与副本同轴对照。" + details.textContent);
      redraw();
    }
    select.onchange = view;
    view();
  }
  function renderCost() {
    const { rows, totals, worst, changes } = cost;
    show("scores", true);
    msg(
      "payoff",
      "把 " +
        m.net +
        " 的 " +
        rows.length +
        " 种假设各跑一遍。相比跳过无效笔的固序，推荐少测 " +
        changes[0] +
        " 种，持平 " +
        changes[1] +
        " 种，多测 " +
        changes[2] +
        " 种。",
    );
    blank("numbers", "item");
    for (const [i, name] of ["照表顺序", "固序跳过无效笔", "动态推荐"].entries()) {
      const card = put($("numbers"), "div");
      put(card, "span", name);
      put(card, "strong", totals[i] + " 笔");
      put(card, "small", "最坏 " + worst[i] + " 笔");
    }
    const delta = (t) => t.adaptive.length - t.skip.length;
    const sorted = rows.slice().sort((a, b) => delta(b) - delta(a));
    for (const t of sorted)
      opt(
        $("item"),
        t.key,
        t.key +
          " · " +
          (delta(t) ? (delta(t) > 0 ? "多" : "少") + Math.abs(delta(t)) + " 笔" : "持平"),
      );
    if (s.fault && rows.some((t) => t.key === s.fault)) $("item").value = s.fault;
    msg(
      "costNote",
      "从空记录开始，只用当前板面设置。按端点清单两两配对，固序跳过所有已无判别力的笔。三种方法都在达到可辨组时停。每种假设权重相同，不含禁测、误读和额外复核，不能推算实际故障率。",
    );
    inspectRow();
  }
  function inspectRow() {
    blank("route");
    const t = cost.rows.find((q) => q.key === $("item").value);
    for (const [label, values] of [
      ["固序跳过无效笔", t.skip],
      ["动态推荐", t.adaptive],
    ]) {
      const print = values
        .map((i) => at(i).join(" ↔ ") + " " + (m.matrix.signature[t.key][i] === "1" ? "通" : "断"))
        .join("　→　");
      put($("route"), "p", label + " · " + values.length + " 笔　" + print);
    }
  }
  $("item").onchange = inspectRow;
  $("compare").onclick = () => send({ type: "study" });
  function initial() {
    const k = location.hash.slice(1);
    const match = k.match(/^second-([02345])$/);
    loadExample(k === "offset" || k === "two" || match ? "arm" : k, k === "offset", false);
    replayChoice = k === "two" ? 0 : match ? Number(match[1]) : null;
  }
  addEventListener("hashchange", () => {
    const key = location.hash.slice(1);
    if (key === "how") return;
    if (local || (s?.fault === null && holding())) {
      setPublicHash(local ? null : current);
      return;
    }
    if (/^(offset|two|second-[02345])$/.test(key) || Object.hasOwn(cases, key)) initial();
  });
  addEventListener("pagehide", () => {
    clearData();
    clearFiles();
    privacy(false);
  });
  addEventListener("pageshow", (e) => {
    if (e.persisted) initial();
  });
  initial();
})();
