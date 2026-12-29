/* A dimensioned same-face detail. In a stroke experiment draw all copper
   even when the endpoints were chosen from pads alone. */
const FabGapMap = (() => {
  "use strict";
  const M = FabMap;
  const size = (s) => String(FabGap.microns(s.distance));
  const center = (p, q) => p.map((n, i) => (n + q[i]) / 2);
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
    const focus = (m) => !!trial || kind === "all" || m.group === "Pad";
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
  return { draw };
})();
