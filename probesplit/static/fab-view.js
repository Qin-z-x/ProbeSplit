/* Private file contents live in this tab and its short-lived computation worker.
   Never mirror a file name or a selected pad into a link, URL or storage. */
(() => {
  "use strict";
  const $ = (id) => document.getElementById(id);
  const C = FabCompare,
    F = FabFacts;
  const samples = JSON.parse($("zips").textContent);
  const task = $("logic").textContent + "\n" + $("task").textContent;
  const show = (id, visible) => {
    $(id).hidden = !visible;
  };
  const say = (id, text) => {
    $(id).textContent = text;
  };
  const pressed = (button, on) => button.setAttribute("aria-pressed", String(Boolean(on)));
  const text = (tag, content, cls = "") => {
    const el = document.createElement(tag);
    if (cls) el.className = cls;
    el.textContent = content;
    return el;
  };
  let current = "",
    privateMode = false,
    full = null,
    data = null,
    worker = null,
    timer = null,
    ticket = 0;
  let pair = null,
    spot = null,
    flipped = false,
    next = 0,
    chosen = null,
    category = null,
    label = null;
  const diagram = FabMap.mount($("pcb"), tapPin, (zoom) => {
    $("minus").disabled = $("whole").disabled = zoom === 1;
    $("plus").disabled = zoom >= 24;
  });

  function bytes(key) {
    return Uint8Array.from(atob(samples[key]), (s) => s.charCodeAt(0));
  }
  function download(value, type, name) {
    const link = document.createElement("a");
    const url = URL.createObjectURL(new Blob([value], { type }));
    link.href = url;
    link.download = name;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 15000);
  }
  const gaps = FabGapView.mount({ $, task, show, say, pressed, text, download, onFail: gapFail });
  function revealGap(on) {
    show("results", !on);
    show("gaps", on);
    pressed($("connections"), !on);
    pressed($("gapTab"), on);
    if (!on) gaps.reset();
  }
  function gapFail(message) {
    if (!data) return;
    revealGap(false);
    show("gapNotice", true);
    say(
      "gapNotice",
      "未打开网间距。" + message + (privateMode ? "" : " 可点「555 间距」试另一块板。"),
    );
    hash(current + (full.reference && !data.reference ? "-single" : ""));
  }
  function near(mode = "gap") {
    if (!data) return;
    const reason = FabGap.available(data.target);
    if (reason) {
      gapFail(reason);
      return;
    }
    if (current === "K03X") {
      gapFail("这是一份刻意修改网名的合成反例，不参与排查排序。");
      return;
    }
    show("gapNotice", false);
    revealGap(true);
    hash(current + "-" + mode);
    gaps.open(data.target, privateMode ? "" : current, mode);
  }
  function cancel() {
    ticket++;
    clearTimeout(timer);
    worker?.terminate();
    worker = null;
    $("read").disabled = !$("userZip").files.length;
    show("status", false);
  }
  function discard() {
    cancel();
    gaps.reset();
    show("viewTabs", false);
    show("gaps", false);
    show("gapNotice", false);
    say("gapNotice", "");
    diagram.set(null);
    current = "";
    data = full = pair = spot = category = chosen = label = null;
    $("proof").open = false;
    $("limits").open = false;
    $("face").value = "0";
    show("results", false);
    show("error", false);
    for (const id of [
      "headline",
      "tally",
      "modeHelp",
      "notes",
      "teaching",
      "pinA",
      "pinB",
      "meter",
      "route",
      "detail",
      "categories",
      "rows",
      "cue",
      "facts",
      "key",
      "size",
      "status",
      "error",
    ])
      $(id).replaceChildren();
  }
  function fail(message) {
    discard();
    say("error", "这次没有给出判定。" + message);
    show("error", true);
    $("limits").open = true;
  }
  async function localFile(input) {
    const file = $(input).files[0];
    if (!file) return null;
    if (!/\.zip$/i.test(file.name) || file.size > FabZip.MAX_BYTES || file.size < 22)
      throw Error((input === "refZip" ? "参考原版" : "待查包") + "需要 8 MiB 以内的 ZIP 文件。");
    try {
      return new Uint8Array(await file.arrayBuffer());
    } catch {
      throw Error("文件读取失败。请检查文件权限后重新选择。");
    }
  }
  function solve(input, basis, id, one, mode) {
    if (id !== ticket) return;
    const url = URL.createObjectURL(new Blob([task], { type: "text/javascript" }));
    try {
      worker = new Worker(url);
    } finally {
      URL.revokeObjectURL(url);
    }
    worker.onerror = (event) => {
      event.preventDefault();
      if (ticket === id) fail("浏览器无法启动本机计算。请在新版浏览器中直接打开此页。");
    };
    worker.onmessage = (event) => {
      if (id !== ticket) return;
      if (event.data.error) {
        fail(event.data.error);
        return;
      }
      cancel();
      full = event.data.data;
      try {
        useReference(!one && Boolean(full.reference));
        if (mode) near(mode);
      } catch {
        fail("未能完成绘图。请核对浏览器对 SVG 的支持。");
      }
    };
    worker.postMessage({ input, basis }, basis ? [input.buffer, basis.buffer] : [input.buffer]);
  }
  async function load(name, one = false, mode = "") {
    discard();
    current = name;
    const id = ticket;
    $("read").disabled = true;
    say("status", "正在本机解压并核对铜层、钻孔与飞针表…");
    show("status", true);
    timer = setTimeout(() => {
      if (id === ticket) fail("核对超时，已停止本次计算。");
    }, 30000);
    try {
      let input = null,
        basis = null;
      if (privateMode) {
        [input, basis] = await Promise.all([localFile("userZip"), localFile("refZip")]);
        if (!input) throw Error("请先选择待查文件。");
      } else {
        $("sample").value = current;
        input = bytes(current);
        if (current.startsWith("K") && current !== "K01") basis = bytes("K01");
      }
      solve(input, basis, id, one, mode);
    } catch (e) {
      if (id === ticket)
        fail(
          e.name === "Error" ? e.message : "无法启动本机核对。请检查浏览器是否支持 Web Worker。",
        );
    }
  }

  function privatePanel(on) {
    discard();
    privateMode = on;
    $("userZip").value = $("refZip").value = "";
    $("read").disabled = true;
    show("imports", on);
    $(on ? "privateTabs" : "samples").append($("viewTabs"));
    show("remove", false);
    $("useFiles").setAttribute("aria-expanded", String(on));
    for (const id of ["samples", "links", "trial"]) show(id, !on);
    show("offline", !on && /^https?:$/.test(location.protocol));
    if (on) $("pickHeader").focus();
  }
  function hash(name) {
    if (privateMode) return;
    if (location.hash === "#" + name) return;
    try {
      history.replaceState(null, "", "#" + name);
    } catch {
      /* Viewing a local file can limit history updates. */
    }
  }
  function demo(name) {
    if (privateMode) return;
    const one = name.endsWith("-single");
    const key = name.replace(/-(single|gap|miss|third)$/, "");
    const mode = name.match(/-(gap|miss|third)$/)?.[1] || "";
    if (!Object.hasOwn(samples, key)) load("K04");
    else load(key, one, mode);
  }
  function useReference(yes) {
    if (!full) return;
    data = yes && full.reference ? full : C.compare(full.target);
    const { report: r, target, reference } = data;
    const split = current.startsWith("K");
    const name = privateMode ? "原版" : "K01";
    flipped = false;
    next = 0;
    $("face").value = "0";
    label = F.labeler(target.pins, split);
    show("viewTabs", true);
    revealGap(false);
    show("gapNotice", false);
    show("reference", reference);
    show("compare", full.reference);
    pressed($("alone"), !reference);
    pressed($("against"), reference);
    say("against", privateMode ? "对照原版" : "对照 " + name);
    say(
      "target",
      privateMode
        ? "待查"
        : current === "Practice"
          ? "练习板"
          : current === "Pulse"
            ? "555"
            : current,
    );
    say("reference", name);
    say("headline", F.headline(data));
    say("modeHelp", reference ? "用原版飞针表判定应有通断" : "只比待查包内的飞针表和铜图");
    $("tally").replaceChildren(
      text("span", target.pins.length + " 个端点，" + r.pairs + " 对"),
      text("span", "导通 " + r.declaredClosed + " → " + r.actualClosed + " 对"),
      text("span", "分组 " + r.declaredGroups + " → " + r.actualGroups + " 组"),
    );
    if (target.fly) $("tally").append(text("span", "有飞线提示", "attention"));
    show("teaching", current === "K03X");
    if (current === "K03X")
      say(
        "teaching",
        reference
          ? "合成题。改过的飞针表和铜图彼此相符。换回 K01 作基准，才能看出两组本应隔开的焊盘连在了一起。"
          : "合成题。沿用 K03 的铜图，把飞针表中 4 个 LINK 改成 STAR。现在点「对照 K01」，看看哪几对不该通。",
      );
    say("notes", F.notices(data));
    for (const button of document.querySelectorAll("[data-demo]")) {
      pressed(button, button.dataset.demo.replace(/-(single|gap)$/, "") === current);
    }
    for (const id of ["pinA", "pinB"]) {
      const message = new Option(id === "pinA" ? "选第一点" : "选第二点", "");
      message.disabled = true;
      $(id).replaceChildren(
        message,
        ...target.pins.map((pin, i) => new Option(label(i), String(i))),
      );
    }
    for (const id of ["exampleFile", "basisFile"])
      show(id, !privateMode && (id !== "basisFile" || Boolean(full.reference)));
    if (!privateMode) {
      say("exampleFile", "下载 " + current + " 样例 ZIP");
      hash(current + (full.reference && !reference ? "-single" : ""));
    }
    const items = F.categories(data);
    $("categories").replaceChildren();
    for (const item of items) {
      const button = text("button", item.label);
      if (item.value !== null) button.append(text("strong", String(item.value)));
      button.disabled = !item.rows.length;
      button.dataset.kind = item.key;
      button.onclick = () => populate(item);
      $("categories").append(button);
    }
    populate(items.find((item) => item.rows.length));
  }

  function describeSpot(s) {
    return s.kind === "missing" ? "缺铜" : "多铜";
  }
  function populate(group) {
    category = group;
    for (const button of $("categories").children)
      pressed(button, button.dataset.kind === group.key);
    const rows = $("rows");
    rows.replaceChildren();
    rows.scrollTop = 0;
    const copper = group.key === "copper",
      explore = group.key === "explore";
    for (const [index, sample] of group.rows.entries()) {
      const button = document.createElement("button");
      const line = copper
        ? F.side(sample.face) + " · " + describeSpot(sample)
        : sample.map(label).join(" ↔ ");
      const distance = copper ? F.xy(sample.xy) : F.separation(data.target.pins, sample) + " mm";
      button.append(
        text("span", String(index + 1).padStart(2, "0"), "rowNum"),
        text("strong", line),
        text("span", distance, "rowSide"),
      );
      button.onclick = () => selectRow(index);
      rows.append(button);
    }
    say(
      "cue",
      copper
        ? "坐标为核实铜区变化的取样点。点「定位」放大，再来回切换待查包和原版。"
        : explore
          ? "可在板图上连点两个焊盘，或用图下菜单指定。坐标以顶视为准。"
          : (group.value > group.rows.length ? "仅列前 " + group.rows.length + " 对。" : "") +
            "同面优先，再按中心距离排列。一处断线可以影响多对，行数不等于故障数。",
    );
    selectRow(0);
  }
  function selectRow(index) {
    chosen = index;
    const item = category.rows[index];
    spot = category.key === "copper" ? item : null;
    pair = spot ? null : item.slice();
    if (spot) {
      const obj = data.changes.examples[index];
      $("face").value = String(obj.face);
    } else $("face").value = "0";
    flipped = false;
    next = 0;
    redraw(false);
  }
  function tapPin(i) {
    if (!data) return;
    if (!pair) {
      const other = i === 0 ? 1 : 0;
      pair = [i, other];
      next = 1;
    } else {
      if (pair[1 - next] === i) next = 1 - next;
      pair[next] = i;
      next = 1 - next;
    }
    spot = chosen = null;
    redraw(true);
  }
  function setPin(which, i) {
    if (!data || !Number.isInteger(i) || i < 0) return;
    const other = 1 - which;
    if (!pair) pair = [0, 1];
    if (pair[other] === i) pair[other] = pair[which];
    pair[which] = i;
    chosen = spot = null;
    next = other;
    redraw(false);
  }
  function redraw(keep = true) {
    if (!data) return;
    const board = flipped ? data.reference : data.target;
    const face = Number($("face").value);
    const trace = pair ? C.trace(board, ...pair) : null;
    const detail = $("detail"),
      key = $("key");
    for (const [i, button] of Array.from($("rows").children).entries())
      pressed(button, chosen === i);
    pressed($("target"), !flipped);
    pressed($("reference"), flipped);
    const [x, y, u, v] = board.outline;
    say("size", "顶视  " + Number((u - x).toFixed(3)) + " × " + Number((v - y).toFixed(3)) + " mm");
    key.replaceChildren();
    if (pair) {
      const result = F.decision(data, pair);
      const [a, b] = pair.map(label);
      if (trace.closed) key.append(text("span", "一条连通路径"));
      else key.append(text("span", a + " 的铜区"), text("span", b + " 的铜区", "sky"));
      const desc = result.nets + " · " + result.sides;
      detail.replaceChildren(
        text("h2", a + " ↔ " + b),
        text("p", result.meaning),
        text("small", desc),
      );
      say("meter", (flipped ? "原版" : "待查") + (trace.closed ? " · 铜图相通" : " · 铜图断开"));
      const msg = trace.closed
        ? trace.red.length + trace.collars.length + " 个图元，跨层 " + trace.holes.length + " 次"
        : "两个独立铜区";
      say("route", face ? msg + " · 只显示" + F.side(face) : msg);
      $("pinA").value = String(pair[0]);
      $("pinB").value = String(pair[1]);
    } else {
      const direction = describeSpot(spot);
      const present = (spot.kind === "missing") === flipped;
      key.append(text("span", F.side(spot.face) + " · " + direction + "取样点", "mark"));
      const title = F.side(spot.face) + direction;
      const note =
        spot.kind === "missing" ? "原版在此有铜，待查包没有。" : "待查包在此有铜，原版没有。";
      detail.replaceChildren(text("h2", title), text("p", note), text("small", F.xy(spot.xy)));
      say("meter", (flipped ? "原版" : "待查") + (present ? " · 此处有铜" : " · 此处无铜"));
      say("route", face && face !== spot.face ? "请切换到" + F.side(spot.face) : F.xy(spot.xy));
      $("pinA").value = $("pinB").value = "";
    }
    diagram.set(
      { board, trace, pair, spot, face, label, span: spot ? C.contextSpan(data, spot) : null },
      keep,
    );
    facts();
  }
  function facts() {
    const root = $("facts");
    root.replaceChildren();
    if (!$("proof").open || !data) return;
    const doc = C.documentFor(data);
    function section(title, lines) {
      const block = document.createElement("section");
      block.append(text("h3", title), text("p", lines.filter(Boolean).join("\n")));
      root.append(block);
      return block;
    }
    function meta(name, board) {
      const block = section(name + " · " + board.version, [
        board.files + " 个 ZIP 成员，" + board.objects + " 个正片图元。",
        board.count + " 个端点，" + board.drills + " 个金属化孔，其中 " + board.vias + " 个过孔。",
        "板框对角  " +
          F.xy(board.outline_mm.slice(0, 2)) +
          "  至  " +
          F.xy(board.outline_mm.slice(2)),
        board.fly_line ? "带 fly_line 提示，请回到原图核对。" : "未记录 fly_line。",
      ]);
      block.append(
        text("p", "所读成员的 CRC32"),
        text(
          "code",
          Object.entries(board.crc32)
            .map(([k, v]) => k + " " + v)
            .join(" / "),
        ),
      );
    }
    meta("待查包", doc.target);
    if (doc.reference) meta("参考包", doc.reference);
    if (pair) {
      section(
        "当前端点",
        pair.map((i) => {
          const p = doc.pins[i];
          return (
            p.label +
            " · " +
            (p.kind === "DIP" ? "通孔" : F.side(p.face)) +
            " · " +
            F.xy([p.x_mm, p.y_mm]) +
            "\n网名 " +
            (doc.reference ? p.reference_net + " → " : "") +
            p.declared_net
          );
        }),
      );
    }
    const c = doc.changes;
    section("复查依据", [
      "同包核对差异 " + F.count(doc.local) + " 对。",
      c
        ? "相对原版，飞针表中 " +
          doc.renamed +
          " 个端点改名。分组关系变化 " +
          F.count(doc.declared) +
          " 对。"
        : "",
      c
        ? "扣除反向重复后，正片图元删除 " +
          c.removed +
          "，新增 " +
          c.added +
          "。孔位记录删除 " +
          c.removedHoles +
          "，新增 " +
          c.addedHoles +
          "。"
        : "",
      "铜图元各内缩和外扩 5 µm，两个边界的端点分组相同。该值只用于数值复核。",
    ]);
  }

  $("useFiles").onclick = () => {
    if (privateMode) {
      $("userZip").focus();
      return;
    }
    privatePanel(true);
  };
  function changed() {
    discard();
    show("remove", Boolean($("refZip").files.length));
  }
  $("userZip").onchange = $("refZip").onchange = changed;
  $("read").onclick = () => load("");
  $("remove").onclick = () => {
    $("refZip").value = "";
    changed();
  };
  $("clear").onclick = () => {
    privatePanel(false);
    demo(location.hash.slice(1));
    $("sample").focus();
  };
  $("sample").onchange = () => demo($("sample").value);
  for (const button of document.querySelectorAll("[data-demo]"))
    button.onclick = () => demo(button.dataset.demo);
  $("against").onclick = () => useReference(true);
  $("gapTab").onclick = () => {
    if ($("gaps").hidden) near();
  };
  $("connections").onclick = () => {
    if (!data) return;
    revealGap(false);
    show("gapNotice", false);
    redraw();
    hash(current + (full.reference && !data.reference ? "-single" : ""));
  };
  $("alone").onclick = () => useReference(false);
  $("target").onclick = () => {
    flipped = false;
    redraw();
  };
  $("reference").onclick = () => {
    flipped = Boolean(data?.reference);
    redraw();
  };
  $("face").onchange = () => redraw();
  $("whole").onclick = diagram.home;
  $("locate").onclick = diagram.locate;
  $("minus").onclick = () => diagram.zoom(1 / 1.65);
  $("plus").onclick = () => diagram.zoom(1.65);
  $("pinA").onchange = () => setPin(0, $("pinA").selectedIndex - 1);
  $("pinB").onchange = () => setPin(1, $("pinB").selectedIndex - 1);
  $("proof").ontoggle = facts;
  $("exampleFile").onclick = () => {
    if (!privateMode && current)
      download(bytes(current), "application/zip", "ProbeSplit-" + current + ".zip");
  };
  $("basisFile").onclick = () => {
    if (!privateMode) download(bytes("K01"), "application/zip", "ProbeSplit-K01.zip");
  };
  $("json").onclick = () => {
    if (!data) return;
    const report = C.documentFor(data);
    if (!privateMode) report.public_example = current;
    download(JSON.stringify(report, null, 2) + "\n", "application/json", "ProbeSplit-check.json");
  };
  // Loading a different hash cannot trigger any import or change a private report.
  addEventListener("hashchange", () => demo(location.hash.slice(1)));
  addEventListener("pagehide", () => {
    if (privateMode) privatePanel(false);
    else discard();
  });
  addEventListener("pageshow", (e) => {
    if (e.persisted && !data) demo(location.hash.slice(1));
  });
  if (/^https?:$/.test(location.protocol)) $("offline").href = location.pathname;
  privatePanel(false);
  demo(location.hash.slice(1));
})();
