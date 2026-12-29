/* Measured from target artwork. The geometry, graph and optional simulated
   bridge are computed in a single per-selection worker. */
const FabGapView = (() => {
  "use strict";
  const D = FabGap,
    M = FabMap,
    PAGE = 8;
  const um = (s) => D.microns(s.distance);
  const size = (s) => (s ? String(um(s)) : "—");
  const center = (p, q) => p.map((n, i) => (n + q[i]) / 2);
  const coord = (p) => p.map((n) => n.toFixed(4)).join(", ");
  const clamp = (n, m, z) => Math.max(m, Math.min(n, z));
  const bridgeColor = "#ff7766";
  function dimension(view, w, h, [x, y], [u, v], label, simulated) {
    const add = M.add;
    const d = Math.hypot(x - u, y - v),
      a = (x + u) / 2,
      b = (y + v) / 2;
    if (d < 13) {
      M.cross(view, a, b, 11);
      return;
    }
    const guide = { x1: x, y1: y, x2: u, y2: v };
    if (!simulated) {
      add(view, "line", { ...guide, stroke: "#10272b", "stroke-width": 4 });
      add(view, "line", {
        ...guide,
        stroke: "#fffdec",
        "stroke-width": 1.7,
        "stroke-dasharray": "5 3",
      });
    }
    for (const [cx, cy] of [
      [x, y],
      [u, v],
    ]) {
      add(view, "circle", { cx, cy, r: 5, fill: "#09272c", stroke: "#fff", "stroke-width": 1.5 });
      add(view, "circle", { cx, cy, r: 1.85, fill: simulated ? bridgeColor : "#fff" });
    }
    // Offset the ruler label so the two edge markers remain distinguishable.
    let dx = (v - y) / d,
      dy = (x - u) / d;
    if (dy > 0) {
      dx = -dx;
      dy = -dy;
    }
    const half = label.length * 4.65 + 11,
      offset = 35 + Math.abs(dx) * half;
    const limits = (sign) => [
      clamp(a + dx * offset * sign, half + 4, w - half - 4),
      clamp(b + dy * offset * sign, 16, h - 16),
    ];
    for (const sign of [1, -1]) {
      const [cx, cy] = limits(sign);
      if (Math.abs((cx - a) * dx + (cy - b) * dy) < Math.abs(dx) * half + Math.abs(dy) * 13 + 6)
        continue;
      add(view, "line", {
        x1: a,
        y1: b,
        x2: cx,
        y2: cy,
        stroke: "#e5f8ef",
        "stroke-width": 1,
        "stroke-dasharray": "2 3",
      });
      add(view, "rect", {
        x: cx - half,
        y: cy - 13,
        width: half * 2,
        height: 26,
        rx: 5,
        fill: "#062125",
        stroke: "#83af9d",
        "stroke-width": 1,
      });
      add(
        view,
        "text",
        { x: cx, y: cy + 5, fill: "#fff", "text-anchor": "middle", "font-size": 15 },
        label,
      );
      break;
    }
  }
  function draw(svg, board, plan, row, kind, trial, zoom) {
    const w = svg.clientWidth,
      h = svg.clientHeight;
    if (!w || !h) return "";
    const s = row[kind];
    const view = document.createDocumentFragment();
    svg.setAttribute("viewBox", "0 0 " + w + " " + h);
    const add = M.add;
    if (!s) {
      add(
        view,
        "text",
        { x: w / 2, y: h / 2, "text-anchor": "middle", fill: "#c0e6da" },
        kind === "pads" ? "没有同层焊盘对" : "没有同层铜区",
      );
      svg.replaceChildren(view);
      return "";
    }
    const [x, y, u, v] = board.outline;
    const whole = Math.min((w - 32) / (u - x), (h - 32) / (v - y));
    const near = Math.max(whole, Math.min(w, h) / Math.max(1.4, s.distance * 2.6));
    // At every zoom level both edge coordinates must fit on the screen.
    const max = Math.min(
      (w - 40) / Math.abs(s.p[0] - s.q[0]),
      (h - 40) / Math.abs(s.p[1] - s.q[1]),
      4000,
    );
    const scale = zoom === 0 ? whole : Math.max(whole, Math.min(near * zoom, max));
    const [cx, cy] = scale === whole ? center([x, y], [u, v]) : center(s.p, s.q);
    const ox = w / 2 - cx * scale,
      oy = h / 2 + cy * scale;
    const px = ([a, b]) => [ox + a * scale, oy - b * scale];
    const metal = add(view, "g", {
      transform: "translate(" + ox + " " + oy + ") scale(" + scale + " " + -scale + ")",
    });
    add(metal, "rect", {
      x,
      y,
      width: u - x,
      height: v - y,
      fill: "#103c3e",
      stroke: "#67a293",
      "stroke-width": 1.1 / scale,
    });
    const dim = "#54897f",
      other = "#ffad85";
    const visible = (m) => m.face === s.face;
    const focus = (m) => kind === "all" || m.group === "Pad";
    for (const m of board.objects) if (visible(m)) M.mark(metal, m, focus(m) ? dim : "#295655");
    const extra = (trial?.touched || []).filter((i) => i !== row.a && i !== row.b);
    for (const i of [...extra, row.a, row.b]) {
      const color = i === row.a ? M.AMBER : i === row.b ? M.SKY : other;
      for (const id of plan.nets[i].metal) {
        const m = board.objects[id];
        if (visible(m) && focus(m)) M.mark(metal, m, color);
      }
    }
    if (trial)
      M.mark(metal, { shape: "L", a: s.p, b: s.q, w: trial.width, h: trial.width }, bridgeColor);
    for (const hole of board.holes) M.mark(metal, hole, "#061d21");
    dimension(view, w, h, px(s.p), px(s.q), size(s) + " µm", !!trial);
    const magnitude = 10 ** Math.floor(Math.log10(75 / scale));
    const mm = [5, 2, 1].find((k) => k * magnitude * scale <= 75) * magnitude;
    const length = mm * scale,
      mark = mm >= 1 ? Number(mm.toFixed(3)) + " mm" : Number((mm * 1000).toFixed(2)) + " µm";
    const rule = add(view, "g", { transform: "translate(9 " + (h - 31) + ")" });
    add(rule, "rect", {
      x: 0,
      y: 0,
      width: Math.max(66, length + 18),
      height: 29,
      rx: 4,
      fill: "#052025",
      opacity: 0.94,
    });
    add(rule, "path", {
      d: "M9 17v5h" + length + "v-5",
      fill: "none",
      stroke: "#cbe5de",
      "stroke-width": 1.5,
    });
    add(rule, "text", { x: 9, y: 13, fill: "#d5efe9", "font-size": 12 }, mark);
    svg.replaceChildren(view);
    return { scale, whole, max };
  }
  function mount({ $, task, show, say, pressed, text, download, onFail }) {
    let board = null,
      plan = null,
      report = null,
      row = null,
      worker = null,
      timer = null;
    let trial = null,
      uncertain = "",
      pending = false,
      serial = 0;
    let key = "",
      kind = "all",
      limit = 200,
      ordered = [],
      page = 0,
      zoom = 1,
      reverse = false;
    const inputs = ["netA", "netB"];
    const presetButtons = document.querySelectorAll("[data-limit]");
    const pair = (r) => plan.nets[r.a].name + " ↔ " + plan.nets[r.b].name;
    const display = document.createDocumentFragment.bind(document);
    const isIn = (r) => !!r[kind] && um(r[kind]) <= limit;
    const findThird = () =>
      key === "Pulse" &&
      plan.rows.find((r) => plan.nets[r.a].name === "CC1" && plan.nets[r.b].name === "GND");
    function clearTest() {
      trial = null;
      uncertain = "";
      serial++;
    }
    function reset() {
      clearTimeout(timer);
      worker?.terminate();
      clearTest();
      worker = board = plan = report = row = null;
      pending = false;
      key = "";
      ordered = [];
      page = 0;
      zoom = 1;
      kind = "all";
      limit = 200;
      $("gapLimit").value = String(limit);
      $("gapLimit").setCustomValidity("");
      $("gapLimit").removeAttribute("aria-invalid");
      reverse = false;
      show("invalidRange", false);
      $("saveGaps").disabled = false;
      for (const id of [
        ...inputs,
        "gapRows",
        "nearSvg",
        "nearFace",
        "nearLegend",
        "nearScale",
        "gapSize",
        "gapCoord",
        "gapHeadline",
        "gapSubtitle",
        "windowCount",
        "bandHelp",
        "pageCount",
        "stressTitle",
        "stressText",
        "gapAssumptions",
        "invalidRange",
        "signal",
      ])
        $(id).replaceChildren();
      show("gapReady", false);
      show("gapPending", false);
      show("tryThird", false);
      show("gapAction", false);
      $("gapAction").onclick = null;
      say("gapAction", "");
    }
    function timeout() {
      clearTimeout(timer);
      timer = setTimeout(() => {
        if (worker) onFail("间距计算超时，已停止并清空本次间距图。");
      }, 30000);
    }
    function open(target, name, mode) {
      reset();
      board = target;
      key = name;
      show("gapPending", true);
      const url = URL.createObjectURL(new Blob([task], { type: "text/javascript" }));
      let engine;
      try {
        engine = worker = new Worker(url);
      } catch {
        onFail("无法启动本机计算。");
        return;
      } finally {
        URL.revokeObjectURL(url);
      }
      engine.onerror = (e) => {
        e.preventDefault();
        if (worker === engine) onFail("浏览器无法完成本次间距复算。");
      };
      engine.onmessage = (e) => {
        if (worker !== engine) return;
        clearTimeout(timer);
        const data = e.data;
        if (data.error) {
          onFail(data.error);
          return;
        }
        try {
          if (data.plan) {
            plan = data.plan;
            init(mode);
          } else {
            pending = false;
            if (data.serial === serial) {
              trial = data.bridge || null;
              uncertain = data.unstable || "";
            }
            redraw();
          }
        } catch {
          onFail("无法显示计算结果，请另选一份样板复查。");
        }
      };
      timeout();
      engine.postMessage({ op: "gaps", board });
    }
    function init(mode) {
      for (const id of inputs) {
        const list = display();
        for (const [i, n] of plan.nets.entries()) {
          const option = text("option", n.name);
          option.value = String(i);
          list.append(option);
        }
        $(id).replaceChildren(list);
      }
      show("gapPending", false);
      show("gapReady", true);
      show("tryThird", Boolean(findThird()));
      rank();
      const chosen = (mode === "miss" && report.firstOutside) || (mode === "third" && findThird());
      select(chosen || ordered[0]);
      if (chosen && row.all) simulate();
    }
    function rank() {
      report = D.summarize(plan, limit, kind);
      ordered = report.sorted.concat(plan.rows.filter((r) => !r[kind]));
    }
    function select(next, flip = false) {
      if (!next) return;
      row = next;
      clearTest();
      zoom = 1;
      reverse = flip;
      $("netA").value = String(reverse ? row.b : row.a);
      $("netB").value = String(reverse ? row.a : row.b);
      page = Math.floor(ordered.indexOf(row) / PAGE);
      redraw();
    }
    function listRows() {
      const list = display(),
        count = Math.ceil(ordered.length / PAGE);
      const offset = page * PAGE;
      const included = report.inside.length;
      for (const [i, r] of ordered.slice(offset, offset + PAGE).entries()) {
        const active = r === row,
          n = i + offset,
          inside = n < included;
        const button = text("button", "", "gapRow" + (inside ? " chosen" : ""));
        button.title = pair(r);
        button.append(
          text("span", r[kind] ? String(n + 1) : "—"),
          text("strong", pair(r)),
          text("span", size(r.all), kind === "all" ? "sortCol" : ""),
          text("span", size(r.pads), kind === "pads" ? "sortCol" : ""),
        );
        pressed(button, active);
        button.setAttribute(
          "aria-label",
          pair(r) +
            "，" +
            (inside ? "范围内" : "未纳入") +
            "。铜边 " +
            (r.all ? size(r.all) + " 微米" : "无同面位置") +
            "，焊盘 " +
            (r.pads ? size(r.pads) + " 微米" : "无同面位置"),
        );
        button.onclick = () => {
          select(r);
          $("gapRows").querySelector('[aria-pressed="true"]')?.focus({ preventScroll: true });
        };
        list.append(button);
      }
      $("gapRows").replaceChildren(list);
      $("prevPage").disabled = page === 0;
      $("nextPage").disabled = page >= count - 1;
      say("pageCount", String(page + 1) + " / " + count + " 页");
    }
    function displayKind() {
      return trial ? "all" : kind;
    }
    function displayRow() {
      if (!reverse) return row;
      const view = displayKind(),
        s = row[view];
      return {
        ...row,
        a: row.b,
        b: row.a,
        [view]: s ? { ...s, p: s.q, q: s.p, marks: [s.marks[1], s.marks[0]] } : null,
      };
    }
    function render() {
      if (!row || !plan) return;
      const level = draw($("nearSvg"), board, plan, displayRow(), displayKind(), trial, zoom);
      for (const name of ["nearFull", "nearDetail"]) $(name).disabled = !level;
      $("lessDetail").disabled = !level || level.scale === level.whole;
      $("moreDetail").disabled = !level || level.scale >= level.max - 1e-7;
      pressed($("nearFull"), level && zoom === 0);
      pressed($("nearDetail"), level && zoom === 1);
    }

    function info() {
      const n = report.inside.length,
        k = report.k;
      const labels = { Pulse: "555 样板", Practice: "练习板" };
      const title = k
        ? "最近 " +
          k +
          " 对，" +
          (report.shared === 0 ? "两份名单没有重合" : "两种量法重合 " + report.shared + " 对")
        : "找不到两套可对照的同层距离";
      say("gapHeadline", title);
      say(
        "gapSubtitle",
        (labels[key] || key || "待查包") +
          " · " +
          plan.nets.length +
          " 张网，" +
          plan.rows.length +
          " 对。比较全部铜边与只看焊盘的排查顺序。",
      );
      say("windowCount", n + " / " + plan.rows.length + " 对");
      say(
        "bandHelp",
        "绿线标出范围内 · 未纳入 " +
          report.outside +
          " 对" +
          (report.noFace ? "，其中 " + report.noFace + " 对无同层位置" : "") +
          " · 单位 µm",
      );
      for (const button of presetButtons) pressed(button, Number(button.dataset.limit) === limit);
      pressed($("allCopper"), kind === "all");
      pressed($("onlyPads"), kind === "pads");
      const item = displayRow()[displayKind()];
      say("nearFace", item ? (item.face === 1 ? "顶面" : "底面") + " · 俯视" : "");
      say(
        "nearLegend",
        item
          ? "① 黄　② 蓝" +
              (trial
                ? "　红线为模拟搭桥" +
                  (trial.touched.length > 2 ? "　橙为额外连入" : "") +
                  (kind === "pads" ? "　图按铜边，表按焊盘" : "")
                : kind === "pads"
                  ? "　暗色走线及过孔不计入"
                  : "　灰绿为其余铜区")
          : "请选择有同面位置的两张网",
      );
      say(
        "nearScale",
        item
          ? [item.marks[0], item.marks[1]]
              .map(
                (id) =>
                  ({ Track: "走线", Pad: "焊盘", Via: "过孔" })[board.objects[id].group] || "铜区",
              )
              .join(" ↔ ")
          : "",
      );
      const pos = ordered.indexOf(row);
      say(
        "gapSize",
        row[kind]
          ? (kind === "pads" ? "焊盘 " : "") +
              size(row[kind]) +
              " µm · 第 " +
              (pos + 1) +
              " 对 · " +
              (isIn(row) ? "范围内" : "范围外")
          : "不参与本次排序",
      );
      say(
        "gapCoord",
        item
          ? (trial ? "铜边 " : "") + coord(item.p) + " → " + coord(item.q) + " mm"
          : "短横线表示无同层位置，不能按零间距解读。",
      );
      const other = kind === "pads" ? row.all : row.pads,
        caption = kind === "pads" ? "全部铜边" : "只看焊盘";
      const alt = other
        ? size(other) +
          " µm，第 " +
          (D.ranked(plan, kind === "pads" ? "all" : "pads").indexOf(row) + 1) +
          " 对"
        : "没有同面位置";
      say(
        "gapAssumptions",
        pair(row) +
          "，" +
          caption +
          "时" +
          alt +
          "。间距以待查包为准。飞针分组与同包铜图相符，仍可能偏离原设计。",
      );
    }
    function stress() {
      const wire = $("tryWire"),
        miss = $("tryMiss"),
        third = $("tryThird");
      wire.disabled = pending || !row.all;
      miss.disabled = pending || !report.firstOutside?.all;
      third.disabled = pending;
      say("tryWire", trial ? "撤去模拟" : kind === "pads" ? "按铜边模拟" : "模拟搭桥");
      const n = report.inside.length;
      $("saveGaps").disabled = pending || $("gapLimit").hasAttribute("aria-invalid");
      const signal = $("signal").parentElement,
        action = $("gapAction");
      signal.classList.remove("miss", "ok");
      action.onclick = null;
      show("gapAction", false);
      if (pending) {
        say("stressTitle", "正在重算铜图与端点通断");
        say("stressText", "只在这个页面的内存副本上加入一条直线。");
        say("signal", "正在本机复算…");
      } else if (uncertain) {
        say("stressTitle", "这次没有给模拟结论");
        say("stressText", uncertain + " 原文件未改动。");
        say("signal", "模拟未通过复核");
        signal.classList.add("miss");
      } else if (trial) {
        const hits = D.visibility(report, trial);
        const others = trial.touched
          .filter((i) => i !== row.a && i !== row.b)
          .map((i) => plan.nets[i].name);
        signal.classList.add(hits.length ? "ok" : "miss");
        say(
          "signal",
          "模拟 · " +
            trial.different +
            " 对端点变化，" +
            (n ? "范围内 " + hits.length + "\u00a0/\u00a0" + n + " 对网可见" : "范围内没有网对"),
        );
        const who = others.length ? "还连到了 " + others.join("、") : "只连到所选两张网";
        say("stressTitle", pair(row) + " 搭桥后，" + who);
        const first = hits.length
          ? "其中 " + pair(plan.rows[hits[0]]) + " 会从断开变成连通。"
          : n
            ? "按当前范围逐对核对，看不出这次变化。"
            : "当前范围没有可核对的网对。";
        const threshold = D.firstVisible(plan, report, trial);
        if (!hits.length && threshold !== null && threshold <= 1000000) {
          say("gapAction", "试 " + threshold + " µm");
          action.onclick = () => {
            $("gapLimit").value = String(threshold);
            cutoff(threshold);
          };
        } else {
          say("gapAction", "撤去红线");
          action.onclick = simulate;
        }
        show("gapAction", true);
        const change =
          threshold === null
            ? "在这种量法下，受影响的网对都没有同层位置。"
            : !hits.length
              ? "把范围调到 " + threshold + " µm 或更大再试。"
              : "按当前量法，范围从 " + threshold + " µm 起能检出这次变化。";
        say(
          "stressText",
          "在原图两处最近铜边之间加一条 60 µm 宽的线。" +
            trial.affected.length +
            " 对网、" +
            trial.different +
            " 对端点改变通断。" +
            first +
            change,
        );
      } else {
        const skip = report.firstOutside;
        if (skip?.all) {
          show("gapAction", true);
          say("gapAction", "试这对");
          action.onclick = $("tryMiss").onclick;
        }
        say(
          "signal",
          skip && skip.all
            ? "范围外　" +
                pair(skip) +
                (skip[kind] ? " · " + size(skip[kind]) + "\u00a0µm" : " · 无同层焊盘")
            : report.sorted.length
              ? "已纳入全部可量的网对"
              : "没有可量的同面位置",
        );
        say(
          "stressTitle",
          !row.all ? "没有同层位置，不能模拟直连" : "如果 " + pair(row) + " 之间多出一条铜线？",
        );
        say(
          "stressText",
          "在两网最近的铜边之间加一条 60 µm 宽的直线，重算整张板。检查所选范围能否发现这次变化。" +
            (kind === "pads" ? "图上搭桥仍按全部铜边，筛选只看焊盘。" : ""),
        );
      }
    }
    function redraw() {
      if (!row) return;
      info();
      stress();
      listRows();
      render();
    }
    function simulate() {
      if (pending || !row?.all) return;
      if (trial) {
        clearTest();
        redraw();
        return;
      }
      clearTest();
      pending = true;
      timeout();
      worker.postMessage({ op: "bridge", id: row.id, serial });
      redraw();
    }
    function cutoff(value) {
      if (!row) return;
      if (!Number.isSafeInteger(value) || value < 0 || value > 1000000) {
        $("gapLimit").setCustomValidity("请输入 0 到 1,000,000 的整数微米数。");
        $("gapLimit").setAttribute("aria-invalid", "true");
        show("invalidRange", true);
        say("invalidRange", "请输入 0 到 1,000,000 的整数。仍按 " + limit + " µm 显示。");
        $("saveGaps").disabled = true;
        return;
      }
      show("invalidRange", false);
      $("gapLimit").setCustomValidity("");
      $("gapLimit").removeAttribute("aria-invalid");
      $("saveGaps").disabled = false;
      limit = value;
      rank();
      redraw();
    }
    function orderBy(k) {
      if (!row || k === kind) return;
      kind = k;
      rank();
      page = Math.floor(ordered.indexOf(row) / PAGE);
      if (!trial) zoom = 1;
      redraw();
    }
    function pick() {
      if (!row) return;
      const a = $("netA").selectedIndex,
        b = $("netB").selectedIndex;
      if (a === b) {
        select(row, !reverse);
        return;
      }
      select(
        plan.rows.find((r) => r.a === Math.min(a, b) && r.b === Math.max(a, b)),
        a > b,
      );
    }
    $("netA").onchange = $("netB").onchange = pick;
    $("nearFull").onclick = () => {
      zoom = 0;
      render();
    };
    $("nearDetail").onclick = () => {
      zoom = 1;
      render();
    };
    $("lessDetail").onclick = () => {
      zoom = zoom <= 1 / 128 ? 0 : zoom / 1.7;
      render();
    };
    $("moreDetail").onclick = () => {
      zoom = zoom === 0 ? 1 : zoom * 1.7;
      render();
    };
    $("prevPage").onclick = () => {
      if (page > 0) {
        page--;
        listRows();
      }
    };
    $("nextPage").onclick = () => {
      if ((page + 1) * PAGE < ordered.length) {
        page++;
        listRows();
      }
    };
    $("allCopper").onclick = () => orderBy("all");
    $("onlyPads").onclick = () => orderBy("pads");
    $("gapLimit").oninput = (e) => cutoff(e.target.valueAsNumber);
    for (const button of presetButtons)
      button.onclick = () => {
        $("gapLimit").value = button.dataset.limit;
        cutoff(Number(button.dataset.limit));
      };
    $("tryWire").onclick = simulate;
    $("tryMiss").onclick = () => {
      if (!report?.firstOutside || pending) return;
      select(report.firstOutside);
      simulate();
    };
    $("tryThird").onclick = () => {
      if (!plan || pending) return;
      const target = findThird();
      if (target) {
        select(target);
        simulate();
      }
    };
    $("saveGaps").onclick = () => {
      if (!row) return;
      const data = D.documentFor(board, plan, report, trial);
      if (key) data.public_example = key;
      download(JSON.stringify(data, null, 2) + "\n", "application/json", "ProbeSplit-gap.json");
    };
    new ResizeObserver(render).observe($("nearSvg"));
    return { open, reset };
  }
  return { mount };
})();
