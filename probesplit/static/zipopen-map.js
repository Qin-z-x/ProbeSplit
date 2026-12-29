/* Bi-directional pad picking. All copper and holes use mm from the parsed ZIP.
   Callouts and rings are screen annotations. They are not probe footprints. */
const ZipOpenMap = (() => {
  "use strict";
  const { add, mark } = FabMap;
  const INTO = "#ffc079",
    BACK = "#89d6ff",
    LIME = "#e3ff87",
    PEACH = "#ff8e71",
    DARK = "#092c2c";
  const color = (face) => (face === 1 ? INTO : BACK);
  const edge = (v, lo, hi) => Math.max(lo, Math.min(v, hi));
  function start(svg) {
    const w = svg.clientWidth,
      h = svg.clientHeight;
    svg.replaceChildren();
    svg.setAttribute("viewBox", "0 0 " + w + " " + h);
    return [w, h];
  }
  const txt = (g, x, y, words, fill, size = 12, align = "middle", attrs = {}) =>
    add(
      g,
      "text",
      { x, y, fill, "text-anchor": align, "font-size": size, "font-weight": 650, ...attrs },
      words,
    );
  const line = (g, a, b, stroke, width = 1, more = {}) =>
    add(g, "line", {
      x1: a[0],
      y1: a[1],
      x2: b[0],
      y2: b[1],
      stroke,
      "stroke-width": width,
      ...more,
    });
  function ring(g, [cx, cy], r, stroke, width, fill = "none", attrs = {}) {
    return add(g, "circle", { cx, cy, r, fill, stroke, "stroke-width": width, ...attrs });
  }
  function rect(g, x, y, width, height, fill, attrs = {}) {
    return add(g, "rect", { x, y, width, height, fill, ...attrs });
  }
  function bounds(pts) {
    const xs = pts.map((p) => p[0]),
      ys = pts.map((p) => p[1]);
    return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
  }
  function boardMap(svg, opts) {
    const [w, h] = start(svg);
    if (w < 12 || h < 12) return "";
    const { board: b, model: m, pair, remaining, focus, mode } = opts;
    const small = w < 480;
    const pins = m.pins.map((i) => b.pins[i]);
    const full = mode === "all",
      selected = pair.map((i) => pins[i]);
    const show = new Set(m.metal);
    const metals = m.metal.map((i) => b.objects[i]);
    let region = b.outline;
    if (!full) {
      const pts =
        mode === "pair" && pair.length === 2
          ? selected.map((p) => p.xy)
          : metals.flatMap((o) => [o.a, o.b]);
      region = bounds(pts);
    }
    const [x, y, u, v] = region;
    const pad = full ? 15 : small ? 34 : 57,
      padY = full ? 14 : small ? 35 : 48;
    const scale = Math.max(
      0.02,
      Math.min((w - 2 * pad) / Math.max(3, u - x), (h - 2 * padY) / Math.max(3, v - y), 55),
    );
    const tx = w / 2 - ((x + u) / 2) * scale,
      ty = h / 2 + ((y + v) / 2) * scale;
    const px = ([a, d]) => [a * scale + tx, ty - d * scale];
    const copper = add(svg, "g", {
      transform: "matrix(" + [scale, 0, 0, -scale, tx, ty].join(" ") + ")",
    });
    const [x0, y0, x1, y1] = b.outline;
    rect(copper, x0, y0, x1 - x0, y1 - y0, "#225947", {
      "fill-opacity": 0.24,
      rx: Math.min(0.45, 6 / scale),
      stroke: "#689e8a",
      "stroke-width": 1.1 / scale,
    });
    // Only dim unrelated networks. Preserve both real copper widths and all holes.
    for (const obj of b.objects)
      if (!show.has(obj.id)) mark(copper, obj, obj.face === 1 ? "#396154" : "#32525a");
    for (const side of [2, 1]) {
      const group = add(copper, "g", { opacity: side === 2 ? 0.9 : 1 });
      for (const obj of metals) if (obj.face === side) mark(group, obj, color(side));
    }
    for (const o of b.holes) mark(copper, o, "#031c1d");
    const focusColor = focus?.reason ? PEACH : LIME;
    if (focus?.a) {
      const [a, d] = focus.run ?? [focus.a, focus.b];
      const length = Math.hypot(a[0] - d[0], a[1] - d[1]) * scale;
      line(svg, px(a), px(d), focusColor, Math.max(5, (focus.w + 0.06) * scale), {
        "stroke-linecap": "round",
        opacity: 0.65,
      });
      if (length < 7) ring(svg, px(a), 9, focusColor, 2);
    }
    const seen = new Set(remaining);
    const dense = metals.length > 40;
    const cards = [];
    for (const [i, pin] of pins.entries()) {
      const [a, d] = px(pin.xy);
      const hand = pair.indexOf(i),
        primary = hand >= 0;
      const shade = primary ? (hand === 0 ? INTO : BACK) : "#d9ebe4";
      const r = Math.max(5, (Math.max(pin.w, pin.h) * scale) / 2 + 3);
      if (primary) {
        ring(svg, [a, d], r + 6, shade, 1.2, "none", { "stroke-dasharray": "2.5 3.5" });
        ring(svg, [a, d], r + 1, shade, 2.5);
      }
      if (a >= -r && a < w + r && d >= -r && d < h + r)
        cards.push({
          point: [a, d],
          r: r + (primary ? 6 : 1),
          label: (primary ? (hand ? "B · " : "A · ") : "") + pin.label,
          rank: primary ? hand : 4,
          shade,
          id: i,
          primary,
          visible: primary || (!dense && !full) || pins.length < 8,
        });
    }
    for (const loc of m.candidates) {
      if (!loc.at) continue;
      const active = seen.has(loc.key),
        hot = focus === loc;
      if (!active && !hot) continue;
      const [a, d] = px(loc.at);
      if (a < 0 || a > w || d < 0 || d > h) continue;
      const r =
        loc.type === "via" ? Math.max((loc.bore * scale) / 2 + 4, 6) : dense && !hot ? 3 : 5;
      const tone = active ? LIME : PEACH;
      ring(svg, [a, d], r, tone, hot ? 3 : 1.65, loc.type === "track" ? DARK : "none");
      if (hot) ring(svg, [a, d], r + 5, tone, 1.5);
      cards.push({
        point: [a, d],
        r: r + 3,
        label: loc.key,
        rank: hot ? 2 : 5,
        shade: tone,
        key: loc.key,
        visible: hot || (!full && (!dense || remaining.length <= 5)),
        primary: false,
      });
    }
    if (focus?.reason) {
      const [a, d] = px(focus.a);
      if (a >= 0 && d >= 0 && a <= w && d <= h)
        ring(svg, [a, d], 13, PEACH, 1.5, "none", { "stroke-dasharray": "3 2" });
    }
    const scaleMM = [50, 20, 10, 5, 2, 1, 0.5, 0.2, 0.1].find((z) => z * scale <= w * 0.16) ?? 0.1;
    const bar = scaleMM * scale;
    line(svg, [14, h - 13], [14 + bar, h - 13], "#a3cabc", 1.4);
    for (const x of [14, 14 + bar]) line(svg, [x, h - 17], [x, h - 10], "#a3cabc", 1.5);
    txt(svg, 14 + bar + 6, h - 9, scaleMM + " mm", "#b4d8c8", 10, "start");
    const avoid = cards.map(({ point: [a, d], r }) => [a - r, d - r, a + r, d + r]);
    avoid.push([0, h - 22, bar + 64, h]);
    cards.sort((a, b) => a.rank - b.rank);
    for (const item of cards) {
      if (!item.visible) continue;
      const {
        point: [a, d],
        r,
        primary,
        shade,
      } = item;
      const size = primary ? (small ? 12 : 14) : small ? 10 : 12;
      const limit = small ? 13 : 21;
      const name = item.label.length > limit ? item.label.slice(0, limit - 1) + "…" : item.label;
      const len = Array.from(name).reduce((k, ch) => k + (ch.charCodeAt(0) > 255 ? 1 : 0.62), 0);
      const width = Math.min(w - 8, len * size + 12),
        height = size + 8;
      const ahead = a < w / 2 ? -1 : 1,
        above = d < h / 2 ? -1 : 1;
      const options = [
        [ahead, 0],
        [-ahead, 0],
        [0, above],
        [0, -above],
        [ahead, above],
        [-ahead, above],
        [ahead, -above],
        [-ahead, -above],
      ];
      let label;
      for (const [dx, dy] of options) {
        const xx = a + dx * (width / 2 + r + 5) - width / 2,
          yy = d + dy * (height / 2 + r + 3) - height / 2;
        if (xx < 3 || yy < 3 || xx + width > w - 3 || yy + height > h - 3) continue;
        if (
          avoid.some(
            ([l, t, rt, bot]) =>
              xx < rt + 2 && yy < bot + 2 && xx + width > l - 2 && yy + height > t - 2,
          )
        )
          continue;
        label = [xx, yy];
        break;
      }
      if (!label && primary)
        label = [edge(a - width / 2, 4, w - width - 4), item.rank === 0 ? 4 : h - height - 4];
      if (!label) continue;
      const [l, t] = label;
      avoid.push([l, t, l + width, t + height]);
      const g = add(svg, "g", { "pointer-events": "none" });
      if (primary)
        line(g, [a, d], [edge(a, l, l + width), edge(d, t, t + height)], shade, 1.15, {
          "stroke-dasharray": "2 3",
        });
      rect(g, l, t, width, height, primary ? shade : DARK, { rx: 5, opacity: 0.98 });
      txt(g, l + width / 2, t + height / 2 + 0.34 * size, name, primary ? DARK : shade, size);
    }
    // The select boxes and the candidate list are the equivalent keyboard controls.
    for (const card of cards.reverse()) {
      const target = ring(svg, card.point, Math.max(card.r, 10), "transparent", 1, "transparent", {
        class: "target",
      });
      add(target, "title", {}, card.label);
      target.addEventListener("click", () => (card.key ? opts.site(card.key) : opts.pin(card.id)));
    }
    return full ? +(x1 - x0).toFixed(3) + " × " + +(y1 - y0).toFixed(3) + " mm" : "俯视 · +Y ↑";
  }

  function compare(svg, base, second, site, missing) {
    const [w, h] = start(svg);
    if (w < 16 || h < 16) return;
    const gap = missing.lost[0],
      len = gap.length,
      xy = gap.middle;
    const [a, b] = site.run,
      n = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const dx = (b[0] - a[0]) / n,
      dy = (b[1] - a[1]) / n;
    const distance = (p) => (p[0] - xy[0]) * dx + (p[1] - xy[1]) * dy;
    const point = distance(site.at);
    const radius = Math.max(0.39, Math.abs(point), len / 2);
    const top = 47,
      bottom = h - 34,
      half = (bottom - top) / 2,
      cy = top + half;
    const k = Math.min((0.79 * half) / radius, (w * 0.16) / site.w);
    const py = (p) => cy - distance(p) * k;
    const y = py(site.at);
    const small = w < 450;
    line(svg, [w / 2, 9], [w / 2, h - 5], "#689486", 1, { "stroke-dasharray": "4 5" });
    for (const [i, board] of [base, second].entries()) {
      const cx = w * (0.25 + i * 0.5),
        cap = i ? "待查副本" : "原版";
      txt(
        svg,
        cx,
        27,
        cap + " · " + (site.face === 1 ? "顶层" : "底层"),
        "#e0f9eb",
        small ? 13 : 15,
      );
      const id = i ? "rightPanel" : "leftPanel";
      const clip = add(svg, "clipPath", { id });
      rect(clip, (w * i) / 2 + 5, top, w / 2 - 10, bottom - top, "white");
      const view = add(svg, "g", { "clip-path": "url(#" + id + ")" });
      const originX = cx - k * (dy * xy[0] - dx * xy[1]),
        originY = cy + k * (dx * xy[0] + dy * xy[1]);
      const metal = add(view, "g", {
        transform:
          "matrix(" + [k * dy, -k * dx, -k * dx, -k * dy, originX, originY].join(" ") + ")",
      });
      for (const m of board.objects) if (m.face === site.face) mark(metal, m, color(site.face));
      for (const hole of board.holes) mark(metal, hole, "#051c1c");
      line(view, [cx, top], [cx, bottom], "#e7fce8", 1, {
        "stroke-dasharray": "3 5",
        opacity: 0.52,
      });
      const r = small ? 6 : 8;
      if (i) {
        const y1 = py(gap.b),
          y2 = py(gap.a);
        const xx = cx + Math.max(12, (site.w * k) / 2 + 6);
        if (y2 - y1 > 1)
          rect(view, cx - (site.w * k) / 2, y1, site.w * k, y2 - y1, "#ff956f", {
            "fill-opacity": 0.12,
          });
        for (const edge of [y1, y2])
          line(view, [cx - 5, edge], [xx + 5, edge], PEACH, 1.3, { "stroke-dasharray": "4 2" });
        line(view, [xx, y1], [xx, y2], PEACH, 1.5);
        const span = Math.min(4, (y2 - y1) / 3);
        for (const [end, sign] of [
          [y1, 1],
          [y2, -1],
        ])
          for (const offset of [-span, span])
            line(view, [xx, end], [xx + offset, end + sign * span], PEACH, 1.3);
        if (Math.abs(y - cy) > 14) {
          ring(view, [cx, y], r, DARK, 4);
          ring(view, [cx, y], r, LIME, 2);
        }
        for (const s of [-1, 1]) line(view, [cx - 7, cy - 7 * s], [cx + 7, cy + 7 * s], PEACH, 2.5);
        if (!small) {
          const xx = cx + (site.w * k) / 2 + 15;
          const maxX = w - 9;
          const l = Math.min(maxX - 84, xx);
          rect(view, l - 2, cy - 13, 87, 25, DARK, { rx: 5 });
          txt(view, l + 41, cy + 4, Number(len.toFixed(4)) + " mm", PEACH, 12);
        }
        txt(svg, cx, h - 11, "×  缺口中心", PEACH, small ? 12 : 14);
      } else {
        rect(view, cx - (site.w * k) / 2, y - (0.12 * k) / 2, site.w * k, 0.12 * k, "#102d2d", {
          "fill-opacity": 0.36,
          stroke: DARK,
          "stroke-dasharray": "4 3",
        });
        ring(view, [cx, y], r, DARK, 4);
        ring(view, [cx, y], r, LIME, 2);
        if (!small) txt(view, cx - (site.w * k) / 2 - 10, y + 5, site.key, LIME, 14, "end");
        txt(svg, cx, h - 11, site.key + "  代表点", LIME, small ? 12 : 14);
      }
    }
    if (Math.abs(point * k) > 14) {
      line(svg, [w * 0.25 + 11, y], [w * 0.75 - 11, y], LIME, 1.1, { "stroke-dasharray": "4 5" });
      line(svg, [w / 2, cy], [w * 0.75 - 10, cy], PEACH, 1.1, { "stroke-dasharray": "4 5" });
      const yy = (cy + y) / 2;
      line(svg, [w / 2, cy], [w / 2, y], "#f2ffe9", 1.25);
      for (const y0 of [y, cy]) line(svg, [w / 2 - 5, y0], [w / 2 + 5, y0], "#f2ffe9", 1.25);
      const mm = Math.abs(point),
        um = mm * 1000;
      const magnitude = mm < 1 ? Number(um.toFixed(2)) + " µm" : Number(mm.toFixed(4)) + " mm";
      rect(svg, w / 2 - 43, yy - 12, 86, 24, DARK, { rx: 7, stroke: "#7da89d" });
      txt(svg, w / 2, yy + 4, magnitude, "#fffde6", small ? 12 : 13);
    }
  }
  return { boardMap, compare };
})();
