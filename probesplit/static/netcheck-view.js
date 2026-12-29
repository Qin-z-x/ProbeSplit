/* All labels are plain text. No plan, click, board or reading leaves this file. */
(() => {
  "use strict";
  const id = (key) => document.getElementById(key);
  const text = (key, value) => {
    id(key).textContent = value;
  };
  const show = (key, visible) => {
    id(key).hidden = !visible;
  };
  function element(type, value, style) {
    const node = document.createElement(type);
    if (value !== undefined) node.textContent = value;
    if (style) node.className = style;
    return node;
  }
  const word = (val) => (val === "closed" ? "通" : val === "open" ? "断" : "—");
  const state = (val) => (val ? "通" : "断");
  const sheet = JSON.parse(id("nettable").textContent);
  const demo = sheet.public;
  const entries = sheet.entries;
  const PER_PAGE = 18;
  let entry, table, drawing, sample, file, answers, changed, selected, page, removed, dropping;
  const shorten = (name) => (demo ? name.replace(/\.1$/, "") : name);
  const point = (i) => shorten(table.points[i].label);
  const face = (p) => (p.face === 1 ? "顶" : p.face === 2 ? "底" : "不可测");
  const coord = (p) => (p.xy ? p.xy.map((a) => a.toFixed(3)).join(", ") : "无可用坐标");
  const rowName = (row) => table.tests[row - 1].map(point).join("  ·  ");
  const current = () => Math.min(table.tests.length, answers.length + 1);
  const desired = () => (dropping ? removed : selected || current());
  const total = () => table.tests.length;
  function focusReview() {
    selected = null;
    if (!dropping && total() && answers.length === total()) {
      const row = answers.findIndex((v, i) => v !== NetTable.word(table.expected[i]));
      selected = changed[0] || (row >= 0 ? row + 1 : null);
    }
    page = Math.max(0, Math.floor((desired() - 1) / PER_PAGE));
  }
  function info(key, msg, kind = "partial") {
    id("result").dataset.kind = kind;
    text("finding", key);
    text("explain", msg);
  }
  function labelChange(change) {
    if (change.kind === "merge")
      return "让 " + change.nets.map((g) => table.names[g]).join(" 与 ") + " 整组合并";
    return (
      "让 " +
      change.members.map(point).join("、") +
      " 从 " +
      table.names[table.points[change.members[0]].group] +
      " 单独分开"
    );
  }
  function message(msg = "") {
    text("notice", msg);
    if (demo) {
      show("copied", false);
      text("copyState", "");
    }
  }
  function protectedReset() {
    return (
      file ||
      !answers.length ||
      window.confirm("这会清除当前手动记录。需要保留时请先取消，再选择“导出记录”。是否继续？")
    );
  }
  function initBoard() {
    drawing = AuditDrawing.create(id("pcb"), sheet, (name) => {
      const i = table.points.findIndex((p) => p.label === name);
      const hits = [];
      table.tests.forEach(([a, b], num) => {
        if (a === i || b === i) hits.push(num + 1);
      });
      if (hits.length) {
        const next = hits.find((j) => j > desired()) || hits[0];
        visit(next, false);
        message(
          shorten(name) + " 涉及 " + hits.length + " 笔，当前是第 " + next + " 笔。再点可切换。",
        );
      } else message(shorten(name) + " 所在的整表无法覆盖。");
    });
    text("dimensions", drawing.scale);
  }
  function reset() {
    answers = [];
    changed = [];
    selected = null;
    page = 0;
    removed = Math.min(3, total());
    dropping = false;
    message();
  }
  function populate(index, wanted) {
    entry = entries[index];
    table = entry.table;
    id("policy").value = String(index);
    const files = Object.keys(entry.files);
    sample = files.includes(wanted) ? wanted : files.includes("K04") ? "K04" : files[0];
    file = sample ? entry.files[sample] : null;
    id("sample").replaceChildren();
    for (const code of files) id("sample").add(new Option(code, code));
    if (sample) id("sample").value = sample;
    show("sheetOption", entries.length > 1);
    show("fileOption", files.length > 1);
    if (!drawing) initBoard();
    reset();
    const n = table.points.length,
      g = table.sets.length;
    const bound = table.bound;
    text(
      "summary",
      bound
        ? g +
            " 组 · " +
            table.all_pairs +
            " 对。网内 " +
            bound.within +
            " 笔，网间 " +
            bound.between +
            " 笔，共 " +
            bound.total +
            " 笔。"
        : n + " 个点 · " + g + " 组。可测的组合不足以验证全部端点。",
    );
    text(
      "stamp",
      demo ? table.name + "  /  制版文件复算" : table.name + "  /  本地报告 · 请勿公开",
    );
    text("version", "ProbeSplit v" + sheet.version + "　/　端点分组");
    const a = table.access;
    const conditions = [
      ["允许跨面", "每笔同面", "仅顶面", "仅底面"][
        ["both", "same", "top", "bottom"].indexOf(a.mode)
      ],
      "整表最多 " + table.errors + " 笔读反",
    ];
    if (a.hold) conditions.push("固定 " + a.hold[0] + " " + (a.hold[1] === 1 ? "顶面" : "底面"));
    if (a.blocked.length) conditions.push("禁测 " + a.blocked.join("、"));
    if (a.min_diameter) conditions.push("接触直径至少 " + a.min_diameter + " mm");
    if (table.isolated.length) conditions.push("按使用者声明各自隔离 " + table.isolated.join("、"));
    text("specific", conditions.join(" · ") + "。");
    id("omit").max = String(total());
  }
  function visit(row, scroll) {
    if (!Number.isInteger(row) || row < 1 || row > total()) return;
    if (dropping) removed = row;
    else selected = row;
    page = Math.floor((row - 1) / PER_PAGE);
    message();
    render();
    if (scroll) id("work").scrollIntoView({ block: "start" });
  }
  function updatePair(row) {
    const pair = table.tests[row - 1];
    const [a, b] = pair;
    const toggle = table.expected[row - 1];
    id("pair").replaceChildren(
      element("b", point(a)),
      element("span", "↔"),
      element("b", point(b)),
    );
    const seen = row <= answers.length;
    const role = dropping || file || seen ? (toggle ? "网内 · 应通" : "网间 · 应断") : "待录入";
    const answer = seen && !dropping ? answers[row - 1] : null;
    const differs = answer && answer !== NetTable.word(toggle);
    id("pair").append(
      element("small", role + (answer ? " · 记录为" + word(answer) : ""), differs ? "flag" : ""),
    );
    const caption = pair.map((i) => {
      const p = table.points[i];
      return point(i) + " " + face(p) + "面" + (!demo ? " (" + coord(p) + ") mm" : "");
    });
    const contacts = id("contacts");
    if (demo) contacts.textContent = caption.join("　/　");
    else contacts.replaceChildren(...caption.map((note) => element("span", note)));
    const chosen = pair.map((i) => table.points[i].label);
    drawing.show({}, "design", chosen);
  }
  function showWitnesses(result) {
    // Keep file values, simulated reversals and operator entries distinguishable.
    if (changed.length) {
      const row = changed[0];
      id("witnesses").append(
        element(
          "span",
          "第 " +
            row +
            " 笔　" +
            rowName(row) +
            "　文件为" +
            word(file.values[row - 1]) +
            "，记成" +
            word(answers[row - 1]),
        ),
      );
    }
    const rows = result.status === "inconsistent" ? result.cycle : result.disagreements;
    for (const row of rows.slice(0, 3)) {
      const actual = word(answers[row - 1]);
      const expected = state(table.expected[row - 1]);
      const note = changed.includes(row) ? "模拟" : file ? "复算" : "手录";
      const label =
        "第 " + row + " 笔　" + rowName(row) + "　应" + expected + "，" + note + "为" + actual;
      const button = element("button", label);
      if (row === desired()) button.setAttribute("aria-current", "true");
      button.addEventListener("click", () => visit(row, true));
      id("witnesses").append(button);
    }
    if (
      demo &&
      sample === "K02" &&
      result.complete &&
      changed.length === 1 &&
      changed[0] === (table.errors ? 4 : 3)
    ) {
      const retry = element(
        "a",
        table.errors ? "回看同一处开路怎样躲过九笔表" : "仍把 A2 与 B2 记反，改用 23 笔表",
      );
      retry.href = table.errors ? "#K02-9-9-r3" : "#K02-23-23-r4";
      id("witnesses").append(retry);
    }
  }
  function describeReview(result) {
    const d = result.disagreements;
    const extra = table.errors ? "已按整表最多一笔记反计算。" : "本表要求每笔都准确。";
    const full = result.complete;
    if (selected && selected !== current() && !full) {
      const rowValue = answers[selected - 1];
      return info(
        "正在查看第 " + selected + " 笔",
        rowValue
          ? "已录入" + word(rowValue) + "，原始记录保持不变。"
          : "还没读到这一行。继续时会回到第 " + current() + " 笔。",
      );
    }
    if (!answers.length) {
      return info(
        file ? "先读一笔，再和设计对照" : "先记通断，再看设计",
        file
          ? demo
            ? "读数来自 " + sample + " 的铜层和钻孔文件。板图始终显示原设计。"
            : "读数来自你选择的制造包。板图始终显示原设计。"
          : "按表顺序输入，未测行的预期值暂时隐藏。手动录入不代表已核验实物。",
      );
    }
    const lastRow = answers.length;
    const recent = rowName(lastRow) + " 读到" + word(answers[lastRow - 1]) + "。";
    const numbers = d.slice(0, 6).join("、") + (d.length > 6 ? " 等" : "");
    if (result.status === "inconsistent") {
      return info(
        "读数有冲突，请复测",
        "第 " +
          result.cycle.join("、") +
          " 笔构成冲突环。" +
          extra +
          "找不到符合条件的分组，不能靠自动改值继续判定。",
        "inconsistent",
      );
    }
    if (result.status === "different") {
      const flip = result.flip
        ? " 若把第 " + result.flip + " 笔反过来，能找到一种解释。原记录未改。"
        : "";
      return info(
        (full ? "" : "目前") + "与设计分组不同",
        "第 " +
          numbers +
          " 笔和设计不符。" +
          extra +
          flip +
          (full ? "差异行数不能当作故障数。" : "仍可继续读完。"),
        "different",
      );
    }
    if (full) {
      return info(
        "在本表假设下，分组相同",
        (d.length
          ? "第 " + numbers + " 笔与设计不符，须按一笔误读假设理解。请复测原行。"
          : "这 " + total() + " 笔都符合设计。") + "不能排除冗余支路缺铜。",
        "match",
      );
    }
    const todo = total() - lastRow;
    return info(
      recent + "还剩 " + todo + " 笔",
      d.length
        ? "第 " + numbers + " 笔和设计不同。" + extra + "须完成全表才能判为相同。"
        : "前 " + lastRow + " 笔符合设计，尚不能判为相同。",
    );
  }
  function explainDrop(proof) {
    const action = labelChange(proof.change) + "。";
    const rest = table.errors
      ? "原设计把第 " +
        proof.flip_design[0] +
        " 笔记反，另一种接法把第 " +
        proof.flip_other[0] +
        " 笔记反。余下 " +
        (total() - 1) +
        " 行会完全相同。"
      : "这样接，余下 " + (total() - 1) + " 笔和设计完全一样。";
    info("少这一笔，就分不清了", action + rest + "下表可以逐行对照。", "different");
  }

  function rows(proof = null, printing = false) {
    const n = total();
    const limit = Math.ceil(n / PER_PAGE);
    page = Math.max(0, Math.min(limit - 1, page));
    const from = printing ? 1 : page * PER_PAGE + 1,
      to = printing ? n : Math.min(n, from + PER_PAGE - 1);
    show("paging", limit > 1);
    id("prevPage").disabled = !page;
    id("nextPage").disabled = page >= limit - 1;
    text("range", from + "–" + to + " / " + n);
    const rowHeaders = dropping
      ? ["行", "端点", "设计", "另接", "观察"]
      : ["行", "端点", "设计", file ? "复算" : "手录", "检查"];
    const heading = element("tr");
    rowHeaders.forEach((name) => {
      const th = element("th", name);
      th.scope = "col";
      heading.append(th);
    });
    id("thead").replaceChildren(heading);
    const control = element("th", printing ? "备注" : "定位");
    control.scope = "col";
    heading.append(control);
    const frag = document.createDocumentFragment();
    const active = desired();
    const count = new Map();
    for (let row = 1; row <= to; row++) {
      const ix = row - 1;
      const [a, b] = table.tests[ix];
      const name = a + "-" + b;
      const run = (count.get(name) || 0) + 1;
      count.set(name, run);
      if (row < from) continue;
      const tr = element("tr");
      const head = element("th", String(row).padStart(2, "0"));
      head.scope = "row";
      const cell = element("td", rowName(row));
      const sides = table.tests[ix].map((k) => face(table.points[k])).join(" / ");
      cell.append(element("small", sides + (run > 1 ? " · 复测 " + (run - 1) : "")));
      if (printing && !demo)
        for (const k of [a, b]) cell.append(element("small", coord(table.points[k])));
      const expected = table.expected[ix];
      const ready = ix < answers.length;
      tr.append(head, cell, element("td", dropping || file || ready ? state(expected) : "·"));
      if (dropping) {
        const changed = proof.other[a] === proof.other[b];
        const missing = row === removed;
        const x = proof.flip_design.includes(row);
        const y = proof.flip_other.includes(row);
        const v = element("td", state(changed), expected !== changed ? "flag" : "");
        const observed = element("td", missing ? "删去" : state(expected !== x));
        if (x || y) observed.append(element("small", x ? "设计反读" : "另接反读"));
        if (missing) tr.className = "removed";
        tr.append(v, observed);
      } else {
        const mismatch = ready && answers[ix] !== NetTable.word(expected);
        const v = element("td", ready ? word(answers[ix]) : "—");
        if (changed.includes(row)) v.append(element("small", "模拟反读"));
        tr.append(
          v,
          element("td", ready ? (mismatch ? "不符" : "一致") : "", mismatch ? "flag" : ""),
        );
        if (mismatch) tr.classList.add("fail");
        if (row === active) tr.classList.add("active");
      }
      const last = element("td");
      if (!printing) {
        const button = element("button", dropping ? (removed === row ? "已删" : "试删") : "查看");
        button.setAttribute(
          "aria-label",
          (dropping ? "试删第 " : "查看第 ") + row + " 笔 " + rowName(row),
        );
        if (row === active) button.setAttribute("aria-current", "step");
        button.addEventListener("click", () => visit(row, true));
        last.append(button);
      }
      tr.append(last);
      frag.append(tr);
    }
    id("rows").replaceChildren(frag);
    text(
      "rowNote",
      dropping
        ? "“观察”是两种接法在删去该行后都可能提交的同一份记录。行号保持不变。"
        : "测点按顶视图定位。复测时先抬起再重新接触。" + (!file ? "未读行不预填通断。" : ""),
    );
  }
  function render() {
    const row = desired();
    const limited = !!table.blocked;
    show("mode", !limited);
    show("gauge", !limited && !dropping);
    show("ledger", !limited);
    show("focus", !limited);
    show("trial", !limited && dropping);
    show("regular", !limited && !dropping);
    show("geo", false);
    id("witnesses").replaceChildren();
    show("fileOption", !dropping && Object.keys(entry.files).length > 1);
    id("wrong").checked = false;
    if (limited) {
      text("count", "条件受限");
      text("source", "保留全部端点");
      drawing.show({}, "design", []);
      info(
        "无法核对全部端点",
        labelChange(table.blocked) +
          "。在允许测量的每一对上，都能得到和设计相同的通断。" +
          (demo
            ? "切回允许跨面，才能补上 LINK 的两面之间那一笔。"
            : "检查不可用的面、探头、禁测或固定条件。"),
        "blocked",
      );
      return;
    }
    id("record").setAttribute("aria-pressed", String(!dropping));
    id("drop").setAttribute("aria-pressed", String(dropping));
    id("progress").style.width = (100 * answers.length) / total() + "%";
    const full = answers.length === total();
    const viewing = !!selected && selected !== current();
    updatePair(row);
    text(
      "source",
      dropping
        ? "数学反例"
        : file
          ? (demo ? sample + " · 文件复算" : "制版文件复算") + (changed.length ? " + 模拟反读" : "")
          : "手动录入",
    );
    const counter = NetTable.assess(table, answers);
    const proof = dropping ? NetTable.omission(table, removed) : null;
    if (dropping) {
      id("omit").value = removed;
      id("back").disabled = removed <= 1;
      id("next").disabled = removed >= total();
      text("count", "暂时删去第 " + removed + " 笔");
      text("hint", "仅比较两种接法，保留原记录");
      explainDrop(proof);
    } else {
      text(
        "count",
        full
          ? total() + " 笔已读完 · 查看第 " + row + " 笔"
          : viewing
            ? "查看第 " + row + " 笔"
            : "第 " + row + " / " + total() + " 笔",
      );
      text("hint", table.errors ? "整张表最多一笔记反" : "此表要求每一笔准确");
      show("fileActions", !!file && !full && !viewing);
      show("invert", demo);
      show("manualActions", !file && !full && !viewing);
      show("resume", viewing && !full);
      show("download", !file);
      show("load", !file);
      for (const key of ["reset", "undo", "download"]) id(key).disabled = !answers.length;
      id("wrong").disabled = changed.length >= 1;
      text("finish", answers.length ? "读完余下" : "读完整表");
      describeReview(counter);
      if (changed.length > table.errors) {
        const hint =
          "模拟记录把第 " +
          changed.join("、") +
          " 笔记反，已超过本表允许的 " +
          table.errors +
          " 笔。";
        if (full && counter.status === "match" && file.verdict === "changed_connections")
          info(
            "这一笔把接错的板藏住了",
            hint + "记录表面符合设计，完整文件却显示分组不同。请换允许一笔记反的表再试。",
            "different",
          );
        else
          info(
            "模拟反读已超出保证范围",
            hint + "保留记录供比较，不能据此确认真实接法。",
            "different",
          );
      }
      showWitnesses(counter);
      if (file && full) {
        const verdict = {
          no_difference_found: "端点和铜图均未发现差异",
          changed_connections: "端点分组有变化",
          changed_copper: "端点分组相同，但铜图有变化",
        }[file.verdict];
        show("geo", true);
        id("geo").dataset.kind = file.verdict === "no_difference_found" ? "match" : "different";
        text(
          "geo",
          "独立全图检查 · " +
            verdict +
            "。" +
            (changed.length ? "这项检查使用原文件，未加入模拟反读。" : ""),
        );
      }
    }
    text("titleRows", dropping ? "让两份记录重合" : "测量表");
    text(
      "detail",
      dropping
        ? "“设计”和“另接”显示未记反的通断。对照删行后仍能看到的记录。"
        : "点行末查看落点。点板图里的焊盘也能找到相关行。",
    );
    text("key", dropping ? "反例 · " + labelChange(proof.change) : "");
    id("groups").replaceChildren();
    if (table.sets.length <= 5 && table.points.length <= 16) {
      for (const [i, net] of table.sets.entries()) {
        id("groups").append(element("span", table.names[i] + "　" + net.map(point).join(" · ")));
      }
    }
    rows(proof);
  }
  function act(input) {
    if (dropping || table.blocked || answers.length === total()) return;
    if (file) {
      const on = answers.length;
      if (demo && id("wrong").checked && !id("wrong").disabled) changed.push(on + 1);
      const observed = NetTable.fileValues(table, file, changed);
      answers = observed.slice(0, input === "all" ? observed.length : on + 1);
    } else {
      if (input !== "open" && input !== "closed") return;
      answers.push(input);
    }
    focusReview();
    message();
    render();
  }
  function printRows(on) {
    if (on && total() > 2500) {
      text("rowNote", "此表超过 2,500 行，仅打印当前页。完整清单请查看 JSON 报告。");
      return;
    }
    if (total()) rows(dropping ? NetTable.omission(table, removed) : null, on);
  }
  function toggle(mode) {
    if (!total()) return;
    dropping = mode;
    selected = null;
    if (dropping) visit(removed, false);
    else visit(current(), false);
  }

  function download() {
    if (file || dropping || !answers.length) return;
    const record = NetTable.encode(table, answers);
    const link = element("a");
    const blob = new Blob([JSON.stringify(record, null, 2) + "\n"], { type: "application/json" });
    link.href = URL.createObjectURL(blob);
    link.download = "ProbeSplit-netcheck-" + table.id.slice(0, 10) + ".json";
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(link.href), 60000);
    message("已请求保存手动记录。文件包含表的标识和读数，请按权限保管。");
  }
  async function load() {
    const pick = id("input").files[0];
    id("input").value = "";
    if (!pick || file || dropping) return;
    try {
      if (pick.size > 1048576) throw Error("读数文件请控制在 1 MiB 内。");
      const decoded = new TextDecoder("utf-8", { fatal: true }).decode(await pick.arrayBuffer());
      const record = ProbeEngine.decodeLog(decoded);
      const values = NetTable.decode(table, record);
      if (!protectedReset()) return;
      reset();
      answers = values;
      focusReview();
      render();
      message("已读入 " + answers.length + " 笔手动记录，未核验实物来源。");
    } catch (err) {
      message("导入失败。请使用与当前表相同的手动记录 JSON，原记录仍在。");
    }
  }
  async function share() {
    if (!demo) return;
    const info = ["断点罗盘 / " + table.name + " / 制版文件与数学演示"];
    let fragment = "";
    if (table.blocked) {
      info.push("同面限制。" + labelChange(table.blocked) + "后，允许的读数仍然一样。");
      fragment = "same";
    } else if (dropping) {
      const demo = NetTable.omission(table, removed);
      info.push(
        total() +
          " 笔表，删第 " +
          removed +
          " 笔。" +
          labelChange(demo.change) +
          "，可以得到相同的剩余记录。",
      );
      fragment = "drop-" + total() + "-" + removed;
    } else {
      info.push(sample + " / " + total() + " 笔表，已读取 " + answers.length + " 笔。");
      info.push(changed.length ? "故意记反第 " + changed.join("、") + " 笔。" : "未设置反读。");
      info.push("记录　" + answers.map(word).join(" ") + "。");
      fragment =
        sample +
        "-" +
        total() +
        "-" +
        answers.length +
        (changed.length ? "-r" + changed.join(".") : "");
    }
    info.push(sheet.share + "#" + fragment);
    const note = info.join("\n");
    id("copied").value = note;
    show("copied", true);
    try {
      await navigator.clipboard.writeText(note);
      text("copyState", "已复制。是否分享由你决定。");
    } catch {
      id("copied").focus();
      id("copied").select();
      text("copyState", "请自行复制文本。");
    }
  }
  function first() {
    // The only public link data accepted are indices of these fixed fixtures.
    const hash = demo ? location.hash.slice(1) : "";
    const seek = /^(K0[1-8])(?:-(9|23)(?:-([0-9]{1,2})(?:-r([0-9.]{1,60}))?)?)?$/.exec(hash);
    const drop = /^drop-(9|23)-([0-9]{1,2})$/.exec(hash);
    const index = hash === "same" ? 2 : (drop?.[1] || seek?.[2]) === "23" ? 1 : 0;
    populate(index, seek?.[1]);
    if (sheet.initial.filled && file) answers = file.values.slice();
    if (sheet.initial.manual) {
      NetTable.encode(table, sheet.initial.manual);
      answers = sheet.initial.manual.slice();
    }
    const omit = drop ? Number(drop[2]) : sheet.initial.omit;
    if (omit >= 1 && omit <= total()) {
      dropping = true;
      removed = omit;
    }
    if (seek && seek[3] && file) {
      const size = Number(seek[3]);
      const flips = seek[4] ? seek[4].split(".").map(Number) : [];
      if (
        size <= total() &&
        flips.every((n, i) => n > 0 && n <= size && (!i || flips[i - 1] < n)) &&
        flips.length <= 1
      ) {
        changed = flips;
        answers = NetTable.fileValues(table, file, changed).slice(0, size);
      }
    }
    focusReview();
    render();
  }
  function start() {
    entries.forEach(({ table: t }, index) => {
      const title = t.blocked
        ? "限制同面"
        : t.tests.length + " 笔 · " + (t.errors ? "容错一次" : "准确读数");
      id("policy").add(new Option(title, String(index)));
    });
    first();
    if (demo) {
      window.addEventListener("hashchange", () => {
        first();
        id("work").scrollIntoView({ block: "start" });
      });
      id("share").onclick = share;
    }
    id("policy").onchange = () => {
      if (!protectedReset()) {
        id("policy").value = String(entries.indexOf(entry));
        return;
      }
      populate(Number(id("policy").value), sample);
      render();
    };
    id("sample").onchange = () => {
      populate(entries.indexOf(entry), id("sample").value);
      render();
    };
    id("larger").onclick = () => drawing.adjust(1.55);
    id("smaller").onclick = () => drawing.adjust(1 / 1.55);
    id("home").onclick = () => drawing.adjust(0);
    id("read").onclick = () => act("one");
    id("finish").onclick = () => act("all");
    id("open").onclick = () => act("open");
    id("closed").onclick = () => act("closed");
    id("undo").onclick = () => {
      answers.pop();
      changed = changed.filter((n) => n <= answers.length);
      selected = null;
      page = Math.floor((current() - 1) / PER_PAGE);
      message();
      render();
    };
    id("reset").onclick = () => {
      if (protectedReset()) {
        reset();
        render();
      }
    };
    id("continue").onclick = () => visit(current(), false);
    id("record").onclick = () => toggle(false);
    id("drop").onclick = () => toggle(true);
    id("next").onclick = () => visit(removed + 1, false);
    id("back").onclick = () => visit(removed - 1, false);
    id("omit").onchange = () => {
      const num = id("omit").valueAsNumber;
      if (Number.isInteger(num) && num >= 1 && num <= total()) visit(num, false);
      else id("omit").value = removed;
    };
    id("current").onclick = () => {
      page = Math.floor((desired() - 1) / PER_PAGE);
      render();
      id("rows").querySelector("button[aria-current]")?.scrollIntoView({ block: "center" });
    };
    id("prevPage").onclick = () => {
      page--;
      render();
    };
    id("nextPage").onclick = () => {
      page++;
      render();
    };
    id("print").onclick = () => window.print();
    window.addEventListener("beforeprint", () => printRows(true));
    window.addEventListener("afterprint", () => printRows(false));
    id("load").onclick = () => id("input").click();
    id("input").onchange = load;
    id("download").onclick = download;
  }
  try {
    start();
  } catch {
    show("failed", true);
    text("failed", "页面没有完整载入，不能判定。请用完整的离线文件或命令行重新核对。");
    for (const button of document.querySelectorAll("button,input,select")) button.disabled = true;
  }
})();
