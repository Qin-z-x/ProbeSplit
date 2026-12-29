/* All input geometry is in top-view millimetres. Board orientation changes
   only the projection, never the test surface, readings or coordinates. */
const MotionMap = (() => {
  "use strict";
  const ns = "http://www.w3.org/2000/svg";
  function el(parent, tag, attrs, text) {
    const item = document.createElementNS(ns, tag);
    for (const [key, val] of Object.entries(attrs)) item.setAttribute(key, String(val));
    if (text !== undefined) item.textContent = text;
    parent.append(item);
    return item;
  }
  const line = (g, x, y, u, v, attrs) => el(g, "line", { x1: x, y1: y, x2: u, y2: v, ...attrs });
  const dot = (g, cx, cy, r, attrs) => el(g, "circle", { cx, cy, r, ...attrs });
  const box = (g, x, y, width, height, rx, fill, attrs = {}) =>
    el(g, "rect", { x, y, width, height, rx, fill, ...attrs });
  function place(pt, bw, bh, w, h, obstructions, taken, contacts) {
    const [x, y] = pt;
    let best;
    const bound = (v, limit) => Math.min(limit - 5, Math.max(5, v));
    for (const distance of [34, 58, 86])
      for (const dx of [-1, 1, 0])
        for (const dy of [-1, 1]) {
          const left = bound(x + dx * (distance * 0.75 + bw / 2) - bw / 2, w - bw);
          const top = bound(y + dy * (distance + bh / 2) - bh / 2, h - bh);
          const right = left + bw,
            bottom = top + bh;
          const covers = ([px, py], r) =>
            px + r > left && px - r < right && py + r > top && py - r < bottom;
          let cost = Math.hypot(left + bw / 2 - x, top + bh / 2 - y) + (dx === 0 ? 9 : 0);
          for (const [a, b, c, d] of taken)
            if (a < right + 4 && c + 4 > left && b < bottom + 4 && d + 4 > top) cost += 10000;
          for (const p of obstructions) if (covers(p, 12)) cost += 2000;
          for (const p of contacts) if (covers(p, 5)) cost += 95;
          if (covers(pt, 17)) cost += 10000;
          if (!best || cost < best.cost) best = { left, top, right, bottom, cost };
        }
    taken.push([best.left, best.top, best.right, best.bottom]);
    return best;
  }
  function draw(root, board, c, opts) {
    const w = Math.max(230, root.clientWidth),
      h = Math.max(170, root.clientHeight);
    root.setAttribute("viewBox", "0 0 " + w + " " + h);
    const canvas = document.createDocumentFragment(),
      inv = opts.flip ? -1 : 1;
    const bounds = board.outline.reduce(
      (b, [x, y]) => [Math.min(b[0], x), Math.min(b[1], y), Math.max(b[2], x), Math.max(b[3], y)],
      [Infinity, Infinity, -Infinity, -Infinity],
    );
    const [a, b, d, e] = bounds;
    const margin = w < 480 ? 14 : 22;
    const scale = Math.min(
      (w - 2 * margin) / Math.max(d - a, 0.01),
      (h - 2 * margin) / Math.max(e - b, 0.01),
    );
    const xy = ([x, y]) => [w / 2 + inv * (x - (a + d) / 2) * scale, h / 2 - (y - (b + e) / 2) * scale];
    const path = (points) => points.map((p, i) => (i ? "L" : "M") + xy(p).join(" ")).join(" ");
    const color = (z) => (z === 2 ? "#75cdff" : z === 1 ? "#ffc473" : "#ffe2a1");
    el(canvas, "path", {
      d: path(board.outline) + "Z",
      fill: "#113e3d",
      stroke: "#638e80",
      "stroke-width": 1.4,
    });
    const ink = el(canvas, "g", { "stroke-linecap": "round", "stroke-linejoin": "round" });
    for (const active of [false, true]) {
      const selected = (item) => (item.net === c.net) === active;
      for (const layer of opts.flip ? [1, 2] : [2, 1]) {
        for (const t of board.traces) {
          if (!selected(t) || t.layer !== layer) continue;
          const thick = Math.max(active ? 2.5 : 1, scale * t.width);
          const geom = [...xy(t.a), ...xy(t.b)];
          if (active) line(ink, ...geom, { stroke: "#0a2628", "stroke-width": thick + 2.4 });
          line(ink, ...geom, {
            stroke: active ? color(layer) : layer === 1 ? "#30615b" : "#24505b",
            "stroke-width": thick,
          });
          if (active && layer === 2)
            line(ink, ...geom, {
              stroke: "#20546b",
              "stroke-width": Math.max(0.9, thick * 0.3),
              "stroke-dasharray": "3 5",
            });
        }
      }
      for (const p of board.pads) {
        if (!selected(p)) continue;
        const [x, y] = xy(p.xy);
        const g = el(ink, "g", {
          transform: "translate(" + x + "," + y + ") scale(" + inv + ",1) rotate(" + -p.angle + ")",
        });
        const [form, pw, ph] = p.shape,
          sw = Math.max(1.5, pw * scale),
          sh = Math.max(1.5, ph * scale);
        const fill = active ? color(p.layer) : p.layer === 2 ? "#416771" : "#52786b";
        const edge = { stroke: active ? "#fff2d7" : "#103b39", "stroke-width": active ? 1.2 : 0.85 };
        if (form === "ELLIPSE") el(g, "ellipse", { rx: sw / 2, ry: sh / 2, fill, ...edge });
        else box(g, -sw / 2, -sh / 2, sw, sh, form === "OVAL" ? Math.min(sw, sh) / 2 : 0, fill, edge);
        if (p.hole) {
          const hw = p.hole[1] * scale,
            hh = p.hole.at(-1) * scale;
          box(
            g,
            p.offset[0] * scale - hw / 2,
            -p.offset[1] * scale - hh / 2,
            hw,
            hh,
            Math.min(hw, hh) / 2,
            "#081f23",
          );
        }
      }
      for (const v of board.vias)
        if (selected(v)) {
          const [x, y] = xy(v.xy);
          dot(ink, x, y, Math.max(2.4, (v.diameter * scale) / 2), {
            fill: active ? "#efcd83" : "#5c7868",
          });
          dot(ink, x, y, Math.max(1.1, (v.drill * scale) / 2), { fill: "#062229" });
        }
    }
    const tags = [];
    for (const [i, t] of opts.tips.entries()) {
      const letter = i ? "B" : "A";
      tags.push({
        pos: xy(t.xy),
        label: letter + "  " + t.name + "  " + (t.face === 1 ? "顶" : "底"),
        color: i ? "#d94b22" : "#102433",
        kept: t.kept,
      });
    }
    if (opts.done && opts.remaining.length <= 5) {
      for (const site of c.sites) {
        if (!opts.remaining.includes(site.key)) continue;
        tags.push({ pos: xy(site.xy), label: site.key, color: "#8a365a", fault: true });
      }
    }
    const crossed = el(canvas, "g", { "pointer-events": "none" });
    const placed = [],
      points = tags.map((x) => x.pos);
    const big = w >= 480;
    const font = big ? 13 : 11;
    for (const tag of tags) {
      const [x, y] = tag.pos;
      const name =
        tag.label.length > 20 ? tag.label.slice(0, 12) + "…" + tag.label.slice(-3) : tag.label;
      const bw = Math.min(w - 12, Math.max(48, (name.length + 1.4) * font * 0.64 + 12)),
        bh = big ? 28 : 24,
        r = tag.fault ? 7 : big ? 12 : 9;
      const target = place(
        [x, y],
        bw,
        bh,
        w,
        h,
        points,
        placed,
        board.pads.filter((p) => p.net === c.net).map((p) => xy(p.xy)),
      );
      const ex = target.left + bw / 2,
        ey = target.top + bh / 2;
      line(crossed, x, y, ex, ey, { stroke: "#f4fbef", "stroke-width": 2 });
      dot(crossed, x, y, r + 2, { fill: "none", stroke: "#fff", "stroke-width": 1.5 });
      dot(crossed, x, y, r, { fill: "none", stroke: tag.color, "stroke-width": 3.5 });
      if (tag.kept)
        dot(crossed, x, y, r + 6, {
          fill: "none",
          stroke: "#8bfbd2",
          "stroke-width": 2.5,
          "stroke-dasharray": "4 3",
        });
      dot(crossed, x, y, 3, { fill: tag.color, stroke: "#fff", "stroke-width": 1.3 });
      box(crossed, target.left, target.top, bw, bh, 5, tag.color, {
        stroke: tag.kept ? "#7dffbd" : "#f8ffef",
        "stroke-width": tag.kept ? 2.5 : 1.2,
      });
      el(
        crossed,
        "text",
        {
          x: ex,
          y: ey + 0.5,
          "text-anchor": "middle",
          "dominant-baseline": "central",
          fill: "#fff",
          "font-family": "Consolas,monospace",
          "font-size": font,
          "font-weight": "700",
          textLength: bw - 15,
          lengthAdjust: "spacingAndGlyphs",
        },
        name,
      );
    }
    if (opts.pick) {
      const pads = el(canvas, "g", {});
      const keys = new Map();
      for (const t of opts.pick.points) {
        const [x, y] = xy(t.xy);
        const id = x + "," + y;
        // Prefer the viewer-facing side on a plated through hole. Both
        // choices remain available in the labelled dropdowns.
        if (!keys.has(id) || t.face === (opts.flip ? 2 : 1)) keys.set(id, t);
      }
      for (const t of keys.values()) {
        const [x, y] = xy(t.xy);
        dot(pads, x, y, big ? 8 : 5, { fill: "none", stroke: "#a0ffd2", "stroke-width": 1.6 });
        const hit = dot(pads, x, y, big ? 12 : 8, { class: "spot", fill: "transparent" });
        el(hit, "title", {}, t.name + (t.face === 1 ? " 顶面" : " 底面"));
        hit.addEventListener("click", () => opts.pick.select(t.key));
      }
    }
    root.replaceChildren(canvas);
  }
  return { draw, place };
})();
