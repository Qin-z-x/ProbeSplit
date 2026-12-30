/* The map displays one actual Gerber at a time, never copper inferred from IPC. */
const IpcProbe = (() => {
  "use strict";
  const $ = (id) => document.getElementById(id);
  const text = (id, s) => {
    $(id).textContent = s;
  };
  const toggle = (id, on) => {
    $(id).hidden = !on;
  };
  const press = (id, on) => $(id).setAttribute("aria-pressed", String(on));
  const fmt = (point) => point.map((x) => Number(x.toFixed(4))).join(", ");
  const side = (f) => (f === 1 ? "顶面" : "底面");
  const same = ([a, b], [x, y]) => (a === x && b === y) || (a === y && b === x);
  function mount(onPair) {
    let data = null,
      demo = null,
      pair = null,
      label = null,
      at = 0,
      base = false,
      face = 0,
      spot = null,
      quick = [];
    const map = FabMap.mount($("pcb"), choose, (z) => {
      $("home").disabled = $("minus").disabled = z <= 1;
      $("plus").disabled = z >= 24;
    });
    const current = () => (base ? data.reference : data.board);
    function pick(index) {
      const out = pair.slice();
      if (out[1 - at] === index) at = 1 - at;
      out[at] = index;
      at = 1 - at;
      return out;
    }
    function choose(index) {
      if (!data) return;
      drawPair(pick(index), true);
    }
    function redraw(keep) {
      if (!data) return;
      const board = current(),
        trace = spot ? null : FabCompare.trace(board, ...pair);
      map.set(
        {
          board,
          trace,
          pair: spot ? null : pair,
          compactLabels: true,
          pickLabels: true,
          label,
          face,
          spot,
          span: spot
            ? FabCompare.contextSpan({ target: data.board, reference: data.reference }, spot)
            : null,
        },
        keep,
      );
      ["all", "top", "bottom"].forEach((k, i) => press(k, i === face));
      press("target", !base);
      press("before", base);
      const where = base ? "存档" : "待查";
      const hidden =
        face && pair.some((i) => board.pins[i].kind !== "DIP" && board.pins[i].face !== face);
      const prefix = "顶视 · " + (face ? side(face) : "两层叠看");
      text(
        "onBoard",
        spot
          ? where + "图 · " + (spot.kind === "missing" ? "少铜" : "多铜") + "坐标"
          : hidden
            ? prefix + " · 部分端点已隐藏"
            : prefix + " · " + (trace.closed ? "黄线相通" : "黄蓝分开"),
      );
      let note = base
        ? "左图来自另存的制版 ZIP。三行预测仍对照待查包。"
        : "点击板图上的焊盘可换点。放大后可拖动。";
      if (spot)
        note =
          side(spot.face) +
          "十字处（" +
          fmt(spot.xy) +
          " mm）在" +
          (spot.kind === "missing" ? "存档有铜，待查没有" : "待查有铜，存档没有") +
          "。切换两张铜图核对，预测栏仍显示所选焊盘对。";
      else if (face) note += " 只隐藏另一层绘图，通断仍按整板计算。";
      else if (trace.closed) note += " 高亮给出一条连接路径，虚线圈标出换层孔。";
      else note += " 黄、蓝标出两个不同铜区，底面没有翻转。";
      text("explainMap", note);
      $("pcb").setAttribute("aria-label", where + "铜图。" + note + "也可用选择框换点。");
    }
    function read(id, on) {
      text(id, on ? "通" : "断");
      $(id).classList.toggle("open", !on);
    }
    function drawPair(indices, keep = false) {
      pair = indices.slice();
      spot = null;
      const board = data.board;
      const [a, b] = pair;
      if (a === b || !board.pins[a] || !board.pins[b]) throw Error("请选择两个不同端点。");
      const expected = data.design[a] === data.design[b],
        flying = board.declared[a] === board.declared[b],
        real = board.classes[a] === board.classes[b];
      const rows = pair.map((i) => data.aligned.pads[i]);
      const pins = pair.map((i) => board.pins[i]);
      ["p", "q"].forEach((id, i) => {
        $(id).value = String(pair[i]);
        $(id).classList.toggle("active", i === at);
      });
      const length = Math.hypot(pins[0].xy[0] - pins[1].xy[0], pins[0].xy[1] - pins[1].xy[1]);
      text("range", "中心距 " + length.toFixed(2) + " mm");
      text(
        "ipcPair",
        rows.map((p) => p.net).join(" / ") + "　行 " + rows.map((p) => p.line).join("、"),
      );
      text("tablePair", pins.map((p) => p.net).join(" / "));
      const path = FabCompare.trace(board, a, b);
      text(
        "camPair",
        real
          ? "一条铜路 · 换层 " + path.holes.length + " 次"
          : "分属铜区 " + (board.classes[a] + 1) + " 和 " + (board.classes[b] + 1),
      );
      read("ipcValue", expected);
      read("flyValue", flying);
      read("copperValue", real);
      let note;
      if (expected !== real) {
        note =
          (expected ? "设计要通，待查铜图断开。" : "设计要断，待查铜图连通。") +
          (flying === real
            ? "单查包内飞针表会漏掉这一对。"
            : "包内飞针表也预期" + (flying ? "通。" : "断。"));
      } else if (flying !== real) note = "铜图与存档相符，飞针表对这一对的预期不同。";
      else if (data.review.minimum) note = "三份预测一致，单看这一对无法认版。换一对再试。";
      else note = "这一对的三份预测相符。整板核对和几何检查见下方。";
      if (demo === "swap" && same(pair, quick[0]))
        note = "这两个点在两版都断。试把其中一个换成 C1。";
      if (demo === "loop" && same(pair, quick[0]))
        note = "下支路少了一段，上支路仍通。切换存档铜图看下沿。";
      if (demo === "names" && expected && real && flying)
        note = "两边叫法不同。这两个焊盘仍然同组。";
      text("pairNote", note);
      Array.from($("quick").children).forEach((b, i) =>
        b.setAttribute("aria-pressed", String(same(pair, quick[i]))),
      );
      redraw(keep);
      onPair(pair);
    }
    function jump(pair) {
      at = 0;
      base = false;
      face = 0;
      drawPair(pair);
      $("probe").scrollIntoView({ block: "start" });
      $("p").focus({ preventScroll: true });
    }
    function presets() {
      const keys = data.board.pins.map((p) => p.name);
      const from = (names) => names.map((n) => keys.indexOf(n + "_1"));
      const s = {
        swap: [
          ["B1", "A2"],
          ["B1", "C1"],
          ["A2", "C1"],
        ],
        same: [
          ["B1", "C1"],
          ["A2", "C1"],
          ["B1", "A2"],
        ],
        names: [
          ["A1", "B1"],
          ["A2", "C2"],
          ["A3", "B3"],
        ],
        fork: [
          ["A2", "C2"],
          ["A2", "B2"],
          ["C2", "D2"],
        ],
        loop: [
          ["A3", "B3"],
          ["A1", "C1"],
          ["A2", "B2"],
        ],
        table: [
          ["A2", "B1"],
          ["A1", "B2"],
          ["B1", "C1"],
        ],
        copper: [
          ["A2", "B2"],
          ["A2", "B1"],
          ["B2", "D2"],
        ],
        original: [
          ["A2", "C2"],
          ["A1", "B1"],
          ["A3", "B3"],
        ],
      };
      if (demo && s[demo]) return s[demo].map(from);
      if (demo === "pulse")
        return [
          ["U2_7", "U2_6"],
          ["J2_1", "JP1_1"],
          ["J1_7", "J2_2"],
        ].map((p) => p.map((x) => keys.indexOf(x)));
      if (demo === "practice")
        return [
          ["A14", "C14"],
          ["A14", "TPJLC_E14"],
          ["C14", "D14"],
        ].map((p) => p.map((x) => keys.indexOf(x.startsWith("TPJLC") ? x : x + "_1")));
      const d = data.diffs;
      return [
        d.designCopper.open[0],
        d.designCopper.short[0],
        d.designFly.open[0],
        d.designFly.short[0],
        d.flyCopper.open[0],
        d.flyCopper.short[0],
        [0, 1],
      ].filter(Boolean);
    }
    function set(model, tag, format, requested) {
      data = model;
      demo = tag;
      label = format;
      pair = null;
      spot = null;
      base = false;
      face = 0;
      at = 0;
      quick = [];
      $("quick").replaceChildren();
      $("p").replaceChildren();
      $("q").replaceChildren();
      map.set(null);
      if (!data) {
        for (const k of [
          "range",
          "ipcPair",
          "tablePair",
          "camPair",
          "pairNote",
          "explainMap",
          "onBoard",
        ])
          text(k, "");
        $("pcb").setAttribute("aria-label", "制版铜图");
        return;
      }
      toggle("before", !!data.reference);
      for (const id of ["p", "q"]) {
        const select = $(id);
        data.board.pins.forEach((pin, i) => select.add(new Option(label(i), String(i))));
      }
      for (const sample of presets()) {
        if (
          sample.some((n) => !data.board.pins[n]) ||
          sample[0] === sample[1] ||
          quick.some((s) => same(s, sample))
        )
          continue;
        const b = document.createElement("button");
        b.textContent = sample.map(label).join("–");
        b.onclick = () => {
          at = 0;
          face = 0;
          base = false;
          drawPair(sample);
        };
        $("quick").append(b);
        quick.push(sample);
        if (quick.length === 3) break;
      }
      const valid =
        requested && requested[0] !== requested[1] && requested.every((i) => data.board.pins[i]);
      drawPair(valid ? requested : quick[0] || [0, 1]);
    }
    $("home").onclick = () => map.home();
    $("locate").onclick = () => map.locate();
    $("plus").onclick = () => map.zoom(1.6);
    $("minus").onclick = () => map.zoom(1 / 1.6);
    ["top", "bottom", "all"].forEach(
      (id, i) =>
        ($(id).onclick = () => {
          face = (i + 1) % 3;
          if (spot && face && spot.face !== face) spot = null;
          redraw(true);
        }),
    );
    for (const id of ["before", "target"])
      $(id).onclick = () => {
        base = id === "before";
        redraw(true);
      };
    ["p", "q"].forEach(
      (id, k) =>
        ($(id).onchange = () => {
          const i = Number($(id).value);
          at = k;
          face = 0;
          if (i === pair[1 - k]) {
            at = 1 - k;
            drawPair(pair.slice().reverse());
          } else drawPair(pick(i));
        }),
    );
    function point(item) {
      base = false;
      face = item.face;
      spot = item;
      redraw(false);
      map.locate();
      $("probe").scrollIntoView({ block: "start" });
      $("before").focus({ preventScroll: true });
    }
    function first(i) {
      jump([i, pair[1] === i ? pair[0] : pair[1]]);
    }
    return { set, jump, point, first };
  }
  return { mount };
})();
