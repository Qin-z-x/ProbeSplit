/* Offline replay of the as-exported coupon plots. The runner receives no edit index. */
const ProbeLab = (() => {
  "use strict";
  function create(engine, model, read) {
    const solver = engine.create(model);
    const steps = [];
    const pairs = model.matrix.tests;
    function state() {
      const r = solver.analyze(steps);
      const seen = new Set(steps.map((row) => solver.pairIndex(row.pair)));
      const left = pairs.map((_, i) => i).filter((i) => !seen.has(i));
      const action = r.next ?? r.witness?.checks[0];
      const suggested = action ? solver.pairIndex(action.pair) : null;
      if (action && !left.includes(suggested)) throw Error("本样本的核对没有收敛");
      return { r, left, suggested, done: suggested === null, steps: steps.slice() };
    }
    return {
      state,
      undo: () => steps.pop(),
      reset: () => {
        steps.length = 0;
      },
      measure(i) {
        const { left, done } = state();
        if (done || !left.includes(i)) throw Error("该测量组合不再可用");
        const v = read(i);
        if (v !== "0" && v !== "1") throw Error("归档中缺少相应的通断记录");
        steps.push({ pair: pairs[i], value: v === "1" ? "closed" : "open", source: "simulation" });
        return state();
      },
    };
  }

  const topics = {
    STAR: "三支路",
    LOOP: "并联回路",
    LINK: "跨层主干",
    LINK4: "四点原板",
    LINK5: "五点改版",
  };
  const pairName = (pair) => pair.join(" ↔ ");
  const describe = (keys) => keys.join(" / ");
  const shortName = (id) => id.replace(".1", "");
  const shortPair = (pair) => pair.map(shortName).join(" ↔ ");
  function conclusion(removed, r, modelName) {
    const [a, b] = removed;
    if (a === "OK")
      return [
        "对照样本没有移除铜",
        "这些端点都导通。若其他开路也能得到同一通断表，仅凭通断就无法排除它们。",
      ];
    if (b) {
      if (r.state === "conflict")
        return [
          "两处开路超出模型范围",
          "冲突说明至少有一项前提不成立，可能是多处断开、接触或记录问题。这里从改动清单才知道有两处。",
        ];
      return [
        "两处断开，读数仍相同",
        "主干和过孔都被去掉了。测完全部端点对，仍无法凭通断判断究竟缺了一处还是两处。",
      ];
    }
    if (modelName === "LOOP")
      return [
        "一条支路断了，另一条仍导通",
        "移除一段后，电流仍能绕另一条路径到达对端。现有端点无法排除断线，也无法确认板子完好。",
      ];
    if (modelName === "LINK4" && r.remaining.length > 1)
      return [
        "三种缺陷，六位读数相同",
        "同一主干的两处断口与过孔失联都把 A、B 和 C、D 分开。可以换到加点版，看哪一处会被单独识别。",
      ];
    if (modelName === "LINK5" && r.remaining.length > 1)
      return [
        "PS1 下游仍有盲区",
        "PS1 和 A2 在同一侧。下游断口 T06 与过孔失联 V01 的十对结果相同，不能硬选一个。",
      ];
    if (modelName === "LINK5" && a === "T03")
      return [
        "PS1 把上游断口分了出来",
        "A2 与 PS1 不通，C2 与 PS1 导通。原先同表的三个位置中，只有 T03 能解释这个分组。",
      ];
    if (r.remaining.length > 1)
      return [
        "仅凭端点仍分不开",
        "过孔和主干的通断表相同。图中的真实缺失位置来自工程改动，诊断程序只能保留整组。",
      ];
    return [
      "模型内定位与移除位置一致",
      "其余单处故障均与读数不符。这里核对的是端点连通关系，不能排除其他同表的模型外缺陷。",
    ];
  }

  function mount(node, data, first) {
    const { models, samples, answers } = data.lab;
    const esc = BoardView.escape;
    const get = (id) => node.querySelector("#lab-" + id);
    const ids = Object.keys(samples);
    const groups = [
      ["M", "原板逐段试验"],
      ["P", "加点前后对照"],
    ];
    const options = groups
      .map(
        ([prefix, title]) =>
          `<optgroup label="${title}">${ids
            .filter((k) => k.startsWith(prefix))
            .map(
              (k) => `<option value="${esc(k)}">${esc(k)} · ${esc(topics[samples[k].model])}</option>`,
            )
            .join("")}</optgroup>`,
      )
      .join("");
    node.innerHTML = `
    <div class="lab-head">
      <div><h1>缺铜实验</h1><p>嘉立创 EDA 的 ${ids.length} 份导出 · 制造图复算，未经实物测量</p></div>
      <div class="lab-picker"><select id="lab-sample" aria-label="选择制造样本">${options}</select>
      <button id="lab-shuffle">随机抽样</button></div>
    </div>
    <div class="lab-layout">
      <div class="lab-scene">
        <div class="lab-screen">
          <div class="lab-bar"><span id="lab-name"></span>
            <div id="lab-layers" hidden><button id="lab-nominal">设计图</button><button id="lab-actual">导出图</button></div>
            <span id="lab-locked">先看设计图 · 结果待揭晓</span>
          </div>
          <div id="lab-map"></div>
          <div class="lab-legend"><span><i class="line-top"></i>顶层　<i class="line-bot"></i>底层</span><span id="lab-annotation"></span></div>
        </div>
        <div id="lab-history"></div>
      </div>
      <aside class="lab-console">
        <div id="lab-result" aria-live="polite" aria-atomic="true"></div>
        <div class="lab-buttons">
          <div id="lab-select"><label for="lab-pair">本次探针组合</label><select id="lab-pair"></select></div>
          <button class="primary" id="lab-action"></button>
          <div class="lab-again"><button id="lab-back">撤销上笔</button><button id="lab-reset">重新测量</button></div>
        </div>
        <div id="lab-details"></div>
      </aside>
    </div>
    <div class="lab-notes">
      <details><summary>这些读数从哪里来？</summary>
        <p>先在自绘的 SplitLab 工程副本上修改走线或过孔，再用嘉立创 EDA 专业版重新导出。按原样读取上下铜层、飞针位置和金属化钻孔。矢量、10 µm 和 20 µm 栅格逐对一致后保存读数。M 组有 20 份，P 组有 8 份。</p>
        <p>每次只将所选组合的读数加入严格单开路诊断，直到端点通断表核齐或出现矛盾。实验允许样本超出单开路假设。揭晓时才显示修改位置和制造图。样本和答案均公开，可在本地复算。</p>
        <p>为方便比较，P 组两个版次都包含 PS1 下游的 T06，诊断台 LINK 使用原来的截面清单。实验记录独立，不会覆盖诊断台上的读数。</p>
        <a href="https://github.com/Qin-z-x/ProbeSplit/blob/main/plan/native-lab.md" target="_blank" rel="noreferrer">查看逐项证据与重跑命令 ↗</a>
      </details>
    </div>`;
    let id, model, kind, trial, selection, revealed, actual;
    function open(code) {
      if (!Object.hasOwn(samples, code)) return;
      id = code;
      get("sample").value = id;
      const sample = samples[id];
      kind = sample.model;
      model = models[kind];
      trial = create(ProbeEngine, model, (i) => sample.readings[i]);
      selection = null;
      actual = revealed = false;
      paint();
    }
    function draw() {
      if (node.hidden || !trial) return;
      const { r } = trial.state();
      const board = data.boards[model.board];
      const pair = model.matrix.tests[selection] ?? [];
      const display = revealed && actual ? answers[id] : null;
      const picture = display
        ? {
            ...board,
            traces: [...board.traces.filter((t) => t.net !== model.net), ...display.traces],
            vias: display.via ? board.vias : [],
          }
        : board;
      BoardView.draw(get("map"), picture, model, {
        remaining: revealed ? [] : r.remaining,
        pair: revealed ? [] : pair,
        missing: display?.marks,
      });
      get("annotation").textContent = display
        ? display.marks.length
          ? "红圈标出改动"
          : "对照样本 · 无改动"
        : revealed
          ? "原设计 · 尚未去掉铜"
          : "菱形为候选截面";
      get("nominal").setAttribute("aria-pressed", String(!actual));
      get("actual").setAttribute("aria-pressed", String(actual));
    }

    function magnifyGap(marks) {
      const gap = marks.find((m) => m.kind === "gap");
      if (!gap) return "";
      const scale = 80;
      const stroke = gap.width * scale;
      const x = 124 - (gap.clearance * scale) / 2;
      const caption = `顶层断口 · 线宽 ${gap.width} mm`;
      return `<figure class="lab-gap"><figcaption>${esc(caption)}</figcaption>
        <svg viewBox="0 0 248 62" role="img" aria-label="铜边净距 ${gap.clearance} mm，断口中心横坐标 ${gap.xy[0]} mm">
          <path d="M0 19 H${x - stroke / 2} M248 19 H${248 - x + stroke / 2}" stroke="#f6bb72" stroke-width="${stroke}" stroke-linecap="round"/>
          <path d="M${x} 20 V39 M${248 - x} 20 V39 M${x} 34 H${248 - x}" fill="none" stroke="#cce7df"/>
          <text x="124" y="55" text-anchor="middle" fill="#fff2dc" font-weight="600" font-size="14">${gap.clearance} mm</text>
        </svg></figure>`;
    }
    function evidence(s) {
      const { r, steps } = s;
      if (!revealed) {
        const row = steps.at(-1);
        const followup = s.done
          ? "打开导出图，对照原生工程改动。"
          : r.next
            ? "按推荐顺序读，或自选还没量过的一对。"
            : "继续补测以核对端点关系，留意可能的多处断开。";
        return `<div class="lab-tip"><b>${row ? esc(shortPair(row.pair)) + "　" + (row.value === "closed" ? "通" : "断") : "只给诊断程序看你量过的读数"}</b><p>${followup}</p></div>`;
      }
      const answer = answers[id];
      const tests = model.matrix.tests;
      const paired = kind === "LINK4" || kind === "LINK5";
      const title = paired ? "加点对照" : "逐段试验";
      const list = tests
        .map(
          (p, i) =>
            `<li><span>${esc(shortPair(p))}</span><b class="${samples[id].readings[i] === "0" ? "negative" : ""}">${samples[id].readings[i] === "0" ? "断" : "通"}</b></li>`,
        )
        .join("");
      return `<div class="lab-tip"><b>${title} · ${esc(id)} · 飞线 ${answer.ratlines} 条</b>
        <div class="lab-vector"><span>完整通断表</span><strong>${esc(samples[id].readings)}</strong></div>
        ${magnifyGap(answer.marks)}
        <details><summary>查看 ${tests.length} 对读数与来源</summary>
          <ul>${list}</ul><p>1 为通，0 为断。表内包括未直接选择的组合。</p>
          <p>原始 ZIP · SHA-256<br><code>${esc(answer.archive)}</code></p>
          <a target="_blank" rel="noreferrer" href="https://github.com/Qin-z-x/ProbeSplit/tree/main/examples/${paired ? "pairs" : "omissions"}/${encodeURIComponent(id)}">查看保存的制造文件 ↗</a>
        </details></div>`;
    }
    function displayResult(s) {
      const { r, steps, suggested, done } = s;
      const w = r.witness;
      const total = model.matrix.hypotheses.length;
      const pair = model.matrix.tests[selection];
      const step = steps.length + 1;
      let state,
        headline,
        note,
        items = r.remaining;
      if (revealed) {
        const answer = answers[id];
        [headline, note] = conclusion(answer.truth, r, kind);
        items = answer.truth;
        state = items.includes("OK") ? "工程对照" : "副本改动";
      } else if (r.state === "conflict") {
        state = "证据冲突";
        headline = "单开路解释不了";
        note =
          "冲突涉及 " + r.conflict.map((i) => "#" + i).join("、") + "。检查工程副本，看看少了哪些铜。";
      } else if (done) {
        state = "端点已核齐";
        headline = items.length === 1 ? "模型内只剩 " + items[0] : "端点读数分不开";
        note =
          "已知 " +
          w.known +
          "/" +
          w.total +
          " 对。" +
          (items.length === 1 ? "查看工程改动，核实推断。" : "剩余候选的全部通断读数一致。");
      } else if (w) {
        state = "第 " + step + " 笔 · 端点核对";
        headline = items.length === 1 ? "只剩 " + items[0] + "，再核一笔" : "核对剩余端点";
        const v = r.remaining[0];
        const predicted = model.matrix.signature[v][selection] === "1" ? "通" : "断";
        note =
          "已知 " +
          w.known +
          "/" +
          w.total +
          " 对。按当前候选，" +
          shortPair(pair) +
          " 应当" +
          predicted +
          "。";
      } else {
        state = "第 " + step + " 笔 · 区分候选";
        headline = steps.length ? "还剩 " + items.length + " 种可能" : "从哪两个焊盘开始？";
        note = steps.length
          ? "按读数保留吻合的假设，再选一对。"
          : "同一块裸板可能没有缺铜，也可能缺少一处或多处。先用单开路模型试试。";
      }
      const chips = items.map((k) => `<span>${esc(k === "OK" ? "OK · 完好" : k)}</span>`).join("");
      get("result").innerHTML =
        `<div class="lab-status ${r.state === "conflict" && !revealed ? "warning" : ""}">
        <div class="kicker">${esc(state)}<span>${revealed ? "已揭晓" : r.remaining.length + " / " + total}</span></div>
        <h2>${esc(headline)}</h2><p>${esc(note)}</p><div class="lab-keys">${chips}</div></div>`;
      get("select").hidden = done;
      const menu = get("pair");
      menu.innerHTML = s.left
        .map(
          (i) =>
            `<option value="${i}">${esc(pairName(model.matrix.tests[i]))}${i === suggested ? "　推荐" : ""}</option>`,
        )
        .join("");
      if (!done) menu.value = String(selection);
      get("back").disabled = !steps.length || revealed;
      get("reset").disabled = !steps.length && !revealed;
      get("action").textContent = revealed
        ? kind === "LINK4"
          ? "看同一条件的加点版 →"
          : kind === "LINK5"
            ? "看同一条件的原板 →"
            : "再抽一个样本 →"
        : done
          ? "揭晓制造图 →"
          : "读取通断";
      get("details").innerHTML = evidence(s);
    }

    function paint() {
      const s = trial.state();
      if (!s.left.includes(selection) || s.done) selection = s.suggested;
      get("name").textContent = id + "  /  " + model.net + "  ·  " + topics[kind];
      get("layers").hidden = !revealed;
      get("locked").hidden = revealed;
      displayResult(s);
      const records = s.r.history.map(
        ({ pair, value, remaining }, i) => `
        <li><small>#${i + 1}</small>
        <span>${esc(pairName(pair))}</span>
        <strong class="${value === "open" ? "negative" : ""}">${value === "open" ? "断" : "通"}</strong>
        <em>${remaining ? "余 " + remaining + " 种" : "冲突"}</em></li>`,
      );
      get("history").innerHTML =
        `<div class="lab-log"><div>已读记录 <span>${records.length} 笔</span></div>${
          records.length ? "<ol>" + records.join("") + "</ol>" : "<p>选一对探针，点“读取通断”。</p>"
        }</div>`;
      draw();
    }
    function shuffle() {
      const other = ids.filter((k) => k !== id);
      open(other[Math.floor(Math.random() * other.length)]);
    }
    function choose() {
      if (revealed) {
        if (kind === "LINK4" || kind === "LINK5")
          open("P" + String(Number(id.slice(1)) + (kind === "LINK4" ? 4 : -4)).padStart(2, "0"));
        else shuffle();
        return;
      }
      if (trial.state().done) {
        revealed = actual = true;
      } else {
        trial.measure(selection);
        selection = null;
      }
      paint();
      if (revealed && get("map").getBoundingClientRect().top < 0)
        node.querySelector(".lab-screen").scrollIntoView({ block: "start" });
    }
    get("back").onclick = () => {
      trial.undo();
      selection = null;
      paint();
    };
    get("action").onclick = choose;
    get("reset").onclick = () => open(id);
    get("shuffle").onclick = shuffle;
    get("sample").onchange = (e) => open(e.target.value);
    get("pair").onchange = (e) => {
      selection = Number(e.target.value);
      displayResult(trial.state());
      draw();
    };
    get("actual").onclick = () => {
      actual = true;
      draw();
    };
    get("nominal").onclick = () => {
      actual = false;
      draw();
    };
    open(Object.hasOwn(samples, first) ? first : "M17");
    new ResizeObserver(draw).observe(get("map"));
    return { draw };
  }
  return { create, mount };
})();
if (typeof module !== "undefined") module.exports = ProbeLab;
