(() => {
  "use strict";
  const Lab = BlindBench,
    Solver = BlindStrategy;
  const $ = (id) => document.getElementById(id);
  const put = (id, txt) => {
    $(id).textContent = txt;
  };
  const label = { OK: "完好", L: "左段", M: "中段", R: "右段", V: "过孔", S: "支线" };
  const name = {
    OK: "本题的铜图与完好版相同",
    L: "左段走线断开",
    M: "中段走线断开",
    R: "右段走线断开",
    V: "换层过孔已移除",
    S: "短支线断开",
  };
  const pair = (p) => p[0] + "–" + p[1];
  const words = (ks) => ks.map((k) => label[k]).join("、");
  const bit = (b) => (b ? "通" : "断");
  const cases = (g) =>
    g
      .filter((a) => a.length > 1)
      .map((a) => a.join(" / "))
      .join("，");
  const keyFor = (a, b) => [a, b].sort().join("");
  const publicURL = "https://qin-z-x.github.io/ProbeSplit/blind.html";
  function make(tag, text, attrs = {}) {
    const el = document.createElement(tag);
    if (text !== null) el.textContent = text;
    for (const [key, value] of Object.entries(attrs)) el.setAttribute(key, String(value));
    return el;
  }
  const action = (text, fn, attrs = {}) => {
    const b = make("button", text, { type: "button", ...attrs });
    b.addEventListener("click", fn);
    return b;
  };
  const jump = (el) => {
    el.scrollIntoView({ block: "start", behavior: "instant" });
  };
  function start(bench) {
    const data = bench.rows;
    let round,
      result,
      selected = "",
      guide,
      layout = "EFG",
      level = 1,
      flipped = "EG",
      stuck = false;
    const buttons = {},
      cards = {};
    function note(message) {
      put("notice", message);
    }
    function permitted() {
      return new Set(round.tests.flatMap((p) => Array.from(p)));
    }
    function refresh(next, why = "") {
      round = next;
      selected = "";
      result = false;
      $("proof").hidden = true;
      $("copyBox").hidden = true;
      $("sameBoard").hidden = true;
      $("mode").value = round.mode;
      guide = Solver.plan(round.table, round.left, round.tests);
      render();
      note(why);
    }
    function drawLog() {
      const { history, log } = round;
      const box = $("log");
      box.replaceChildren();
      for (const { pair: p, bit: b } of log) {
        box.append(make("span", pair(p) + " " + bit(b), { class: b ? "closed" : "open" }));
      }
      if (!history.length) box.textContent = "还没有读数。虚线圈标出建议的一对。";
      box.scrollTop = box.scrollHeight;
    }
    function pads() {
      const eligible = permitted();
      for (const [key, b] of Object.entries(buttons)) {
        b.hidden = !("ABCD" + round.truth.layout).includes(key);
        b.disabled = result || !eligible.has(key);
        b.classList.toggle("recommend", !result && !selected && !!guide.pair?.includes(key));
        b.setAttribute("aria-pressed", key === selected);
      }
    }
    function render() {
      const { truth, log, tests, history, left } = round;
      const hasG = truth.layout.includes("G");
      const initial = Lab.conditions(truth.layout);
      put("trialName", truth.layout ? "加点 " + truth.layout : "原版四点");
      $("spurTrace").toggleAttribute("hidden", !hasG);
      $("markS").toggleAttribute("hidden", !hasG);
      for (const k of ["L", "M", "R", "S", "V"]) {
        $("mark" + k).classList.toggle("indicated", result && k === truth.fault);
      }
      put("count", "已量 " + history.length + " 笔");
      const last = log.at(-1);
      const head = last ? pair(last.pair) + "　" + bit(last.bit) : "先量哪一对？";
      const more = guide.pair
        ? "下一笔 " +
          pair(guide.pair) +
          "　通剩 " +
          guide[1].left.length +
          " 种，断剩 " +
          guide[0].left.length +
          " 种。"
        : left.length === 1
          ? "只剩一种解释。选中它，再看制版图。"
          : "余下解释的可测读数完全相同。";
      const live = $("live");
      const msg = result ? "已揭晓 · " + label[truth.fault] : selected ? "已选 " + selected : head;
      const hint = result
        ? "可查看两版铜图，或换一块继续。"
        : selected
          ? "再选另一个点测通断。再点 " + selected + " 可取消。"
          : more;
      const color = last && !selected && !result ? (last.bit ? "closed" : "open") : "";
      live.replaceChildren(make("strong", msg, { class: color }), make("small", hint));
      put(
        "next",
        result
          ? "查看本题对照 ↓"
          : selected
            ? "取消选择 " + selected
            : guide.pair
              ? "照建议量 " + pair(guide.pair)
              : left.length === 1
                ? "核对判断 · " + label[left[0]]
                : "核对这组无法区分的情况",
      );
      $("next").classList.toggle("alt", Boolean(selected || result));
      const original = tests.filter((p) => /^[ABCD]{2}$/.test(p));
      const missing = original.filter((p) => !history.includes(p));
      $("old").disabled = !missing.length || result;
      put(
        "old",
        !missing.length
          ? "旧点已量完"
          : missing.length === 6
            ? "量旧点 6 对"
            : "补量旧点 " + missing.length + " 对",
      );
      $("undo").disabled = !log.length && !selected && !result;
      $("reset").disabled = !log.length && !selected && !result;
      $("give").hidden = result;
      $("mode").disabled = result;
      pads();
      drawLog();
      if (!guide.pair && !history.length) $("log").textContent = "可自行选点读数，或直接核对整组。";
      put("task", result ? "已揭晓" : left.length + " 种可能 · 点选判断");
      for (const [k, b] of Object.entries(cards)) {
        b.hidden = !initial.includes(k);
        const excluded = !left.includes(k);
        b.disabled = result || excluded;
        b.classList.toggle("excluded", excluded);
        b.classList.toggle("truth", result && truth.fault === k);
        b.setAttribute("aria-label", k + " " + label[k] + (excluded ? "，已排除" : ""));
      }
      $("unsure").hidden = result || left.length === 1;
      put(
        "method",
        "本题包含" +
          (hasG ? "完好、三段断线、过孔移除和断支线" : "完好、三段断线和过孔移除") +
          "。每次只改一处。读数取自制版图，未做实物电测。",
      );
    }
    function record(p) {
      if (round.history.includes(p)) {
        selected = "";
        render();
        note(pair(p) + " 量过了，换一对试试。");
        return;
      }
      const before = round.left.length;
      refresh(Lab.state(bench, round.truth.id, round.mode, [...round.history, p]));
      if (round.left.length === before) note("这笔读数没有排除新的可能。");
    }
    function pick(k) {
      if (result) return;
      if (!selected || k === selected) {
        selected = selected ? "" : k;
        render();
        note("");
        return;
      }
      const p = keyFor(k, selected);
      if (!round.tests.includes(p)) {
        note("这两个点分处两面。当前条件下，请选同一面的另一个点。");
        return;
      }
      record(p);
    }
    function guess(k) {
      if (guide.pair) {
        note(
          k
            ? "还不能只选" +
                label[k] +
                "。另有 " +
                (round.left.length - 1) +
                " 种情况也符合已有读数。"
            : "还能继续区分。试试 " + pair(guide.pair) + "。",
        );
        return;
      }
      if (k && round.left.length !== 1) {
        note(
          "证据只能支持一组解释。别忘了也可能是" + words(round.left.filter((x) => x !== k)) + "。",
        );
        return;
      }
      reveal(false);
    }
    function reviewLog() {
      const { truth, mode, history, log, table } = round;
      $("kept").hidden = !log.length;
      if (!log.length) return;
      const { evidence, left } = Solver.sufficient(table, Lab.conditions(truth.layout), log);
      const kept = evidence.map((x) => x.pair);
      const n = kept.length;
      put(
        "keptTitle",
        n
          ? history.length === n
            ? "这 " + n + " 笔，少一笔会怎样？"
            : "量过的 " + history.length + " 笔里，最少留 " + n + " 笔"
          : "这一轮没有排除任何一种可能",
      );
      put(
        "whatStayed",
        "仍然符合读数的有" +
          words(left) +
          "。" +
          (n ? "点一笔，试试从精简后的记录里删掉它。" : "即使不看这些读数，候选也完全相同。"),
      );
      const box = $("witnesses");
      box.replaceChildren();
      put("whatReturns", "");
      function show(row) {
        for (const btn of box.children)
          btn.setAttribute("aria-pressed", String(btn.dataset.test === row.pair));
        put(
          "whatReturns",
          "删去 " + pair(row.pair) + " 这笔，" + words(row.returns) + "也能解释剩下的读数。",
        );
      }
      for (const row of evidence) {
        const label = "第 " + (row.index + 1) + " 笔 · " + pair(row.pair) + " " + bit(row.bit);
        box.append(
          action(label, () => show(row), { "data-test": row.pair, "aria-label": "试删" + label }),
        );
      }
      if (n) show(evidence[0]);
      $("keepOnly").hidden = n === history.length;
      put("keepOnly", n ? "重放这 " + n + " 笔" : "回到空表");
      $("keepOnly").onclick = () => {
        refresh(Lab.state(bench, truth.id, mode, kept), "用同一份公开制版图重读。候选集合不变。");
        jump($("trial"));
      };
      $("challenge").href = publicURL + Lab.code(Lab.state(bench, truth.id, mode));
      const code = Lab.code(round);
      $("feedback").href =
        "https://github.com/Qin-z-x/ProbeSplit/issues/new?template=blind.md&title=" +
        encodeURIComponent("[盲测] " + code);
    }
    function reveal(early) {
      result = true;
      selected = "";
      render();
      note("");
      const { truth, table, history, left, tests } = round;
      const { id, fault, layout: rev } = truth;
      const baseline = table.OK;
      const zoom = BlindInspect.difference(baseline.board, truth.board);
      const point = zoom.xy.map((x) => x.toFixed(4)).join(", ");
      const status = early
        ? "主动揭晓"
        : left.length === 1
          ? "读数支持你的判断"
          : "整组保留，判断正确";
      put("reason", id + "　/　" + status);
      put("verdict", name[fault]);
      const limits =
        left.length === 1
          ? "这份清单里，读数只符合这一种情况。"
          : "已有读数仍符合" +
            words(left) +
            "，共 " +
            left.length +
            " 种。" +
            (guide.pair
              ? "还可以量 " + pair(guide.pair) + "。"
              : "在当前接触面下，量完其余各对也分不开。");
      put("explain", limits + " 揭晓的依据是这份样板的改动记录。");
      put("beforeName", "同布局完好版 · " + baseline.id);
      put("afterName", "本题 · " + id);
      BlindPlot.plot($("beforeImage"), baseline.board, zoom, "完好版局部铜图");
      BlindPlot.plot($("afterImage"), truth.board, zoom, "待查版局部铜图，" + name[fault]);
      const detail =
        zoom.kind === "gap"
          ? "顶层两段铜的净距 " + zoom.width.toFixed(3) + " mm，断口中心在 (" + point + ") mm。"
          : zoom.kind === "via"
            ? "原来在 (" +
              point +
              ") mm 的 " +
              zoom.width.toFixed(4) +
              " mm 钻孔与孔环已移除。顶、底两面虽然重叠，层间连接已消失。"
            : "两幅图都取过孔附近，当前板与完好版来自同一份导出。";
      put("difference", detail + " 金色是顶层，蓝色是底层。仅靠通断不能量出缺口尺寸。");
      let tree = Solver.plan(table, Lab.conditions(rev), tests);
      const route = [];
      while (tree.pair) {
        const p = tree.pair;
        route.push(p);
        tree = tree[truth.read[p]];
      }
      put(
        "replay",
        "你量了 " +
          history.length +
          " 笔。同一组条件下，按建议从头量" +
          (route.length
            ? " " + route.map(pair).join("、") + "，共 " + route.length + " 笔。"
            : "，没有能继续区分的焊盘对。"),
      );
      $("watch").hidden = !route.length;
      $("watch").onclick = () => {
        refresh(
          Lab.state(bench, id, round.mode, route),
          "已按建议从头重读 " + route.length + " 笔。",
        );
        jump($("trial"));
      };
      $("getFile").onclick = () => {
        const data = new Blob([Lab.bytes(truth.payload)], { type: "application/zip" });
        const url = URL.createObjectURL(data);
        const a = make("a", "", { href: url, download: "SplitLab-" + id + "-study-only.zip" });
        document.body.append(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      };
      reviewLog();
      $("proof").hidden = false;
      layout = rev;
      $("scope").value = round.mode;
      design();
      jump($("proof"));
      $("verdict").focus({ preventScroll: true });
    }
    function newPuzzle(rev, mode, scroll) {
      const pool = Object.values(data.get(rev)).filter((x) => x.id !== round.truth.id);
      refresh(Lab.state(bench, pool[Math.floor(Math.random() * pool.length)].id, mode));
      if (scroll) jump($("trial"));
    }
    function design() {
      const mode = $("scope").value;
      const host = $("compare");
      host.replaceChildren();
      let here;
      for (const rev of Lab.layouts) {
        const tab = data.get(rev),
          tests = Lab.available(rev, mode);
        const groups = Solver.groups(tab, Lab.common, tests);
        const first = Solver.plan(tab, Lab.common, tests);
        const sheet = Solver.fixed(tab, Lab.common, tests);
        const selected = rev === layout;
        if (selected) here = { tab, tests, groups, first, sheet };
        const row = make("tr", null, { class: selected ? "active" : "" });
        const th = make("th", null, { scope: "row" });
        const b = action(
          rev || "原版",
          () => {
            layout = rev;
            design();
            host.querySelector('[aria-pressed="true"]').focus({ preventScroll: true });
          },
          { "aria-pressed": selected, "aria-label": rev ? "查看 " + rev + " 布局" : "查看原版" },
        );
        th.append(b);
        row.append(
          th,
          make("td", groups.length + " / 5"),
          make("td", cases(groups) || "全可分"),
          make("td", sheet.length),
          make("td", first.worst),
        );
        host.append(row);
      }
      const { tab, tests, groups, first, sheet } = here;
      put("sheetTitle", (layout || "原版") + "　/　固定测量单");
      put("sheet", sheet.length ? sheet.map(pair).join("　") : "无法继续区分");
      const limitation =
        groups.length === 5
          ? "五种条件各有不同读数。"
          : "五种条件分成 " + groups.length + " 组。" + cases(groups) + " 组内的读数相同。";
      put(
        "why",
        limitation +
          (first.pair
            ? " 如果按上一笔结果选下一对，先量 " +
              pair(first.pair) +
              "，最坏 " +
              first.worst +
              " 笔。"
            : ""),
      );
      let extra = "";
      if (layout.includes("G")) {
        const six = Solver.groups(tab, Lab.conditions(layout), tests);
        const group = six.find((g) => g.includes("S"));
        extra =
          "多了一根短线，也多了一种故障。算上 S，六种条件分成 " +
          six.length +
          " 组。" +
          (group.length > 1
            ? "断支线与" + words(group.filter((k) => k !== "S")) + "仍分不开。"
            : "断支线能单独分出。");
      } else if (!layout) {
        extra =
          "A、B 在顶面，C、D 在底面。没有主干上的中间点，三个断口与失去过孔的端点读数完全相同。";
      } else {
        extra =
          "F 在中、右两个断口之间。E 离左段更近。没有 G 时，右段断线和移除过孔会留下相同的读数。";
      }
      put("sixth", extra);
      put("tryLayout", "用" + (layout ? " " + layout + " " : "原版") + "出一题 ↑");
      $("sameBoard").hidden = !result;
      $("sameBoard").disabled = !tab[round.truth.fault];
      put("sameBoard", tab[round.truth.fault] ? "换这版重读同一题" : "本布局没有支线，无法重放 S");
    }

    const full = data.get("EFG"),
      allKeys = Lab.conditions("EFG"),
      allPairs = Lab.available("EFG", "both");
    const forms = [1, 2, 3].map((n) => Solver.fixed(full, allKeys, allPairs, n));
    function mistakes(refocus = "") {
      const sheet = forms[level - 1];
      const trueBits = full.OK.read;
      const seen = sheet.map((p) =>
        stuck ? Number(!p.includes("G")) : trueBits[p] ^ Number(p === flipped),
      );
      const remaining = Solver.interpret(full, allKeys, sheet, seen, level === 3 ? 1 : 0);
      const targets = $("bits");
      targets.replaceChildren();
      for (const b of document.querySelectorAll("[data-level]")) {
        const tier = Number(b.dataset.level);
        b.setAttribute("aria-pressed", level === tier);
        b.textContent = forms[tier - 1].length + " 笔 · " + ["只分组", "检出", "纠正"][tier - 1];
      }
      sheet.forEach((p, i) => {
        const b = action(
          pair(p),
          () => {
            flipped = flipped === p ? "" : p;
            mistakes(p);
          },
          {
            class: seen[i] ? "closed" : "open",
            "aria-label": pair(p) + " 记为" + bit(seen[i]),
            "aria-pressed": !seen[i],
          },
        );
        b.append(make("span", bit(seen[i])));
        b.disabled = stuck;
        targets.append(b);
        if (refocus === p) b.focus({ preventScroll: true });
      });
      const verdict = remaining.length
        ? "结果符合" + words(remaining) + "。"
        : "没有一种符合，记录里有矛盾。";
      const note = stuck
        ? "持续接触失效，超出一笔记反的假设。"
        : flipped
          ? "把 " + pair(flipped) + " 一笔记反了。"
          : "当前没有记错。";
      const effect = stuck
        ? "别据此把支线判坏。"
        : !flipped
          ? "点一格模拟一次误记。"
          : level === 1
            ? remaining.length
              ? "记录看起来合理，却把好板认错了。"
              : "这一次能看出异常，换个位置未必。"
            : level === 2
              ? "能检出一次误记，仍需复测。"
              : "按整轮至多一处记错复核，能恢复原来的组。";
      put("error", note + verdict + effect);
      const matches = allPairs.filter((p) => Number(!p.includes("G")) === full.S.read[p]).length;
      put(
        "stuckText",
        stuck
          ? "假设 G 每次都接触不上。全部 " +
              allPairs.length +
              " 对里，有 " +
              matches +
              " 对与真实的断支线制版图一致。这组读数无法区分断线和接触问题。"
          : "这一项只改完好版的模拟读数。如果 G 一直没接触好，多量几笔能认出来吗？",
      );
      put("stuck", stuck ? "恢复单笔演练" : "让涉及 G 的读数都变成断");
      $("stuck").setAttribute("aria-pressed", stuck);
    }
    for (const key of Object.keys(Lab.pads)) {
      const b = action(key, () => pick(key), {
        "data-key": key,
        class: "pad",
        "aria-label": key + " " + (Lab.bottom(key) ? "底面" : "顶面") + " " + Lab.pads[key],
      });
      $("pads").append(b);
      buttons[key] = b;
    }
    for (const [k, text] of Object.entries(label)) {
      const b = action(null, () => guess(k));
      b.append(make("b", k), make("span", text));
      $("choices").append(b);
      cards[k] = b;
    }
    $("mode").onchange = () => {
      const next = Lab.variant(bench, round, round.truth.layout, $("mode").value);
      const count = round.log.length - next.log.length;
      refresh(
        next,
        count
          ? "移除 " + count + " 笔当前不能测的记录，按新条件重新推断。"
          : "已按新的接触面复算。",
      );
    };
    $("next").onclick = () => {
      if (result) {
        jump($("proof"));
        return;
      }
      if (selected) {
        selected = "";
        render();
        note("");
        return;
      }
      if (guide.pair) record(guide.pair);
      else guess(round.left.length === 1 ? round.left[0] : "");
    };
    $("old").onclick = () => {
      const add = round.tests.filter((p) => /^[ABCD]{2}$/.test(p) && !round.history.includes(p));
      refresh(Lab.state(bench, round.truth.id, round.mode, [...round.history, ...add]));
      note("原端点在当前条件下已经量完，还剩 " + round.left.length + " 种可能。");
    };
    $("share").onclick = async () => {
      const url = publicURL + Lab.code(round);
      try {
        await navigator.clipboard.writeText(url);
        if (url === publicURL + Lab.code(round))
          note("链接已复制。只含公开题号、接触面和测量顺序。");
      } catch {
        if (url !== publicURL + Lab.code(round)) return;
        $("copyText").value = url;
        $("copyBox").hidden = false;
        $("copyText").focus();
        $("copyText").select();
      }
    };
    $("undo").onclick = () => {
      if (selected || result) {
        refresh(round);
        return;
      }
      refresh(Lab.state(bench, round.truth.id, round.mode, round.history.slice(0, -1)));
    };
    $("reset").onclick = () => refresh(Lab.state(bench, round.truth.id, round.mode));
    $("give").onclick = () => reveal(true);
    $("unsure").onclick = () => guess("");
    $("another").onclick = () => newPuzzle(round.truth.layout, round.mode, false);
    $("again").onclick = () => newPuzzle(round.truth.layout, round.mode, true);
    $("tryLayout").onclick = () => newPuzzle(layout, $("scope").value, true);
    $("sameBoard").onclick = () => {
      const old = round.truth.id;
      const changed = Lab.variant(bench, round, layout, $("scope").value);
      refresh(
        changed,
        old +
          " → " +
          changed.truth.id +
          "。在新图上重读仍能量的 " +
          changed.history.length +
          " 对。",
      );
      jump($("trial"));
    };
    $("scope").onchange = design;
    for (const b of document.querySelectorAll("[data-level]"))
      b.onclick = () => {
        level = Number(b.dataset.level);
        if (flipped && !forms[level - 1].includes(flipped)) flipped = "";
        mistakes();
      };
    $("stuck").onclick = () => {
      stuck = !stuck;
      mistakes();
    };
    const restore = () => {
      const hash = location.hash;
      if (/^#B/.test(hash)) {
        try {
          refresh(Lab.decode(bench, hash), "已用本机制版数据重读链接里的焊盘对。");
        } catch {
          refresh(Lab.state(bench, "B39", "both"), "链接中的步骤无效，已回到初始题。");
        }
        return;
      }
      if (!round) refresh(Lab.state(bench, "B39", "both"));
    };
    restore();
    design();
    mistakes();
    window.addEventListener("hashchange", restore);
    put(
      "audit",
      "内置 " +
        bench.byId.size +
        " 份嘉立创 EDA 专业版 4.1.148 制版图子集。浏览器逐份校验摘要，按铜层形状和金属化孔复算 " +
        bench.pairCount.toLocaleString("zh-CN") +
        " 对端点。飞针表只用于配准，不用网名推断导通。页面不上传文件或读数。复制链接只包含公开样板编号、接触面和选点顺序。",
    );
    $("loading").hidden = true;
    $("lab").hidden = false;
    $("another").disabled = false;
    if (["#design", "#repeat", "#source"].includes(location.hash)) jump($(location.hash.slice(1)));
  }
  Lab.load(BlindSamples)
    .then(start)
    .catch((e) => {
      put("loading", "没有开始测量。" + e.message);
      $("lab").hidden = true;
      $("loading").hidden = false;
    });
})();
