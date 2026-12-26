/* Evidence views are built from the same bundle as the interactive policy. */
const ProbeInsights = (() => {
  "use strict";
  const esc = BoardView.escape;
  const pair = (name) => name.join(" ↔ ");
  const mm = (pt) => pt.map((n) => n.toFixed(4)).join(", ") + " mm";
  const fmt = (stats) => stats.distinguished + " / " + stats.pairs;
  const tag = (k) => "<code>" + esc(k) + "</code>";
  function label(model, key) {
    if (key === "OK") return "无故障";
    if (Object.hasOwn(model.aliases, key)) return model.aliases[key];
    const site = model.sites.find((q) => q.key === key);
    return !site ? "" : site.kind === "via" ? "过孔失联" : "L" + site.layer + " 走线";
  }
  function lines(fields) {
    return (
      '<div class="details-list">' +
      fields.map(([k, v]) => "<div><span>" + esc(k) + "</span><b>" + esc(v) + "</b></div>").join("") +
      "</div>"
    );
  }
  function table(titles, rows, highlight = -1) {
    return (
      '<div class="scrollbox"><table><thead><tr>' +
      titles.map((x) => "<th>" + esc(x) + "</th>").join("") +
      "</tr></thead><tbody>" +
      rows
        .map(
          (row) =>
            "<tr>" +
            row
              .map((x, i) => "<td" + (i === highlight ? ' class="emph"' : "") + ">" + x + "</td>")
              .join("") +
            "</tr>",
        )
        .join("") +
      "</tbody></table></div>"
    );
  }
  function designProof(data, c) {
    const revised = data.cases[c.revised],
      base = data.cases[c.base],
      a = base.matrix,
      b = revised.matrix;
    const rows = [];
    for (const group of a.equivalence) {
      for (let l = 0; l < group.length; l++)
        for (let r = l + 1; r < group.length; r++) {
          const x = group[l],
            y = group[r];
          if (b.signature[x] === b.signature[y]) continue;
          const j = b.tests.findIndex(
            (q, i) =>
              q.some((t) => c.proof.new_terminals.includes(t)) &&
              b.signature[x][i] !== b.signature[y][i],
          );
          if (j < 0) throw Error("新增测量列与改版验证结果不符");
          const value = (k) => esc(k) + (b.signature[k][j] === "1" ? " 通" : " 断");
          rows.push([
            tag(x) + " / " + tag(y),
            a.tests.length > 24 ? a.tests.length + " 位相同" : tag(a.signature[x]),
            esc(pair(b.tests[j])),
            value(x) + "，" + value(y),
          ]);
        }
    }
    if (rows.length !== c.proof.gain) throw Error("回读新增可分辨对数不符");
    let html =
      '<section class="panel"><h2>多一次测量，怎样打破歧义？</h2><p>表中每一行都是原板上读数完全相同的一对假设。最后两列给出加点后能把这两个假设分开的一种测法。不同的行可能需要不同测法。</p>' +
      table(["原歧义", "共同指纹", "加点后的一种测法", "模型预期"], rows, 3);
    const counter = data.cases.findIndex(
      (item) =>
        item.board === revised.board &&
        item.net === revised.net &&
        !item.compare &&
        item.matrix.metrics.ambiguous,
    );
    if (counter >= 0)
      html +=
        '<div class="case-actions"><button class="link" data-case="' +
        counter +
        '">换个断点，再看一次反例 →</button></div>';
    return html + "</section>";
  }

  function selectedNames(board, count) {
    const used = new Set(board.pads.map((p) => p.pin));
    const names = [];
    for (let i = 1; names.length < count; i++) if (!used.has("PS" + i)) names.push("PS" + i);
    return names;
  }

  function showDesign(node, data, model) {
    const c = model.compare,
      base = c ? data.cases[c.base] : model;
    const board = data.boards[base.board];
    const comparisonBudget = c?.budget ?? 1;
    let side = "both",
      budget = comparisonBudget,
      proposed = [];
    const identity = (plan) => JSON.stringify(plan.selected.map((p) => [p.layer, ...p.xy]));
    const reference = identity(base.layouts.both[comparisonBudget - 1]);
    const draw = () =>
      BoardView.draw(document.getElementById("mini-board"), board, base, {
        proposed,
        remaining: base.matrix.hypotheses,
      });
    const sides = [
      ["both", "双面可选"],
      ["top", "仅顶层"],
      ["bottom", "仅底层"],
    ];
    function update() {
      const limits = base.layouts[side],
        plan = limits[budget - 1];
      const matches = Boolean(c) && identity(plan) === reference;
      const old = plan.before,
        next = matches ? c.proof.after : plan.predicted;
      const names = selectedNames(board, plan.selected.length);
      proposed = plan.selected.map((item, j) => ({
        ...item,
        name: names[j],
        diameter: plan.rules.diameter,
      }));
      const count = proposed.length;
      const sum = proposed.reduce((n, p) => n + p.single_gain, 0);
      const description =
        old.ambiguous === 0
          ? "这份故障清单已经全部可分。"
          : !count
            ? "本次采样没有找到能增加区分度的位置。可尝试放宽板面限制。"
            : count === 1
              ? "在" +
                (proposed[0].layer === 1 ? "顶层" : "底层") +
                "增加一个焊盘 " +
                names[0] +
                "，可分开 " +
                proposed[0].resolves
                  .slice(0, 3)
                  .map(([a, b]) => esc(a) + " 与 " + esc(b))
                  .join("、") +
                (plan.gain > 3 ? " 等 " + plan.gain + " 对假设。" : "。")
              : "只需 " +
                count +
                " 个点。单独的收益为 " +
                proposed.map((p) => p.single_gain).join("、") +
                " 对，" +
                (sum > plan.gain ? "扣除重复后共新增 " : "合计新增 ") +
                plan.gain +
                " 对，仍有 " +
                next.ambiguous +
                " 对分不开。";
      const controls =
        '<div class="plan-control"><div>新增点板面</div><div class="choice-line" role="group" aria-label="新增点板面">' +
        sides
          .map(
            ([id, t]) =>
              '<button aria-pressed="' + (id === side) + '" data-side="' + id + '">' + t + "</button>",
          )
          .join("") +
        '</div><div>数量上限</div><div class="choice-line budget" role="group" aria-label="数量上限，第二行是新增可辨假设对">' +
        limits
          .map(
            (q, i) =>
              '<button aria-pressed="' +
              (i + 1 === budget) +
              '" data-limit="' +
              (i + 1) +
              '">' +
              (i + 1) +
              " 个<small>+" +
              q.gain +
              " 对</small></button>",
          )
          .join("") +
        "</div></div>";
      let s =
        '<div class="report-grid"><section class="surface"><div class="kicker">TEST POINT · ' +
        esc(base.net) +
        "</div><h1>测试点应该加在哪里？</h1>" +
        controls +
        '<p aria-live="polite">' +
        description +
        '</p><div class="screen" id="mini-board" aria-label="原版铜图与推荐增设位置"></div><div class="case-actions">';
      if (matches) {
        s +=
          '<button class="primary" data-case="' +
          c.revised +
          '">试用加点版</button><button data-case="' +
          c.base +
          '">查看原板</button>' +
          '<button data-transfer="' +
          c.revised +
          '" title="仅重放原板上的同名测量，标记为模拟">带入原板读数</button>';
      } else {
        if (c) s += '<button class="primary" data-verified="true">恢复已验证方案</button>';
        s += '<button data-tab="bench">返回诊断台</button>';
      }
      s +=
        '</div></section><section class="surface"><div class="kicker">' +
        (matches ? "EDA · 工程副本已重开" : "PLAN · 几何预测") +
        '</div><h2>可区分的假设对数</h2><div class="hero-stats score"><div><small>原板</small><b>' +
        fmt(old) +
        '</b></div><span><svg class="ic"><use href="#ic-fwd"/></svg></span><div><small>' +
        (matches ? "加点后回读" : "规划后预测") +
        '</small><b class="green">' +
        fmt(next) +
        "</b></div></div><p>保持 " +
        base.matrix.hypotheses.length +
        " 种假设及其位置不变，只改变可用的新测点。上限是可选数量，无额外收益时可以少加。</p>";
      const fields = [
        ["可辨类别", old.classes + " → " + next.classes],
        ["取样 / 几何可行 / 有收益", plan.sampled + " / " + plan.feasible + " / " + plan.positive],
        [
          "铜径 / 净距 / 离板边",
          plan.rules.diameter + " / " + plan.rules.clearance + " / " + plan.rules.edge + " mm",
        ],
        ["候选优化", plan.method === "shortlist_greedy" ? "代表点贪心选取" : "代表点子集枚举"],
      ];
      for (const p of proposed) fields.push([p.name + " 建议中心", "L" + p.layer + " · " + mm(p.xy)]);
      if (matches) {
        const v = c.proof;
        fields.push(
          ["原测量列保持一致", v.original_columns_preserved + " 列"],
          ["回读后 PCB 违规 / 飞线", v.new_checks.drc + " / " + v.new_checks.ratlines],
          ["每点铜 / 阻焊开窗", c.flash.copper_mm + " / " + c.flash.mask_mm + " mm"],
          ["同位锡膏闪绘", c.flash.paste_flashes + " 个"],
        );
      }
      s +=
        lines(fields) +
        '<div class="notice">' +
        (matches
          ? "该组位置已经设计文件回读与制造文件核对，尚未做实物测试。"
          : "本结果仅是离散采样预测。请用 eco 在原生工程副本中复验，检查可制造性与探针空间。") +
        " 新增其他位置的裂纹后，区分度可能改变。</div></section></div>";
      if (matches) s += designProof(data, c);
      node.innerHTML = s;
    }
    node.onclick = (e) => {
      const b = e.target.closest("button[data-side],button[data-limit],button[data-verified]");
      if (!b) return;
      const { side: nextSide, limit } = b.dataset;
      if (nextSide) side = nextSide;
      else if (limit) budget = Number(limit);
      else {
        side = "both";
        budget = comparisonBudget;
      }
      update();
      draw();
      node
        .querySelector(nextSide ? '[data-side="' + side + '"]' : '[data-limit="' + budget + '"]')
        .focus({ preventScroll: true });
    };
    update();
    return draw;
  }
  function showEvidence(node, data, model) {
    const board = data.boards[model.board],
      m = model.matrix,
      trial = model.trial;
    const groups = m.equivalence.filter((g) => g.length > 1).map((g) => g.join(" / "));
    let s =
      '<div class="report-grid"><section class="surface"><div class="kicker">OBSERVATIONS · ' +
      esc(model.net) +
      "</div>" +
      "<h1>通断指纹</h1><p>把每对测点的读数按下方顺序拼成一行。1 表示通，0 表示断。两行完全相同，就无法仅靠这些测点判断是哪一种。</p>" +
      '<div class="notice">' +
      (groups.length
        ? "不可区分的组　" + esc(groups.join("　·　"))
        : "本清单中的各行互不相同，限当前板卡、故障与全部可测端点。") +
      "</div>";
    const matrix = m.hypotheses.map((k) => {
      const f = model.sites.find((v) => v.key === k);
      return [
        '<button class="link" data-locate="' + esc(k) + '">' + tag(k) + "</button>",
        esc(label(model, k)),
        m.signature[k].length <= 24
          ? tag(m.signature[k])
          : '<code class="bit-run">' + esc(m.signature[k]) + "</code>",
        f ? esc(mm(f.xy)) : "—",
      ];
    });
    s +=
      table(["假设", "说明", "指纹", "截面中心"], matrix, 2) +
      '<details class="cols-summary" ' +
      (m.tests.length <= 24 ? "open" : "") +
      "><summary>指纹列顺序 · " +
      m.tests.length +
      ' 对</summary><p class="pair-order">' +
      m.tests.map((v, i) => "<code>" + (i + 1) + " · " + esc(pair(v)) + "</code>").join("　") +
      "</p></details></section>";
    s +=
      '<section class="surface"><div class="kicker">SOURCE · 工程输入</div><h2>' +
      esc(board.name) +
      " / " +
      esc(board.pcb) +
      "</h2>";
    s += lines([
      ["数据来源", [board.source?.tool, board.source?.version].filter(Boolean).join(" ") || "本地快照"],
      [
        "全板焊盘 / 线段 / 过孔",
        [board.pads.length, board.traces.length, board.vias.length].join(" / "),
      ],
      [
        "原理图违规 / PCB 违规 / 飞线",
        [board.checks.schDrc, board.checks.drc, board.checks.ratlines].join(" / "),
      ],
      ["板卡摘要", model.board.slice(0, 14)],
      ["诊断模型", model.model.slice(0, 14)],
      ["本网络测点", m.terminals.join("、")],
      ["全部测量组合", m.tests.length],
    ]);
    if (model.manufacturing) {
      const cam = model.manufacturing;
      s +=
        "<h2>从制造文件复算</h2><p>按 " +
        esc(cam.pitches_um.join(" 和 ")) +
        " 微米网格分别重建双层光绘，依据钻孔和飞针位置复算。每种间距的 " +
        esc(cam.bits_per_pitch) +
        " 个通断值均一致。这里核对的是设计文件，未做实物电测。</p>";
    }
    s +=
      "<h2>适用范围</h2><p>仅限断电、未装件、完全断开外部连接的双层裸板。输入表示理想通断，无法检测高阻、短路、多个同时开路或位置清单之外的全部缺陷。图中底层按顶面俯视显示。</p>";
    if (Object.keys(m.blocked).length)
      s += "<h2>自动排除的端点</h2>" + lines(Object.entries(m.blocked));
    for (const note of m.notes) s += '<p class="notice">' + esc(note) + "</p>";
    if (model.guide) s += '<div class="notice">' + esc(model.guide) + "</div>";
    s += '<button class="primary" data-tab="bench">开始测量</button></section></div>';
    if (trial) {
      const minimum = trial.minimum_fixed_subset;
      s +=
        '<section class="panel"><div class="kicker">BENCHMARK · 逐假设模拟</div><h2>用同一组故障，比较测量次数</h2>' +
        "<p>所有假设等权，三种方法均在抵达同一可辨类别时停止。先选测点，再由模拟故障返回读数。并联盲区可能在测量前就已无法区分。</p>" +
        table(
          ["方式", "平均次数", "最坏次数"],
          [
            ["fixed", "按名称排序的固定顺序"],
            ["fixed_effective", "固定顺序，跳过无信息的组合"],
            ["adaptive", "自适应选测"],
          ].map(([k, title]) => [title, String(trial.steps[k].mean), String(trial.steps[k].worst)]),
        ) +
        lines([
          [
            "独立删边重算 / 铜几何重算",
            (trial.deletion_match ? "一致" : "未核对") +
              " / " +
              (trial.copper_match ? "一致" : "未核对"),
          ],
          ["假设数", trial.trials],
          ["保留真值的步骤 / 三种策略总步数", trial.truth_retained + " / " + trial.observations],
          ["错误唯一定位", trial.false_unique + " 次"],
        ]) +
        (minimum
          ? "<p>另行穷举得到的最少固定测量集合有 " +
            minimum.length +
            " 对。" +
            esc(minimum.map(pair).join("、")) +
            "</p>"
          : "") +
        "</section>";
    }
    s +=
      '<section class="panel"><h2>如何复核</h2><p>逐项切换模拟故障，按“运行”查看测量序列。用手动读数重复实验，或导出 JSON 后将记录交给同版本 CLI 的 diagnose --replay 命令。导出包含网络名、板卡关联摘要、禁测点和测量记录。网页不上传数据，关闭页面前请保存记录。</p>' +
      "<h2>推荐和复测</h2><p>可辨类别不超过 " +
      data.exact +
      " 种时，优先搜索最小最坏测量次数。更大问题用均衡拆分。禁测只限制接下来的选测，已经录入的证据依旧保留。出现矛盾时指出一组不能再删减的冲突，不推断哪一条记录一定错。</p></section>";
    node.innerHTML = s;
  }
  function showOverview(node, data) {
    let html =
      '<div class="survey-intro"><div class="kicker">BOARD REVIEW</div><h1>哪些网络还需要测试点？</h1>' +
      "<p>每块原板的每个命名网络仅出现一次。优先显示与正常导通相同的故障，再按增加一个测点可多区分的假设对数排序。</p></div>";
    for (const report of data.inventory) {
      const ready = report.nets.filter((entry) => !entry.error),
        refused = report.nets.filter((entry) => entry.error);
      const blind = ready.filter((entry) => entry.hidden.length);
      const improvements = ready.filter((entry) => entry.gain > 0);
      html +=
        '<section class="panel survey"><div class="kicker">' +
        esc(report.board.slice(0, 12)) +
        "</div><h2>" +
        esc(report.name) +
        "</h2>" +
        '<div class="hero-stats"><div><b>' +
        ready.length +
        " / " +
        report.nets.length +
        "</b><small>可分析网络</small></div>" +
        "<div><b>" +
        blind.length +
        "</b><small>存在未检出开路的网络</small></div>" +
        "<div><b>" +
        improvements.length +
        "</b><small>加点有收益的网络</small></div>" +
        "<div><b>" +
        ready.filter((entry) => entry.manufacturing).length +
        "</b><small>已用制造文件复算</small></div></div>";
      if (refused.length)
        html +=
          '<div class="notice"><b>未判定，未计入通过项</b><br>' +
          refused.map((r) => tag(r.net) + "　" + esc(r.error)).join("<br>") +
          "</div>";
      if (report.unnamed_pads)
        html +=
          '<p class="subtle">另有 ' + report.unnamed_pads + " 个无网名焊盘，仅作为几何避让对象。</p>";
      html += table(
        [
          "选网诊断",
          "可触达端点",
          "开路假设",
          "与 OK 同组",
          "可区分的假设对",
          "加一点的收益",
          "查看方案",
        ],
        ready.map((entry) => [
          '<button class="link" data-case="' + entry.index + '">' + tag(entry.net) + " ↗</button>",
          String(entry.terminals),
          String(entry.positions),
          entry.hidden.length ? '<span class="red">' + esc(entry.hidden.join(" / ")) + "</span>" : "—",
          esc(fmt(entry.metrics)),
          entry.gain ? '<b class="green">+' + entry.gain + " 对</b>" : "0 对",
          '<button class="link" data-plan="' +
            entry.index +
            '">' +
            (entry.gain ? "看位置" : "看依据") +
            " →</button>",
        ]),
      );
      const missing = ready.filter((entry) => entry.notes.length);
      if (missing.length)
        html +=
          '<div class="notice">' +
          missing.map((entry) => tag(entry.net) + "　" + esc(entry.notes.join("。"))).join("<br>") +
          "</div>";
      html +=
        '<p class="subtle">每网均另含无故障 OK。加点收益按每个网络单独估计，未做跨网络的夹具或空间联合优化。只有注明回读的方案已经在工程副本中验证。</p></section>';
    }
    node.innerHTML = html;
  }
  return { showDesign, showEvidence, showOverview, label, mm, pair };
})();
