/* All coordinates stay in the top-view design frame. No mirrored bottom layer. */
const AuditDrawing = (() => {
  "use strict";
  const W = 920,
    H = 520,
    NS = "http://www.w3.org/2000/svg";
  const colors = { 1: "#f3b969", 2: "#80cafa", 12: "#f5d693" };
  const clamp = (n, low, high) => Math.min(high, Math.max(low, n));
  function add(parent, tag, attributes, text) {
    const node = document.createElementNS(NS, tag);
    for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, String(value));
    if (text != null) node.textContent = text;
    parent.append(node);
    return node;
  }
  function create(svg, packet, select) {
    const axis = [0, 1].map((index) => packet.outline.map((p) => p[index]));
    const xmin = Math.min(...axis[0]),
      xmax = Math.max(...axis[0]);
    const ymin = Math.min(...axis[1]),
      ymax = Math.max(...axis[1]);
    const unit = Math.min((W - 86) / (xmax - xmin), (H - 68) / (ymax - ymin));
    const at = (x, y) => [
      W / 2 + (x - (xmin + xmax) / 2) * unit,
      H / 2 - (y - (ymin + ymax) / 2) * unit,
    ];
    const format = (label) => (packet.public ? label.replace(/\.1$/, "") : label);
    const locations = new Map(packet.pads.map(([id, x, y]) => [id, at(x, y)]));
    const sparse =
      packet.pads.length <= 16 &&
      packet.pads.every(([id]) =>
        packet.pads.every(
          ([other]) =>
            id === other ||
            Math.hypot(
              locations.get(id)[0] - locations.get(other)[0],
              locations.get(id)[1] - locations.get(other)[1],
            ) > 88,
        ),
      );
    const path = packet.outline
      .map((p) =>
        at(...p)
          .map((n) => n.toFixed(3))
          .join(","),
      )
      .join(" ");
    const scale = (xmax - xmin).toFixed(2) + " × " + (ymax - ymin).toFixed(2) + " mm";
    let zoom = 1,
      center = [W / 2, H / 2],
      start = null,
      ignore = false;
    let active = [],
      mode,
      scene;

    function frame() {
      const w = W / zoom,
        h = H / zoom;
      center = [clamp(center[0], w / 2, W - w / 2), clamp(center[1], h / 2, H - h / 2)];
      svg.setAttribute("viewBox", [center[0] - w / 2, center[1] - h / 2, w, h].join(" "));
      svg.classList.toggle("movable", zoom > 1);
      document.getElementById("smaller").disabled = zoom <= 1;
      document.getElementById("larger").disabled = zoom >= 10;
    }
    function adjust(factor) {
      if (!factor) {
        zoom = 1;
        center = [W / 2, H / 2];
      } else {
        if (zoom === 1 && active.length) center = locations.get(active.at(-1)).slice();
        zoom = clamp(zoom * factor, 1, 10);
      }
      draw();
    }
    function target(bounds) {
      const [x, y, z, t] = bounds;
      center = at((x + z) / 2, (y + t) / 2);
      zoom = clamp(Math.min(W / ((z - x) * unit + 95), H / ((t - y) * unit + 95)), 1.25, 6);
      draw();
    }

    function mark(parent, m, ghost = false) {
      const [face, shape, x, y, a, b, v] = m;
      const [cx, cy] = at(x, y),
        c = ghost ? "#ff9477" : colors[face];
      if (shape === "line") {
        const [ex, ey] = at(a, b);
        add(parent, "line", {
          x1: cx,
          y1: cy,
          x2: ex,
          y2: ey,
          stroke: c,
          "stroke-width": v * unit,
          "stroke-linecap": "round",
          ...(ghost ? { "stroke-dasharray": "5 7" } : {}),
        });
        return;
      }
      const w = a * unit,
        h = b * unit;
      const attrs = { fill: c, transform: "rotate(" + -v + " " + cx + " " + cy + ")" };
      if (shape === "C") add(parent, "ellipse", { cx, cy, rx: w / 2, ry: h / 2, ...attrs });
      else
        add(parent, "rect", {
          x: cx - w / 2,
          y: cy - h / 2,
          width: w,
          height: h,
          rx: shape === "O" ? Math.min(w, h) / 2 : 0,
          ...attrs,
        });
    }

    function pin(parent, row) {
      const [label, , , face] = row;
      const [x, y] = locations.get(label);
      const picked = active.indexOf(label);
      const selected = picked >= 0;
      const pad = add(parent, "g", {
        role: "button",
        tabindex: 0,
        "aria-pressed": String(selected),
        "aria-label": label + " " + { 1: "顶层", 2: "底层", 12: "通孔" }[face],
        "data-pin": label,
      });
      add(
        pad,
        "title",
        {},
        label +
          " · " +
          row
            .slice(1, 3)
            .map((n) => n.toFixed(3))
            .join(", ") +
          " mm",
      );
      const radius = sparse
        ? 44 / Math.sqrt(zoom)
        : Math.max(2.7, Math.min(10, unit * 0.48)) / Math.sqrt(zoom);
      if (sparse || selected) {
        const r = sparse ? 18 / Math.sqrt(zoom) : Math.max(9 / zoom, Math.min(18, unit * 0.54));
        add(pad, "circle", {
          cx: x,
          cy: y,
          r,
          fill: "none",
          stroke: colors[face],
          "stroke-width": 1.6 / zoom,
          opacity: 0.8,
        });
        if (selected) {
          const edge = picked === 0 ? "#fff6c5" : "#a3ffe7";
          add(pad, "circle", {
            cx: x,
            cy: y,
            r: r + 7 / zoom,
            stroke: edge,
            "stroke-width": 3 / zoom,
            fill: "none",
          });
          add(pad, "path", {
            d:
              "M" +
              (x - r - 13 / zoom) +
              " " +
              y +
              "h" +
              7 / zoom +
              " M" +
              (x + r + 6 / zoom) +
              " " +
              y +
              "h" +
              7 / zoom,
            stroke: edge,
            "stroke-width": 3 / zoom,
          });
        }
        const textScale = sparse ? 1 / Math.sqrt(zoom) : 0.82 / zoom;
        const beside = sparse && y < 100;
        const dy = beside ? 10 : sparse ? (y > H * 0.6 ? 58 : -34) : y > 80 ? -34 : 46;
        const fs = (packet.public ? 32 : 26) * textScale;
        const name = format(label);
        const short = name.length > 17 ? name.slice(0, 15) + "…" : name;
        const space = fs * 0.32 * short.length;
        const tx = beside ? x + (x > W / 2 ? -1 : 1) * (32 * textScale + space) : x;
        add(
          pad,
          "text",
          {
            x: clamp(tx, space + 8, W - space - 8),
            y: y + dy * textScale,
            "font-size": fs,
            "text-anchor": "middle",
            "font-weight": selected ? 800 : 600,
            fill: selected ? "#fcffec" : "#e8f2ee",
            stroke: "#0b3439",
            "stroke-width": 6 * textScale,
          },
          short,
        );
      }
      add(pad, "circle", { cx: x, cy: y, r: radius, class: "hit", fill: "transparent" });
      function choose() {
        select(label);
      }
      pad.addEventListener("click", () => {
        if (!ignore) choose();
      });
      pad.addEventListener("keydown", (e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          choose();
          const next = [...svg.querySelectorAll("[data-pin]")].find(
            (n) => n.getAttribute("data-pin") === label,
          );
          if (next) next.focus({ preventScroll: true });
        }
      });
    }

    function draw() {
      if (!scene) return;
      svg.replaceChildren();
      frame();
      const defs = add(svg, "defs", {});
      const pattern = add(defs, "pattern", {
        id: "points",
        width: 22,
        height: 22,
        patternUnits: "userSpaceOnUse",
      });
      add(pattern, "circle", { cx: 2, cy: 2, r: 1.1, fill: "#589092", opacity: 0.36 });
      const clip = add(defs, "clipPath", { id: "pcbEdge" });
      add(clip, "polygon", { points: path });
      const gradient = add(defs, "linearGradient", {
        id: "mask",
        x1: "0%",
        y1: "0%",
        x2: "95%",
        y2: "85%",
      });
      add(gradient, "stop", { offset: 0, "stop-color": "#124b49" });
      add(gradient, "stop", { offset: 1, "stop-color": "#0b373f" });
      add(svg, "polygon", { points: path, fill: "#041b20", transform: "translate(0,6)" });
      add(svg, "polygon", { points: path, fill: "url(#mask)", stroke: "#529089", "stroke-width": 1.5 });
      add(svg, "polygon", { points: path, fill: "url(#points)" });
      const copper = add(svg, "g", { "clip-path": "url(#pcbEdge)" });
      const marks = mode === "design" ? packet.drawing : scene.drawing;
      if (mode === "diff") {
        const ghost = add(copper, "g", { opacity: 0.95 });
        for (const m of packet.drawing) if (m[1] === "line") mark(ghost, m, true);
      }
      for (const face of [2, 1, 12]) {
        const group = add(copper, "g", { opacity: face === 2 ? 0.94 : 1 });
        for (const m of marks) if (m[0] === face) mark(group, m);
      }
      for (const [x, y, z, t, d] of mode === "design" ? packet.holes : scene.holes) {
        const [ax, ay] = at(x, y),
          [bx, by] = at(z, t);
        add(copper, "line", {
          x1: ax,
          y1: ay,
          x2: bx,
          y2: by,
          stroke: "#02191f",
          "stroke-width": d * unit,
          "stroke-linecap": "round",
        });
      }
      if (mode === "diff") {
        for (const change of scene.report.positive_copper_changes) {
          for (const [x, y, z, t] of change.largest_bounds_mm) {
            const [left, top] = at(x, t),
              [right, bottom] = at(z, y);
            const missing = change.kind === "missing";
            const color = missing ? "#ff9877" : "#a8fa94",
              offset = (packet.public ? 10 : 5) / Math.sqrt(zoom);
            add(svg, "rect", {
              x: left - offset,
              y: top - offset,
              width: right - left + 2 * offset,
              height: bottom - top + 2 * offset,
              rx: offset * 0.6,
              fill: color,
              "fill-opacity": 0.1,
              stroke: color,
              "stroke-width": 2.7 / zoom,
              "stroke-dasharray": missing ? 7 / zoom + " " + 5 / zoom : "none",
            });
          }
        }
      }
      for (const row of packet.pads) if (!active.includes(row[0])) pin(svg, row);
      for (const row of packet.pads) if (active.includes(row[0])) pin(svg, row);
    }

    svg.addEventListener("pointerdown", (e) => {
      ignore = false;
      if (zoom <= 1 || !e.isPrimary || e.button !== 0) return;
      start = { x: e.clientX, y: e.clientY, center: [...center], id: e.pointerId };
    });
    svg.addEventListener("pointermove", (e) => {
      if (!start || e.pointerId !== start.id) return;
      const dx = e.clientX - start.x,
        dy = e.clientY - start.y;
      if (!ignore && Math.hypot(dx, dy) < 5) return;
      if (!ignore) {
        svg.setPointerCapture(e.pointerId);
        svg.classList.add("drag");
      }
      ignore = true;
      const rect = svg.getBoundingClientRect();
      const factor = Math.max(W / rect.width, H / rect.height) / zoom;
      center = [start.center[0] - dx * factor, start.center[1] - dy * factor];
      frame();
    });
    const stop = () => {
      start = null;
      svg.classList.remove("drag");
    };
    for (const event of ["pointerup", "pointercancel", "lostpointercapture"])
      svg.addEventListener(event, stop);
    svg.addEventListener("pointerleave", () => {
      if (!ignore) stop();
    });
    function show(data, view, chosen) {
      scene = data;
      mode = view;
      active = chosen;
      draw();
    }
    return { show, adjust, target, scale, format };
  }
  return { create };
})();
