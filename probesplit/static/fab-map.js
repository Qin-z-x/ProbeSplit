/* Top view. Scale the actual strokes in millimetres, not their hit targets.
   Copper in a connected trace is one witness, not the path taken by current. */
const FabMap = (() => {
  "use strict";
  const NS = "http://www.w3.org/2000/svg";
  const AMBER = "#ffda79",
    SKY = "#82dcff",
    PEACH = "#ffa063";
  const clamp = (x, l, h) => Math.min(h, Math.max(l, x));
  const mid = ([x, y, u, v]) => [(x + u) / 2, (y + v) / 2];
  function add(node, tag, attrs, text) {
    const child = document.createElementNS(NS, tag);
    for (const [k, v] of Object.entries(attrs)) child.setAttribute(k, v);
    if (text !== undefined) child.textContent = text;
    node.append(child);
    return child;
  }
  function mark(layer, m, color) {
    if (m.shape === "R") {
      add(layer, "rect", {
        x: m.a[0] - m.w / 2,
        y: m.a[1] - m.h / 2,
        width: m.w,
        height: m.h,
        fill: color,
      });
      return;
    }
    const { a, b, r } = FabGeometry.primitive(m);
    if (a[0] === b[0] && a[1] === b[1]) {
      add(layer, "circle", { cx: a[0], cy: a[1], r, fill: color });
      return;
    }
    add(layer, "line", {
      x1: a[0],
      y1: a[1],
      x2: b[0],
      y2: b[1],
      stroke: color,
      "stroke-width": r * 2,
      "stroke-linecap": "round",
    });
  }
  function cross(svg, x, y, r) {
    add(svg, "circle", { cx: x, cy: y, r, stroke: "#3b281d", fill: "none", "stroke-width": 4 });
    add(svg, "circle", { cx: x, cy: y, r, stroke: PEACH, fill: "none", "stroke-width": 2 });
    for (const d of [-1, 1]) {
      const a = d * (r - 3),
        b = d * (r + 6);
      add(svg, "path", {
        d: "M" + x + " " + (y + a) + "V" + (y + b) + " M" + (x + a) + " " + y + "H" + (x + b),
        stroke: PEACH,
        "stroke-width": 2,
        fill: "none",
      });
    }
  }
  function mount(svg, choose, level) {
    let model = null,
      center = null,
      zoom = 1,
      scale = 1,
      drag = null,
      pins = [],
      captions = [],
      frame = 0;
    function render() {
      if (!model || !svg.clientWidth || !svg.clientHeight) return;
      const { board, trace, pair, spot, face, label } = model;
      const w = svg.clientWidth,
        h = svg.clientHeight,
        small = w < 520;
      const compact = small && model.compactLabels && board.pins.length <= 12;
      const margin = compact ? 19 : small ? 12 : 20;
      captions = [];
      const [x, y, u, v] = board.outline;
      const dx = u - x,
        dy = v - y;
      scale = Math.min((w - 2 * margin) / dx, (h - 2 * margin) / dy) * zoom;
      const limit = (p, m, length, space) => {
        const move = (length - (space - 2 * margin) / scale) / 2;
        return move > 0 ? clamp(p, m - move, m + move) : m;
      };
      center = [limit(center[0], (x + u) / 2, dx, w), limit(center[1], (y + v) / 2, dy, h)];
      const ox = w / 2 - center[0] * scale,
        oy = h / 2 + center[1] * scale;
      const px = ([a, b]) => [ox + a * scale, oy - b * scale];
      svg.classList.toggle("move", zoom > 1);
      svg.setAttribute("viewBox", "0 0 " + w + " " + h);
      const view = document.createDocumentFragment();
      const metal = add(view, "g", {
        transform: "translate(" + ox + " " + oy + ") scale(" + scale + " " + -scale + ")",
      });
      add(metal, "rect", {
        x,
        y,
        width: dx,
        height: dy,
        fill: "#103c3e",
        stroke: "#67a293",
        "stroke-width": 1.35 / scale,
      });
      // The ticks indicate the actual exported coordinate system, bottom left origin on the sample.
      let step = 1;
      while (step * scale < 20) step *= 2;
      for (let a = Math.ceil(x / step) * step; a <= u; a += step) {
        const [left, base] = px([a, y]);
        if (left < 0 || left > w) continue;
        add(view, "path", {
          d: "M" + left + " " + (base + 2) + "v" + ((a / step) % 5 ? 3 : 7),
          stroke: "#56807c",
        });
      }
      const warm = new Set(trace ? [...trace.red, ...trace.collars] : []),
        cool = new Set(trace?.blue || []);
      const visible = (m) => !face || m.face === face;
      const base = board.objects.filter(visible);
      // Draw the selected objects last, keeping PTH voids open on both sides.
      const dim = trace ? ["#83ad99", "#537f98"] : ["#a9cdb4", "#6ab4d5"];
      for (const side of [2, 1])
        for (const m of base) if (m.face === side) mark(metal, m, dim[m.face - 1]);
      for (const m of base)
        if (warm.has(m.id) || cool.has(m.id)) mark(metal, m, warm.has(m.id) ? AMBER : SKY);
      for (const m of board.holes) mark(metal, m, "#061d21");
      if (trace)
        for (const k of trace.holes) {
          const hole = board.holes[k];
          const [cx, cy] = px(hole.a.map((n, i) => (n + hole.b[i]) / 2));
          add(view, "circle", {
            cx,
            cy,
            r: Math.max(5, (hole.w * scale) / 2 + 4),
            fill: "none",
            stroke: "#fff7c5",
            "stroke-width": 1.4,
            "stroke-dasharray": "3 2",
          });
        }
      pins = board.pins
        .map((p, i) => {
          const [a, b] = px(p.xy);
          const selected = pair?.indexOf(i) ?? -1;
          const visible =
            (face === 0 || p.face === face || p.kind === "DIP") &&
            a >= 0 &&
            a <= w &&
            b >= 0 &&
            b <= h;
          return {
            i,
            p,
            a,
            b,
            selected,
            visible,
            r: Math.max(5, (Math.max(p.w, p.h) * scale) / 2),
          };
        })
        .filter((o) => o.visible);
      const boundaries = pins.map(({ a, b, r }) => [a - r - 3, b - r - 3, a + r + 3, b + r + 3]);
      if (spot && (face === 0 || spot.face === face)) {
        const [a, b] = px(spot.xy);
        cross(view, a, b, small ? 10 : 14);
        boundaries.push([a - 18, b - 18, a + 18, b + 18]);
      }
      for (const { a, b, r, selected } of pins) {
        if (selected < 0) continue;
        const radius = r + 5;
        const color = selected === 0 || trace.closed ? AMBER : SKY;
        add(view, "circle", {
          cx: a,
          cy: b,
          r: radius,
          stroke: color,
          "stroke-width": 1.7,
          "stroke-dasharray": "5 3",
          fill: "none",
        });
      }
      const labels = pins.slice().sort((a, b) => b.selected - a.selected);
      // Do not paint a caption over a trace. A small opaque rectangle across
      // a continuous line could itself be mistaken for a missing segment.
      const avoid = base.map((m) => FabGeometry.primitive(m));
      const blocksCopper = (x, y, u, v) => {
        const caption = {
          rect: true,
          box: [
            (x - ox - 2) / scale,
            (oy - v - 2) / scale,
            (u - ox + 2) / scale,
            (oy - y + 2) / scale,
          ],
        };
        return avoid.some((shape) => FabGeometry.intersects(shape, caption));
      };
      const font = compact ? 11 : small ? 12 : 14;
      for (const { i, a, b, r, selected } of labels) {
        const main = selected >= 0;
        if (!main && pins.length > 24) continue;
        let title = label(i);
        if (title.length > 10) title = title.slice(0, 7) + "…";
        const color = main ? (selected === 0 || trace?.closed ? AMBER : SKY) : "#ddf0e3";
        const width =
          Array.from(title).reduce((s, c) => s + (c.charCodeAt(0) < 128 ? 0.62 : 1), 0) * font +
          (compact ? 8 : 12);
        const height = font + (compact ? 5 : 7),
          radius = r + (compact ? (main ? 7 : 4) : main ? 10 : 5),
          sx = radius + width / 2,
          sy = radius + height / 2;
        let position = null;
        for (const [da, db] of [
          [0, -sy],
          [0, sy],
          [sx, 0],
          [-sx, 0],
          [sx * 0.85, -sy * 0.85],
          [-sx * 0.85, sy * 0.85],
          [sx * 0.85, sy * 0.85],
          [-sx * 0.85, -sy * 0.85],
        ]) {
          const x = a + da - width / 2,
            y = b + db - height / 2,
            u = x + width,
            v = y + height;
          if (
            x < 2 ||
            y < 2 ||
            u > w - 2 ||
            v > h - 2 ||
            boundaries.some(([t, m, e, n]) => t < u && e > x && m < v && n > y) ||
            blocksCopper(x, y, u, v)
          )
            continue;
          position = [x, y, u, v];
          break;
        }
        if (!position) continue;
        boundaries.push(position);
        if (model.pickLabels) captions.push({ i, position });
        const [left, top] = position;
        add(view, "rect", {
          x: left,
          y: top,
          width,
          height,
          rx: 4,
          fill: main ? color : "#0b2c30",
          "fill-opacity": main ? 1 : 0.91,
        });
        add(
          view,
          "text",
          {
            x: left + width / 2,
            y: top + height / 2 + font * 0.33,
            fill: main ? "#09272c" : color,
            "text-anchor": "middle",
            "font-size": font,
          },
          title,
        );
      }
      svg.replaceChildren(view);
      level(zoom);
    }
    function schedule() {
      if (!frame)
        frame = requestAnimationFrame(() => {
          frame = 0;
          render();
        });
    }
    function home() {
      if (!model) return;
      center = mid(model.board.outline);
      zoom = 1;
      render();
    }
    function set(data, keep = false) {
      model = data;
      drag = null;
      if (!model) {
        center = null;
        pins = [];
        captions = [];
        svg.replaceChildren();
        return;
      }
      if (!keep || !center) home();
      else render();
    }
    function locate() {
      if (!model) return;
      const { spot, board, pair } = model;
      const [x, y, u, v] = board.outline;
      if (spot) {
        center = spot.xy.slice();
        zoom = clamp(Math.min(u - x, v - y) / model.span, 1, 24);
      } else if (pair) {
        const [[a, b], [c, d]] = pair.map((i) => board.pins[i].xy);
        center = [(a + c) / 2, (b + d) / 2];
        zoom = clamp(
          Math.min((u - x) / (Math.abs(a - c) + 4), (v - y) / (Math.abs(b - d) + 4)),
          1.05,
          24,
        );
      }
      render();
    }
    svg.addEventListener("pointerdown", (e) => {
      if (!model || !e.isPrimary || e.button !== 0) return;
      drag = {
        px: e.clientX,
        py: e.clientY,
        center: center.slice(),
        id: e.pointerId,
        moved: false,
      };
      svg.setPointerCapture(e.pointerId);
    });
    svg.addEventListener("pointermove", (e) => {
      if (!drag || drag.id !== e.pointerId) return;
      const dx = e.clientX - drag.px,
        dy = e.clientY - drag.py;
      if (Math.hypot(dx, dy) > 5) drag.moved = true;
      if (!drag.moved || zoom === 1) return;
      center = [drag.center[0] - dx / scale, drag.center[1] + dy / scale];
      schedule();
    });
    svg.addEventListener("pointerup", (e) => {
      if (!drag || drag.id !== e.pointerId) return;
      const moved = drag.moved;
      drag = null;
      if (moved) return;
      const rect = svg.getBoundingClientRect();
      const a = e.clientX - rect.left,
        b = e.clientY - rect.top;
      const label = captions.find(
        ({ position: [x, y, u, v] }) => x <= a && a <= u && y <= b && b <= v,
      );
      if (label) {
        choose(label.i);
        return;
      }
      const nearest = pins
        .map((p) => ({ ...p, d: Math.hypot(p.a - a, p.b - b) }))
        .filter((p) => p.d <= Math.max(13, p.r + 4))
        .sort((s, t) => s.d - t.d);
      if (nearest.length) choose(nearest[0].i);
    });
    svg.addEventListener("pointercancel", () => {
      drag = null;
    });
    new ResizeObserver(schedule).observe(svg);
    return {
      set,
      home,
      locate,
      zoom: (factor) => {
        zoom = clamp(zoom * factor, 1, 24);
        render();
      },
    };
  }
  return { mount, mark, add, cross, AMBER, SKY, PEACH };
})();
