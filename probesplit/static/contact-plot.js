/* Geometry is drawn in one orthographic scale. The bottom view mirrors X only.
   Keep dimensions and legend labels in HTML, outside the measured area. */
const ContactPlot = (() => {
  "use strict";
  const { add, mark } = FabMap;
  const W = 540,
    H = 346;
  const ground = "#0a282e",
    line = "#2e5354",
    mint = "#8ff1c1",
    top = "#f3bf63",
    bottom = "#7bcdfc",
    bad = "#ff846c";
  function grid(svg) {
    svg.replaceChildren();
    svg.setAttribute("viewBox", "0 0 " + W + " " + H);
    for (let x = 18; x < W; x += 28)
      add(svg, "line", { x1: x, y1: 0, x2: x, y2: H, stroke: line, "stroke-opacity": 0.45 });
    for (let y = 5; y < H; y += 28)
      add(svg, "line", { x1: 0, y1: y, x2: W, y2: y, stroke: line, "stroke-opacity": 0.45 });
  }
  function view(svg, cx, cy, scale, sign) {
    const x = W / 2 - sign * cx * scale,
      y = H / 2 + cy * scale;
    const layer = add(svg, "g", {
      transform: "translate(" + x + " " + y + ") scale(" + sign * scale + " " + -scale + ")",
    });
    return { layer, project: ([u, v]) => [x + u * sign * scale, y - v * scale] };
  }
  function scaleBar(svg, scale) {
    const step = 10 ** Math.floor(Math.log10(85 / scale));
    const mm = step * (step * 5 * scale <= 85 ? 5 : step * 2 * scale <= 85 ? 2 : 1);
    const edge = 25 + mm * scale;
    add(svg, "rect", {
      x: 8,
      y: H - 62,
      width: edge + 3,
      height: 57,
      fill: ground,
      opacity: 0.95,
      rx: 5,
    });
    add(svg, "path", {
      d: "M25 " + (H - 22) + "v10m0 -5H" + edge + "m0 -5v10",
      stroke: "#e2f3e5",
      "stroke-width": 2,
      fill: "none",
    });
    add(
      svg,
      "text",
      { x: 22, y: H - 31, fill: "#d9f1e6", "font-size": 17, "font-weight": 600 },
      Number(mm.toPrecision(4)) + " mm",
    );
  }
  function flash(g, item, attrs) {
    const r = ContactGeometry.rounded(item);
    add(g, "rect", {
      x: r.x - r.a,
      y: r.y - r.b,
      width: r.a * 2,
      height: r.b * 2,
      rx: r.corner,
      ry: r.corner,
      ...attrs,
    });
  }
  function lens(svg, data, face, req, dia) {
    grid(svg);
    const { pad, mask, point } = face,
      r = req / 1e6;
    const reach = (axis, dim) =>
      Math.max(
        pad[dim] / 2,
        mask ? mask[dim] / 2 + Math.abs(pad.a[axis] - mask.a[axis]) : 0,
        point ? Math.abs(point[axis] - pad.a[axis]) + r : 0,
      );
    const dx = reach(0, "w"),
      dy = reach(1, "h"),
      scale = Math.min(393 / (2 * dx), 288 / (2 * dy));
    const { layer, project } = view(svg, ...pad.a, scale, face.face === 2 ? -1 : 1);
    const color = face.face === 2 ? bottom : top;
    flash(layer, pad, { fill: color, opacity: mask ? 0.88 : 0.4 });
    if (mask)
      flash(layer, mask, {
        stroke: "#fcf6db",
        fill: "none",
        "stroke-dasharray": 7 / scale + " " + 5 / scale,
        "stroke-width": 2.7 / scale,
      });
    const copper = FabGeometry.primitive(pad);
    for (const h of data.holes)
      if (FabGeometry.intersects(copper, FabGeometry.primitive(h))) mark(layer, h, "#031318");
    if (point) {
      const [x, y] = project(point);
      const ok = face.low >= req;
      const ink = ok ? "#005345" : "#9e2617",
        outer = ok ? mint : bad;
      add(svg, "circle", {
        cx: x,
        cy: y,
        r: r * scale,
        fill: outer,
        "fill-opacity": 0.36,
        stroke: ink,
        "stroke-width": 6,
      });
      add(svg, "circle", {
        cx: x,
        cy: y,
        r: r * scale,
        stroke: outer,
        "stroke-width": 3,
        fill: "none",
      });
      add(svg, "circle", {
        cx: x,
        cy: y,
        r: (dia / 2000) * scale,
        stroke: ink,
        "stroke-width": 2,
        "stroke-dasharray": "4 3",
        fill: outer,
        "fill-opacity": 0.65,
      });
      add(svg, "circle", { cx: x, cy: y, r: 3.7, fill: ink });
      const side = x > W / 2 ? -1 : 1;
      const len = Math.min(74, r * scale + 22);
      const elbow = x + side * (len + 21),
        end = side === 1 ? W - 27 : 27;
      const yy = y + clampY(y);
      const points =
        x +
        "," +
        y +
        " " +
        (x + side * len) +
        "," +
        y +
        " " +
        elbow +
        "," +
        yy +
        " " +
        end +
        "," +
        yy;
      for (const [stroke, w] of [
        [ground, 4.3],
        [outer, 2],
      ])
        add(svg, "polyline", { points, fill: "none", stroke, "stroke-width": w });
      const ty = yy < 41 ? yy + 20 : yy - 14;
      const tx = side === 1 ? W - 57 : 57;
      add(svg, "rect", { x: tx - 43, y: ty - 17, width: 86, height: 30, rx: 6, fill: ground });
      add(
        svg,
        "text",
        {
          x: tx,
          y: ty + 5,
          fill: outer,
          "font-size": 17,
          "font-weight": 700,
          "text-anchor": "middle",
        },
        ok ? "放得下" : "需复核",
      );
    }
    scaleBar(svg, scale);
  }
  const clampY = (y) => (y < H / 2 ? 48 : -48);
  function board(svg, data, sites, face, pair, clue, onSelect) {
    grid(svg);
    const side = face.face;
    const [x, y, u, v] = data.outline;
    const scale = Math.min((W - 42) / (u - x), (H - 40) / (v - y));
    const { layer, project } = view(svg, (x + u) / 2, (y + v) / 2, scale, side === 1 ? 1 : -1);
    add(layer, "rect", {
      x,
      y,
      width: u - x,
      height: v - y,
      stroke: "#6e8e81",
      "stroke-width": 1.5 / scale,
      fill: "#123d3a",
    });
    const visible = new Set(sites.flatMap((p) => p.faces.map((f) => f.pad.id)));
    for (const m of data.objects) {
      if (m.face !== side) continue;
      mark(layer, m, visible.has(m.id) ? (side === 1 ? top : bottom) : "#47756c");
    }
    for (const h of data.holes) mark(layer, h, "#042023");
    // A simulated fault may refer to a via. Its location is never selectable as a pad.
    if (clue?.at && (!clue.face || clue.face === side)) {
      const [cx, cy] = project(clue.at);
      add(svg, "path", {
        d: "M" + (cx - 7) + " " + (cy - 7) + "l14 14m0 -14l-14 14",
        stroke: bad,
        "stroke-width": 4,
      });
    }
    for (const pin of sites) {
      const choice = pin.faces.find((f) => f.face === side);
      if (!choice) continue;
      const [cx, cy] = project(choice.pad.a);
      const here = face.pad.id === choice.pad.id;
      const hit = pair.includes(pin.name);
      if (here || hit)
        add(svg, "circle", {
          cx,
          cy,
          r: Math.max(10, scale * Math.max(choice.pad.w, choice.pad.h) * 0.56 + 4),
          fill: "none",
          stroke: here ? mint : "#fffef4",
          "stroke-width": here ? 3 : 1.8,
        });
      if (here)
        add(svg, "circle", { cx, cy, r: 3, fill: ground, stroke: mint, "stroke-width": 1.7 });
    }
    svg.onclick = (e) => {
      const m = svg.getScreenCTM();
      if (!m) return;
      const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(m.inverse());
      let best = null,
        distance = Infinity;
      for (const pin of sites)
        for (const f of pin.faces) {
          if (f.face !== side) continue;
          const [cx, cy] = project(f.pad.a);
          const d = Math.hypot(cx - p.x, cy - p.y);
          if (d < distance && d < Math.max(13, scale * Math.max(f.pad.w, f.pad.h) * 0.52)) {
            best = [pin.name, side];
            distance = d;
          }
        }
      if (best) onSelect(...best);
    };
  }
  return { lens, board };
})();
