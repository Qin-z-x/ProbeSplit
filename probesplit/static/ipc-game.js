/* Let the reader propose a set. Re-score every changed pair on each edit.
   The solution is a suggestion for review, never a change to a design. */
const IpcGame = (() => {
  "use strict";
  const $ = (id) => document.getElementById(id);
  const tell = (id, value) => {
    $(id).textContent = value;
  };
  const show = (id, on) => {
    $(id).hidden = !on;
  };
  const PAGE = 24;
  function mount(choose) {
    let data = null,
      label = null,
      deltas = [],
      marked = new Set(),
      filtered = false,
      page = 0,
      proof = false,
      lower = [];
    const name = (c) => label(c.i) + "–" + label(c.j);
    const hit = (c) => marked.has(c.i) || marked.has(c.j);
    function reveal() {
      const r = data.review;
      show("proof", proof);
      show("alternate", proof && r.other !== null);
      const list = (ids) => ids.map(label).join("、");
      if (!proof) return;
      tell(
        "fixed",
        r.always.length
          ? "所有最小方案都包含 " + list(r.always) + "。"
          : "没有哪个点出现在每一种最小方案中。",
      );
      tell(
        "choices",
        r.sometimes.length
          ? "可在不同方案间替换的候选有 " + list(r.sometimes) + "。这些点不能任意搭配。"
          : "这是唯一的最小方案。",
      );
      if (lower.length === r.minimum) {
        const examples = lower.slice(0, 4).map(name).join("、");
        tell(
          "why",
          "为什么不能再少？" +
            examples +
            (lower.length > 4 ? " 等" : "") +
            " 共 " +
            lower.length +
            " 对差异互不共用端点，每一对至少要标出一个点。",
        );
      } else {
        tell(
          "why",
          "两版各组作一对一配对，最多能留下 " +
            (data.design.length - r.minimum) +
            " 个焊盘保持原来的相互关系。报告里保存了该上界的核对数字。",
        );
      }
    }
    function update() {
      if (!data) return;
      const r = data.review;
      const remaining = deltas.filter((c) => !hit(c));
      const n = deltas.length,
        total = marked.size;
      $("progress").max = n;
      $("progress").value = n - remaining.length;
      tell("score", "已覆盖 " + (n - remaining.length) + " / " + n + " 对");
      let note = "已标 " + total + " 点。";
      if (!remaining.length)
        note +=
          total === r.minimum
            ? "刚好是最小方案。" + (r.other ? "还有别的选法。" : "再删一个就会漏掉差异。")
            : "所有差异都已覆盖，还能少标 " + (total - r.minimum) + " 个点。";
      else
        note +=
          "还漏了 " +
          name(remaining[0]) +
          (remaining.length > 1 ? " 等 " + remaining.length + " 对。" : " 这一对。");
      tell("remaining", note);
      $("resetMarks").disabled = !total && !proof;
      for (const button of $("markers").children) {
        button.setAttribute("aria-pressed", String(marked.has(Number(button.value))));
      }
      $("onlyMissing").setAttribute("aria-pressed", String(filtered));
      tell("onlyMissing", filtered ? "显示全部差异" : "只看未覆盖");
      const visible = filtered ? remaining : deltas;
      const pages = Math.ceil(visible.length / PAGE);
      page = Math.max(0, Math.min(page, pages - 1));
      show("pageNav", pages > 1);
      $("prev").disabled = !page;
      $("next").disabled = page >= pages - 1;
      tell("pageNumber", page + 1 + " / " + pages);
      const items = visible.slice(page * PAGE, (page + 1) * PAGE).map((c) => {
        const b = document.createElement("button"),
          covered = hit(c);
        b.textContent = (covered ? "✓ " : "") + (c.lost ? "− " : "＋ ") + name(c);
        b.className = (c.lost ? "" : "more ") + (covered ? "marked" : "");
        b.setAttribute(
          "aria-label",
          (c.lost ? "少通 " : "多通 ") + name(c) + (covered ? " 已标记" : " 未标记"),
        );
        b.onclick = () => choose([c.i, c.j]);
        return b;
      });
      if (!items.length) {
        const span = document.createElement("span");
        span.textContent = "所有差异已覆盖。";
        items.push(span);
      }
      $("pairs").replaceChildren(...items);
      reveal();
    }
    function select(ids, solved) {
      marked = new Set(ids);
      page = 0;
      proof = solved;
      if (solved) filtered = false;
      update();
    }
    $("resetMarks").onclick = () => select([], false);
    $("solution").onclick = () => select(data.review.one, true);
    $("alternate").onclick = () => {
      const { one, other } = data.review;
      select(marked.size === one.length && one.every((i) => marked.has(i)) ? other : one, true);
    };
    $("onlyMissing").onclick = () => {
      filtered = !filtered;
      page = 0;
      update();
    };
    $("prev").onclick = () => {
      page--;
      update();
    };
    $("next").onclick = () => {
      page++;
      update();
    };
    function set(model, getLabel) {
      data = model;
      label = getLabel;
      deltas = [];
      lower = [];
      marked.clear();
      filtered = false;
      proof = false;
      page = 0;
      $("pairs").replaceChildren();
      $("markers").replaceChildren();
      for (const id of ["remaining", "score", "fixed", "choices", "why"]) tell(id, "");
      const active = Boolean(data?.review.minimum);
      show("cover", active);
      show("proof", false);
      show("alternate", false);
      $("artPart").textContent = active ? "03" : "02";
      if (!active) return;
      const { design, board } = data;
      const involved = new Set(),
        taken = new Set();
      for (let i = 0; i < design.length; i++)
        for (let j = i + 1; j < design.length; j++) {
          const old = design[i] === design[j],
            now = board.classes[i] === board.classes[j];
          if (old === now) continue;
          const item = { i, j, lost: old };
          deltas.push(item);
          involved.add(i);
          involved.add(j);
          if (!taken.has(i) && !taken.has(j)) {
            lower.push(item);
            taken.add(i);
            taken.add(j);
          }
        }
      const d = data.diffs.designCopper;
      if (deltas.length !== d.opens + d.shorts) throw Error("差异对表不完整。");
      tell(
        "explainCover",
        "设计和铜图有 " +
          deltas.length +
          " 对读数不同。选一个焊盘，所有用到它的差异都算覆盖。能不能用更少的点把它们标完？",
      );
      for (const i of [...involved].sort((a, b) => a - b)) {
        const b = document.createElement("button");
        b.value = i;
        b.textContent = label(i);
        b.setAttribute("aria-label", "标记 " + label(i));
        b.onclick = () => {
          if (marked.has(i)) marked.delete(i);
          else marked.add(i);
          page = 0;
          proof = false;
          update();
        };
        $("markers").append(b);
      }
      update();
    }
    return { set };
  }
  return { mount };
})();
