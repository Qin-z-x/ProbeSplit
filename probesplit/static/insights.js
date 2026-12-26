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
  function showDesign(node, data, model) {
    const c = model.compare,
      base = c ? data.cases[c.base] : model,
      plan = base.plan;
    const p = plan.selected[0],
      next = c ? c.proof.after : plan.predicted;
    const old = plan.before;
    const description =
      old.ambiguous === 0
        ? "这份故障清单已经全部可分。新增测点无法继续增加可区分的假设对。"
        : !p
          ? "在本次采样和几何约束下，没有找到能增加区分度的位置。可调整约束或改用其他方式检测。"
          : "在" +
            (p.layer === 1 ? "顶层" : "底层") +
            "增加一个可接触焊盘 PS1，" +
            (p.resolves.length
              ? "可分开 " +
                esc(
                  p.resolves
                    .slice(0, 4)
                    .map(([a, b]) => a + " 与 " + b)
                    .join("、"),
                ) +
                (p.resolves.length > 4 ? " 等组合" : "") +
                "。"
              : "改善现有测量的区分能力。");
    let s =
      '<div class="report-grid"><section class="surface"><div class="kicker">TEST POINT · ' +
      esc(base.net) +
      "</div>" +
      "<h1>" +
      (p ? "一个测试点能多区分什么？" : "本轮保留原设计") +
      "</h1><p>" +
      description +
      "</p>" +
      '<div class="screen" id="mini-board" aria-label="原版铜图与推荐增设位置"></div>' +
      '<div class="case-actions">';
    if (c) {
      s +=
        '<button class="primary" data-case="' +
        c.revised +
        '">试用加点版</button><button data-case="' +
        c.base +
        '">查看原板</button>' +
        '<button data-transfer="' +
        c.revised +
        '" title="仅重放原板上的同名测量，标记为模拟">带入原板读数</button>';
    } else s += '<button class="primary" data-tab="bench">返回诊断台</button>';
    s +=
      '</div></section><section class="surface"><div class="kicker">' +
      (c ? "EDA · 工程副本已重开" : "PLAN · 几何预测") +
      "</div>" +
      '<h2>可区分的假设对数</h2><div class="hero-stats"><div><small>当前设计</small><b>' +
      fmt(old) +
      "</b></div>" +
      '<span><svg class="ic"><use href="#ic-fwd"/></svg></span><div><small>' +
      (c ? "加点后回读" : "规划后预测") +
      '</small><b class="green">' +
      fmt(next) +
      "</b></div></div>" +
      "<p>保持 " +
      base.matrix.hypotheses.length +
      " 种假设及其位置不变，比较能否从所有可测的通断组合里看出差别。</p>";
    const fields = [
      ["可辨类别", old.classes + " → " + next.classes],
      ["取样 / 通过几何筛选 / 有收益", plan.sampled + " / " + plan.feasible + " / " + plan.positive],
      [
        "圆形焊盘直径 / 净距 / 离板边",
        plan.rules.diameter + " / " + plan.rules.clearance + " / " + plan.rules.edge + " mm",
      ],
    ];
    if (p) fields.push(["PS1 中心", "L" + p.layer + " · " + mm(p.xy)]);
    if (c) {
      const v = c.proof;
      fields.push(
        ["原测量列保持一致", v.original_columns_preserved + " 列"],
        ["回读后 PCB 违规 / 飞线", v.new_checks.drc + " / " + v.new_checks.ratlines],
        ["Gerber 铜 / 阻焊开窗", c.flash.copper_mm + " / " + c.flash.mask_mm + " mm"],
        ["同位锡膏闪绘", c.flash.paste_flashes + " 个"],
      );
    }
    s +=
      lines(fields) +
      '<div class="notice">' +
      (c
        ? "这是设计文件回读与制造文件核对，尚未做实物测试。"
        : "这是离散采样结果。请用 eco 在原生工程副本中复验，检查可制造性与探针空间。") +
      " 新增其他位置的裂纹后，区分度可能改变。</div></section></div>";
    if (c && p) {
      const revised = data.cases[c.revised],
        a = base.matrix,
        b = revised.matrix;
      const pairs = p.resolves.slice(0, 8);
      const proofs = pairs.map(([x, y]) => {
        const j = b.tests.findIndex(
          (q, i) =>
            q.some((t) => c.proof.new_terminals.includes(t)) && b.signature[x][i] !== b.signature[y][i],
        );
        if (j < 0) throw Error("新增测量列与改版验证结果不符");
        const value = (k) => esc(k) + (b.signature[k][j] === "1" ? " 通" : " 断");
        return [
          tag(x) + " / " + tag(y),
          tag(a.signature[x]),
          esc(pair(b.tests[j])),
          value(x) + "，" + value(y),
        ];
      });
      s +=
        '<section class="panel"><h2>多一次测量，怎样打破歧义？</h2><p>原板上，两种假设给出完全相同的通断读数。引入 PS1 后，可用表中这一对测点复核。</p>' +
        table(["原歧义", "共同指纹", "加点后的一种测法", "模型预期"], proofs, 3);
      const counter = data.cases.findIndex(
        (item) =>
          item.board === revised.board &&
          item.net === revised.net &&
          !item.compare &&
          item.matrix.metrics.ambiguous,
      );
      if (counter >= 0)
        s +=
          '<div class="case-actions"><button class="link" data-case="' +
          counter +
          '">换个断点，再看一次反例 →</button></div>';
      s += "</section>";
    }
    node.innerHTML = s;
    return () =>
      BoardView.draw(document.getElementById("mini-board"), data.boards[base.board], base, {
        proposed: p,
        remaining: base.matrix.hypotheses,
      });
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
        tag(m.signature[k]),
        f ? esc(mm(f.xy)) : "—",
      ];
    });
    s +=
      table(["假设", "说明", "指纹", "截面中心"], matrix, 2) +
      '<h2>指纹列顺序</h2><p class="pair-order">' +
      m.tests.map((v, i) => "<code>" + (i + 1) + " · " + esc(pair(v)) + "</code>").join("　") +
      "</p></section>";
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
  return { showDesign, showEvidence, label, mm, pair };
})();
