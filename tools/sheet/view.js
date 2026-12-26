(() => {
  "use strict";
  const $ = (id) => document.getElementById(id);
  const D = JSON.parse($("data").textContent);
  const book = SplitBook.create(ProbeEngine, D);
  const names = { STAR: "三支路", LOOP: "并联回路", LINK4: "四点原板", LINK5: "五点改版" };
  const causes = {
    STAR: { T01: "A 臂", T02: "C 臂", T03: "B 臂" },
    LOOP: { T01: "下路开路", T02: "上路开路" },
    LINK: {
      T01: "B 臂",
      T02: "A 臂",
      T03: "主干左侧",
      T04: "D 臂",
      T05: "C 臂",
      V01: "过孔失联",
      T06: "主干右侧",
    },
  };
  const tasks = {
    STAR: "建议从 03 区开始。前两笔都断时，还要不要量第三笔？",
    LOOP: "比较 05、06、07 区。只量两端，能证明两条路径都完好吗？",
    LINK4: "比较 10、11、12 区。六对读数都记下，能分清三个位置吗？",
    LINK5: "从 10 区换到 14 区。再比 15 和 16 区，新增 E 点能分清哪些情况？",
  };
  const details = [
    "三条支路都在。先试试改变第一笔的测量顺序。",
    "B 臂缺失。A 与 C 仍在同一块铜区。",
    "A、B 两条支路同时缺失。第三笔能排除只断 A 臂的解释。",
    "A 臂缺失。留意 BC 和 03 区的区别。",
    "两条路径都在。端点相通不能排除任一路单独断开。",
    "上路少了一段，下路还通。与 05 区的读数相同。",
    "下路少了一段，上路还通。与 05 区的读数相同。",
    "上下两条路径都断了。任何一处单断都不能解释这个结果。",
    "完好跨层连接。端点分布在板的两面。",
    "主干左侧有缺口。只有四个测点时，与 11、12 区同表。",
    "这里没有过孔。四个测点的读数与 10、12 区相同。",
    "主干右侧有缺口。只看原有的四个测点，与 10、11 区相同。",
    "完好对照。E 是新增的正面触点，直径 0.8 mm。",
    "左侧缺口把 E 留在 C、D 一侧，故 AE 断。与 10 区对照。",
    "没有过孔。E 留在 A、B 一侧，故 AE 通。仍和 16 区同表。",
    "缺口在 E 与过孔之间。增加 E 后仍无法和 15 区区分。",
  ];
  const title = { plot: "文件演练", manual: "手工记录" };
  const val = { closed: "通", open: "断", skip: "跳过" };
  const langFace = ["", "正面", "背面"];
  const pad = (n) => String(n).padStart(2, "0");
  const label = (c, n) => c[0] + n + " ↔ " + c[1] + n;
  const item = (tag, txt, css = "") => {
    const e = document.createElement(tag);
    e.textContent = txt;
    if (css) e.className = css;
    return e;
  };
  const icon = (tag, attrs, parent) => {
    const node = document.createElementNS("http://www.w3.org/2000/svg", tag);
    for (const [key, val] of Object.entries(attrs)) node.setAttribute(key, val);
    parent.append(node);
    return node;
  };
  const pressed = (id, flag) => $(id).setAttribute("aria-pressed", String(flag));
  let mode = "plot",
    n = 3,
    choice = "",
    reveal = false,
    mapSide = 1,
    answer = null,
    timer;
  const here = () => D.zones[n - 1];
  const status = () => book.state(mode, n);
  const namesFor = (k) => (k === "OK" ? "无故障" : (causes[here().key] ?? causes.LINK)[k]);
  function say(text) {
    clearTimeout(timer);
    $("message").textContent = text;
    $("message").hidden = false;
    timer = setTimeout(() => {
      $("message").hidden = true;
    }, 4200);
  }
  function confirmAction(message, callback) {
    $("askText").textContent = message;
    answer = callback;
    $("ask").showModal();
    $("cancel").focus();
  }
  $("ok").onclick = () => {
    $("ask").close();
    const action = answer;
    answer = null;
    action?.();
  };
  $("cancel").onclick = () => $("ask").close();
  $("ask").oncancel = () => {
    answer = null;
  };
  function draw(parent, face, setting) {
    const [w, h] = D.size;
    const zoom = setting === "zoom",
      mark = setting === "whole",
      print = setting === "print",
      back = face === 2;
    const rect = here().rect;
    let [x, y, a, b] = zoom ? rect : [0, 0, w, h];
    if (back) x = w - x - a;
    const txt = langFace[face] + (zoom ? " " + pad(n) + " 区" : "全板");
    const pts = choice ? [...choice].map((k) => k + n).filter((k) => D.points[k][0] === face) : [];
    const svg = icon(
      "svg",
      {
        viewBox: [x, y, a, b].join(" "),
        role: "img",
        "aria-label": txt + (zoom && pts.length ? "，本次测点 " + pts.join("、") : ""),
        class: back ? "back" : "front",
      },
      parent,
    );
    const g = icon("g", back ? { transform: `translate(${w} 0) scale(-1 1)` } : {}, svg);
    // A viewBox can show neighbouring objects through its unused margins.
    // Restrict all layers, including the mirrored back, to this tile only.
    if (zoom) {
      const id = "window" + face;
      const clip = icon("clipPath", { id, clipPathUnits: "userSpaceOnUse" }, icon("defs", {}, svg));
      icon("rect", { x: rect[0], y: rect[1], width: a, height: b }, clip);
      g.setAttribute("clip-path", `url(#${id})`);
    }
    icon("rect", { width: w, height: h, class: "substrate" }, g);
    if (zoom && reveal) icon("use", { href: "#copper" + face, class: "copper" }, g);
    for (const key of ["mask", "labels"]) icon("use", { href: "#" + key + face, class: key }, g);
    if (mark && (!back || n >= 9)) {
      const [left, top, width, height] = rect;
      icon(
        "rect",
        {
          x: left + 0.4,
          y: top + 0.4,
          width: width - 0.8,
          height: height - 0.8,
          rx: 0.5,
          class: "area",
        },
        g,
      );
    }
    if (print) return;
    if (zoom)
      for (const k of pts) {
        const [, cx, cy] = D.points[k],
          css = k[0] === choice[0] ? "probe" : "probe alt";
        const r = k[0] === "E" ? 0.66 : 1;
        icon("circle", { cx, cy, r, class: css }, g);
        icon("circle", { cx, cy, r: r + 0.21, class: css + " dash" }, g);
      }
  }
  function renderBoard() {
    const zone = here();
    $("zoneTitle").replaceChildren(
      item("span", pad(n) + " 区"),
      document.createTextNode(names[zone.key]),
    );
    $("canvas").replaceChildren();
    for (const face of n < 9 ? [1] : [1, 2]) {
      const fig = item("figure", ""),
        caption = item("figcaption", face === 2 ? "背面 · 左右翻板" : "正面 · 标题朝上");
      caption.append(item("b", face === 1 ? "TOP" : "BOTTOM"));
      fig.append(caption);
      draw(fig, face, "zoom");
      $("canvas").append(fig);
    }
    $("guide").replaceChildren();
    if (choice) {
      for (const [j, k] of [...choice].entries()) {
        if (j) $("guide").append(item("em", "↔"));
        const key = k + n,
          p = item("span", "");
        p.append(item("b", key), document.createTextNode(langFace[D.points[key][0]]));
        $("guide").append(p);
      }
    } else
      $("guide").textContent = reveal ? "当前显示导出铜层和孔位" : "铜层已隐藏 · 可在测量栏另选一对";
    $("question").textContent = tasks[zone.key];
    pressed("reveal", reveal);
    $("reveal").textContent = reveal ? "隐藏铜层" : "揭晓铜层";
  }
  function renderStatus(s) {
    const { r, conflict, obstruction, suggested } = s;
    let css = "",
      head = "",
      why = "";
    if (obstruction) {
      css = "danger";
      head = "暂停判断 · 接触核对未通过";
      why = label(obstruction, n) + " 按设计应相通。请检查点号与接触，再对这一对复测。";
    } else if (r.state === "conflict") {
      css = "danger";
      head = "单处开路解释不了这些读数";
      why = "请复测第 " + conflict.join("、") + " 笔。先排查接触和记录错误，再考虑多处断开。";
    } else if (r.state === "blocked") {
      css = "warning";
      head = "可测组合不足";
      why = "跳过的组合挡住了下一步。可以撤销跳过，或从下方直接选择那一对。";
    } else if (r.next) {
      head = "还剩 " + r.remaining.length + " 种可能";
      why =
        "建议量 " +
        label(suggested, n) +
        "。通会留下 " +
        r.next.closed.length +
        " 种，断会留下 " +
        r.next.open.length +
        " 种。";
    } else {
      head =
        r.state === "unique"
          ? "清单内仅剩 " + namesFor(r.remaining[0])
          : r.remaining.length + " 种情况无法分开";
      if (suggested) {
        css = "warning";
        why =
          "还差 " +
          r.witness.needed +
          " 笔端点核对。先量 " +
          label(suggested, n) +
          "，检查清单外的情况。";
      } else if (r.witness?.unavailable) {
        css = "warning";
        why = "尚有跳过的端点对，通断表未核齐。请先补测。";
      } else {
        why =
          "已直接或间接核齐 " +
          r.witness.known +
          " 对。" +
          (r.remaining.length > 1 ? "这些候选的整张通断表相同。" : "结论仅适用于当前故障清单。");
      }
    }
    $("status").className = css;
    $("result").textContent = head;
    $("advice").textContent = why;
    const box = $("choices");
    box.replaceChildren(
      item(
        "p",
        obstruction
          ? "接触未核实，暂不显示候选。"
          : "只考虑无故障、单段开路和单个过孔失联。核对整张端点表仍可能遗漏同表故障。",
      ),
    );
    if (!obstruction)
      for (const k of r.remaining)
        box.append(item("span", k === "OK" ? namesFor(k) : k + " · " + namesFor(k)));
    if (!obstruction && r.witness)
      box.append(
        item(
          "p",
          `直接记录 ${r.witness.direct} 对，计入传递关系后已知 ${r.witness.known} / ${r.witness.total} 对。`,
        ),
      );
  }
  function renderHistory(s) {
    const area = $("history");
    const count = s.entries.length;
    $("historyTitle").textContent = "本区记录 · " + count + " 笔";
    $("undo").disabled = $("clear").disabled = !count;
    if (!count) {
      area.replaceChildren(
        item(
          "p",
          mode === "plot"
            ? "点“读取一笔”，软件只会得到当前这一对的通断。"
            : "选好同区的两个点，再录入通或断。",
        ),
      );
      return;
    }
    const table = item("table", ""),
      tr = table.createTHead().insertRow(),
      body = table.createTBody();
    for (const v of ["序号", "测点", "读数", "操作"]) tr.append(item("th", v));
    for (let i = count - 1; i >= 0; i--) {
      const { code, value } = s.entries[i],
        row = body.insertRow();
      if (s.conflict.includes(i + 1) || (value === "open" && here().checks.includes(code)))
        row.className = "flagged";
      row.insertCell().textContent = pad(i + 1);
      const pair = row.insertCell();
      pair.textContent = label(code, n);
      if (here().checks.includes(code)) pair.append(item("small", "核对"));
      row.insertCell().append(item("b", val[value], value));
      const repeat = item("button", "复测");
      repeat.setAttribute("aria-label", "复测第 " + (i + 1) + " 笔 " + label(code, n));
      repeat.onclick = () => {
        choice = code;
        showChoice(s);
        $("pair").focus();
      };
      row.insertCell().append(repeat);
    }
    area.replaceChildren(table);
    area.scrollTop = 0;
  }
  function comparison(s) {
    const area = $("proof");
    area.replaceChildren();
    area.hidden = !reveal;
    if (!reveal) return;
    const ref = D.references[n - 1],
      model = D.models[here().key];
    const discrepant = [],
      seen = new Set();
    s.entries.forEach(({ code, value }, i) => {
      if (value === "skip") return;
      seen.add(code);
      if (book.expected(n, code) !== value) discrepant.push(i + 1);
    });
    const direct = model.codes.filter((k) => seen.has(k)).length;
    area.append(
      item("strong", "文件对照 · " + ref.sample),
      item("p", details[n - 1]),
      item("p", "顺序　" + model.codes.join(" · ")),
      item("div", "光绘　" + ref.vector, "bits"),
      item(
        "p",
        "1 为通，0 为断。诊断对已直接测 " +
          direct +
          " / " +
          model.codes.length +
          "，跳过与接触核对不计入覆盖。",
      ),
    );
    if (discrepant.length)
      area.append(
        item(
          "p",
          "与光绘不一致的记录为第 " + discrepant.join("、") + " 笔。请核对点号、接触和实物状态。",
          "fail",
        ),
      );
    else if (seen.size) area.append(item("p", "已录入的有效读数和文件对照一致。没有验证实物。"));
    // M01 is the all-intact reference for several nets, not an interactive replay for all of them.
    if (ref.sample !== "M01") {
      const go = item("a", "在诊断台复现 " + ref.sample + " →");
      go.href = "index.html#lab-" + ref.sample;
      go.target = "_blank";
      go.rel = "noopener";
      area.append(go);
    }
  }
  function showChoice(s) {
    const blank = !choice || s.full;
    $("pair").value = choice;
    $("suggest").disabled = !s.suggested || s.suggested === choice;
    $("sample").hidden = mode !== "plot";
    $("closed").hidden = $("open").hidden = mode === "plot";
    for (const key of ["sample", "open", "closed", "skip"]) $(key).disabled = blank;
    if (s.full) $("advice").textContent = "本区已经记满 96 条，先导出再清空或撤销。";
    renderBoard();
  }
  function render() {
    const s = status(),
      zone = here(),
      counts = book.counts(mode),
      total = counts.reduce((a, b) => a + b, 0);
    for (const k of ["plot", "manual"]) pressed(k, k === mode);
    $("source").textContent = mode === "plot" ? "光绘复算" : "手工录入";
    $("source").className = mode;
    $("explain").textContent =
      mode === "plot"
        ? "按建议读取光绘中一对端点的通断。所有读数来自文件，尚未制板或电测。"
        : "仅限无源、未装件、无外接连接的练习板。无法稳定接触时请跳过。";
    $("progress").textContent = counts.filter(Boolean).length + " / 16 区有记录";
    $("records").textContent = title[mode] + " · 共 " + total + " 笔";
    $("save").disabled = $("csv").disabled = !total;
    D.zones.forEach(({ n: i }) => {
      pressed("zone" + i, n === i);
      $("zone" + i).classList.toggle("recorded", !!counts[i - 1]);
      $("zone" + i).setAttribute(
        "aria-label",
        pad(i) + " 区 " + names[D.zones[i - 1].key] + "，" + counts[i - 1] + " 笔",
      );
    });
    const pair = $("pair");
    pair.replaceChildren(new Option("选一对复测", ""));
    for (const code of [...D.models[zone.key].codes, ...zone.checks]) {
      const repeat = s.entries.some((r) => r.code === code && r.value !== "skip");
      pair.add(
        new Option(
          label(code, n) + (zone.checks.includes(code) ? " · 接触" : repeat ? " · 已测" : ""),
          code,
        ),
      );
    }
    choice = s.suggested ?? "";
    renderStatus(s);
    showChoice(s);
    renderHistory(s);
    comparison(s);
  }
  function change(i) {
    if (i !== n) {
      n = i;
      reveal = false;
    }
    render();
    if ($("zoneTitle").getBoundingClientRect().top < 0) {
      $("zoneTitle").closest("section").scrollIntoView({ block: "start" });
    }
  }
  function fromHash() {
    const m = /^#z(0?[1-9]|1[0-6])$/.exec(location.hash);
    change(m ? Number(m[1]) : 3);
  }
  window.addEventListener("hashchange", fromHash);
  D.zones.forEach((z) => {
    if (z.n % 4 === 1) $("grid").append(item("b", names[z.key]));
    const btn = item("button", pad(z.n));
    btn.id = "zone" + z.n;
    btn.onclick = () => {
      if (n !== z.n) {
        location.hash = "z" + pad(z.n);
      }
    };
    $("grid").append(btn);
  });
  for (const k of ["plot", "manual"])
    $(k).onclick = () => {
      if (k !== mode) {
        mode = k;
        reveal = false;
        render();
      }
    };
  $("pair").onchange = () => {
    choice = $("pair").value;
    showChoice(status());
  };
  $("suggest").onclick = () => {
    const s = status();
    choice = s.suggested;
    showChoice(s);
  };
  for (const action of ["sample", "closed", "open", "skip"])
    $(action).onclick = () => {
      if (!choice) return;
      try {
        book.append(mode, n, choice, action === "sample" ? undefined : action);
        render();
      } catch (e) {
        say(e.message);
      }
    };
  $("undo").onclick = () => {
    const old = book.undo(mode, n);
    render();
    if (old) {
      choice = old.code;
      showChoice(status());
    }
  };
  $("clear").onclick = () =>
    confirmAction(`清空${title[mode]}中第 ${pad(n)} 区的记录？其他分区保持不变。`, () => {
      book.clear(mode, n);
      reveal = false;
      render();
    });
  $("reveal").onclick = () => {
    reveal = !reveal;
    renderBoard();
    comparison(status());
    if (reveal) say("铜层已显示，记录下方可看对照结果");
  };
  function locator() {
    $("mapHeading").textContent = `整板定位 · ${langFace[mapSide]} · ${pad(n)} 区`;
    $("orientation").textContent =
      mapSide === 1
        ? "正面区号从左向右排列。"
        : n < 9
          ? "前八区只在正面落针。"
          : "标题在上。背面从右向左找同一区号。";
    $("flip").textContent = mapSide === 1 ? "翻到背面" : "翻回正面";
    $("map").replaceChildren();
    draw($("map"), mapSide, "whole");
  }
  $("locate").onclick = () => {
    mapSide = 1;
    locator();
    $("whole").showModal();
  };
  $("flip").onclick = () => {
    mapSide = 3 - mapSide;
    locator();
  };
  $("close").onclick = () => $("whole").close();
  function save(type) {
    const json = type === "json";
    const blob = new Blob([json ? book.dump(mode) : book.csv(mode)], {
      type: json ? "application/json" : "text/csv;charset=utf-8",
    });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "SplitLab16-" + mode + "." + type;
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  }
  $("save").onclick = () => save("json");
  $("csv").onclick = () => save("csv");
  $("read").onclick = () => $("input").click();
  $("input").onchange = async () => {
    const file = $("input").files[0];
    $("input").value = "";
    if (!file) return;
    try {
      if (file.size > 256 * 1024) throw Error("记录文件不能超过 256 KiB");
      const raw = await file.text(),
        x = book.parse(raw);
      const prev = book.counts(x.mode).reduce((a, b) => a + b, 0);
      confirmAction(
        `导入${title[x.mode]}的 ${x.count} 笔记录？将替换该来源全部分区已有的 ${prev} 笔，另一来源保持不变。`,
        () => {
          mode = book.restore(raw);
          reveal = false;
          const first = x.zones.findIndex((rows) => rows.length);
          const i = first < 0 ? 1 : first + 1;
          change(i);
          location.hash = "z" + pad(i);
          say("已导入 " + x.count + " 笔记录");
        },
      );
    } catch (e) {
      say(e instanceof SyntaxError ? "文件内容不是有效的 JSON。" : e.message);
    }
  };
  function paper() {
    for (const face of [1, 2]) {
      const row = item("div", "", "sheetrow"),
        image = item("figure", ""),
        lines = item("div", "", "lines");
      image.append(
        item(
          "figcaption",
          face === 1 ? "正面   TOP  /  A、B、E 及前八区" : "背面   BOTTOM  /  09–16 区的 C、D",
        ),
      );
      draw(image, face, "print");
      for (const z of D.zones.slice((face - 1) * 8, face * 8)) {
        const codes = D.models[z.key].codes;
        const line = item("div", "");
        line.append(item("strong", pad(z.n)));
        const cells = item("span", "");
        cells.className = codes.length === 10 ? "long" : "short";
        for (const code of codes) cells.append(item("span", code + "___"));
        line.append(cells);
        lines.append(line);
      }
      row.append(image, lines);
      $("paperMaps").append(row);
    }
  }
  $("print").onclick = () => window.print();
  fromHash();
  paper();
})();
