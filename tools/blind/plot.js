/* True-scale copper excerpts. In contrast to the selection diagram, no visual offsets. */
const BlindPlot = (() => {
  "use strict";
  function plot(container, board, diff, label) {
    function draw(to, name, attrs) {
      const el = document.createElementNS("http://www.w3.org/2000/svg", name);
      for (const [key, value] of Object.entries(attrs)) el.setAttribute(key, String(value));
      to.append(el);
      return el;
    }
    container.replaceChildren();
    const svg = draw(container, "svg", { viewBox: "0 0 112 54", role: "img", "aria-label": label });
    const z = 16;
    const pos = ([x, y]) => [56 + z * (x - diff.xy[0]), 27 - z * (y - diff.xy[1])];
    const shape = (mark, color, attrs = {}) => {
      const [x, y] = pos(mark.a);
      const [u, v] = pos(mark.b);
      if (mark.shape === "L") {
        draw(svg, "line", {
          x1: x,
          y1: y,
          x2: u,
          y2: v,
          stroke: color,
          "stroke-linecap": "round",
          "stroke-width": z * mark.w,
          ...attrs,
        });
      } else if (mark.shape === "C" || mark.shape === "H") {
        draw(svg, "circle", { cx: x, cy: y, r: (z * mark.w) / 2, fill: color, ...attrs });
      }
    };
    for (const side of [2, 1]) {
      for (const o of board.objects) {
        if (o.face !== side) continue;
        shape(o, side === 1 ? "#dfad61" : "#77b7df", side === 2 ? { opacity: 0.88 } : {});
      }
    }
    for (const h of board.holes) shape(h, "#06221f", { stroke: "#f6ce81", "stroke-width": 0.36 });
    if (diff.kind === "gap") {
      const group = draw(svg, "g", { transform: "rotate(" + (diff.vertical ? 90 : 0) + " 56 27)" });
      for (const s of [-1, 1]) {
        const x = 56 + (s * z * diff.width) / 2;
        draw(group, "path", {
          d: "M" + x + " 18v5m0 8v5",
          stroke: "#fffbd8",
          "stroke-width": 0.55,
        });
      }
      draw(group, "path", {
        d: "M54.5 20.5 56 24 57.5 20.5ZM54.5 33.5 56 30 57.5 33.5Z",
        fill: "#fff",
      });
    } else {
      draw(svg, "circle", {
        cx: 56,
        cy: 27,
        r: 9,
        fill: "none",
        stroke: "#fffbd8",
        "stroke-width": 0.56,
        "stroke-dasharray": "2 1.4",
      });
    }
    draw(svg, "rect", {
      x: 3,
      y: 41,
      width: 30,
      height: 11,
      fill: "#0c3933",
      rx: 2,
      opacity: 0.92,
    });
    draw(svg, "path", {
      d: "M9 44v2h" + z + "v-2",
      stroke: "white",
      "stroke-width": 0.55,
      fill: "none",
    });
    draw(svg, "text", { x: 17, y: 50.6, "text-anchor": "middle" }).textContent = "1 mm";
  }
  return { plot };
})();
