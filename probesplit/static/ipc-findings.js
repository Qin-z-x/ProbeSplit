/* Render the computed report without importing any markup or file paths. */
const IpcFindings = (() => {
  "use strict";
  const $ = (id) => document.getElementById(id);
  const text = (id, value) => {
    $(id).textContent = value;
  };
  const show = (id, visible) => {
    $(id).hidden = !visible;
  };
  const point = (xy) => xy.map((x) => Number(x.toFixed(5))).join(", ");
  function entry(node, tag, value, css = "") {
    const el = document.createElement(tag);
    el.textContent = value;
    el.className = css;
    node.append(el);
    return el;
  }
  function clear() {
    for (const id of [
      "verdict",
      "narrative",
      "caution",
      "metalInfo",
      "metalTitle",
      "viaInfo",
      "viaTitle",
      "binding",
      "sourceNote",
      "numbers",
      "grid",
      "metalSamples",
      "viaList",
      "hashes",
      "downloads",
    ])
      $(id).replaceChildren();
    for (const id of ["details", "viaExample", "inputs"]) $(id).open = false;
  }
  function summary(data, demo) {
    const { board: b, diffs, viaCheck, names, partial, isolated, reference, changes: c } = data;
    const d = diffs.designCopper;
    const count = IpcCheck.different;
    const cases = {
      agree: ["已核对的端点关系一致", "三份资料在所有焊盘对上的预测相同。"],
      "check-design": [
        "包内相符，和存档设计有出入",
        "飞针表与待查铜图相符。请先核对存档设计和制版批次是否对应。仅凭这一点，无法指定哪份文件有错。",
      ],
      "check-copper": [
        "网表和飞针表相符，铜图有出入",
        "飞针表沿用了存档设计的分组。请按差异对检查走线、过孔和制版版本。",
      ],
      "check-flying": [
        "存档和铜图相符，飞针表有出入",
        "建议从当前工程重新导出整套资料，核对飞针测试文件的来源。",
      ],
      "check-vias": ["焊盘对相符，过孔关系有出入", "过孔单独列在下一节。应核对钻孔、孔环和版本。"],
      mixed: ["三份资料各有出入", "请分别核对两次导出和包内文件。不能将任意两项合并作为真值。"],
      "check-warning": [
        "关系相符，仍有飞线提示",
        "请返回 PCB 查看未布线的网络，再决定能否使用这份制版包。",
      ],
    };
    const [title, advice] = cases[data.status];
    text(
      "verdict",
      data.status === "agree" && c?.examples.length ? "通断一致，仍找到铜区差异" : title,
    );
    let intro =
      "共 " +
      d.pairs.toLocaleString("zh-CN") +
      " 对。存档网表预期 " +
      d.declaredClosed +
      " 对通，待查铜图有 " +
      d.actualClosed +
      " 对通。";
    if (count(d)) intro += "其中 " + d.opens + " 对少通、" + d.shorts + " 对多通。";
    const note =
      demo === "table"
        ? "本题特意改了四处飞针网名，让它与错接的铜图相符。"
        : demo === "fork"
          ? "原来四点相通，现分成顶面和底面两组。"
          : demo === "names"
            ? "全部 " + names.length + " 个标签都变了，逐对关系没变。"
            : "";
    text("narrative", intro + note + advice);
    for (const [id, key] of [
      ["designCopper", "存档 → 铜图"],
      ["designFly", "存档 → 飞针"],
      ["flyCopper", "飞针 → 铜图"],
    ]) {
      const row = diffs[id],
        tr = entry($("numbers"), "tr", "");
      entry(tr, "td", key);
      for (const n of [row.opens, row.shorts, count(row)]) entry(tr, "td", n, n ? "hot" : "");
    }
    const warnings = [];
    if (b.fly) warnings.push("待查 ZIP 内有 fly_line 提示。");
    if (partial.length) warnings.push(partial.length + " 处只能局部核对尺寸，见逐点记录。");
    if (isolated.length)
      warnings.push("按已确认的条件，将 " + isolated.length + " 个 N/C 各自独立。");
    if (count(viaCheck)) warnings.push("另有 " + count(viaCheck) + " 对涉及过孔的差异。");
    if (!reference) warnings.push("没有另选存档铜图，不能排除少了一条并联走线。");
    if (reference && c.limited) warnings.push("几何采样达到上限。");
    text("caution", warnings.join(""));
    show("caution", warnings.length > 0);
  }
  function geometry(data, probe) {
    const c = data.changes;
    if (!c) {
      text("metalTitle", "本次没有单独的存档制版包");
      text(
        "metalInfo",
        "网表只能提供分组预期。另选一份与存档网表相符的 ZIP，才可以查看两版已导出的正片和孔。",
      );
    } else {
      text(
        "metalTitle",
        c.examples.length ? "已找到 " + c.examples.length + " 个可复核位置" : "两版导出图元核对",
      );
      let message =
        "与存档相比，待查铜层少了 " +
        c.removed +
        " 个图元，多了 " +
        c.added +
        " 个。钻孔记录少 " +
        c.removedHoles +
        "、多 " +
        c.addedHoles +
        "。";
      if (c.examples.length)
        message += "点坐标定位，在两版之间切换。每个坐标是一个例子，不等于一个缺陷。";
      else if (c.removed || c.added) message += "绘制方式有变化，采样没有证实铜区本身变化。";
      else message += "未发现图元增减。";
      text("metalInfo", message);
      for (const mark of c.examples) {
        const b = entry(
          $("metalSamples"),
          "button",
          (mark.face === 1 ? "顶面" : "底面") +
            (mark.kind === "missing" ? "少铜" : "多铜") +
            " · " +
            point(mark.xy) +
            " mm",
        );
        b.onclick = () => probe.point(mark);
      }
    }
    const v = data.viaCheck;
    text("viaTitle", data.aligned.vias.length + " 个过孔 · 另查 " + v.pairs + " 对");
    text(
      "viaInfo",
      v.pairs
        ? "逐对核对焊盘与过孔、过孔与过孔。少通 " +
            v.opens +
            " 对，多通 " +
            v.shorts +
            " 对。过孔不计入上面的表笔端点。"
        : "没有需要单列的过孔。",
    );
    show("viaExample", v.examples.length > 0);
    for (const e of v.examples)
      entry(
        $("viaList"),
        "p",
        "IPC 第 " +
          e.lines.join("、") +
          " 行 · " +
          (e.expected ? "应通，铜图断开" : "应断，铜图相通"),
      );
    if (v.opens + v.shorts > v.examples.length)
      entry($("viaList"), "p", "仅列前 " + v.examples.length + " 对。报告中可按完整分组还原。");
  }
  function table(data, probe, label) {
    const { board: b, aligned: a, names, ipcInfo } = data;
    text(
      "binding",
      "位号、脚号、板面与 XY 逐点对应。最大单轴坐标差 " +
        a.maxOffsetUm +
        " µm。网名不同 " +
        names.length +
        " 处，合并飞针表重复通孔记录 " +
        b.repeats +
        " 条。IPC 的 " +
        ipcInfo.paths +
        " 条走线记录未用于推断铜区。",
    );
    const frag = document.createDocumentFragment();
    for (let i = 0; i < b.pins.length; i++) {
      const p = b.pins[i],
        r = a.pads[i];
      const tr = entry(frag, "tr", ""),
        td = entry(tr, "td", "");
      const button = entry(td, "button", label(i), "link");
      button.onclick = () => probe.first(i);
      const dimension = { slot: "槽长未核", oblong: "长圆直段另核", normal: "常规尺寸" }[r.profile];
      for (const value of [
        r.line,
        r.net,
        p.net,
        b.classes[i] + 1,
        p.kind === "DIP" ? "通孔" : p.face === 1 ? "顶" : "底",
        point(p.xy),
        dimension,
      ])
        entry(tr, "td", value);
    }
    $("grid").replaceChildren(frag);
  }
  function render(data, demo, probe, label, sourceLabels) {
    summary(data, demo);
    geometry(data, probe);
    table(data, probe, label);
    const message = demo
      ? "以下为公开样板。ZIP 仅重打包核对所需的六个文件，未含制板全套资料。"
      : "仅列原文件 SHA-256。未在报告中记录本机路径或文件名。";
    text(
      "sourceNote",
      message +
        (demo === "table" ? " K03X 的飞针表人为修改了四行。" : "") +
        "摘要只用于复查文件字节，不能证明来源正确。",
    );
    for (const [key, digest] of Object.entries(data.source)) {
      const row = entry($("hashes"), "p", "");
      entry(
        row,
        "b",
        { ipc: "存档网表", zip: "待查制版包", reference: "存档制版包" }[key] +
          (sourceLabels ? " · " + sourceLabels[key] : ""),
      );
      row.append(document.createElement("br"), digest);
    }
  }
  return { render, clear };
})();
