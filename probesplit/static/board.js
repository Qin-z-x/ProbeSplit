/* Everything drawn here comes from the same mm snapshot as the solver. */
const BoardView = (() => {
  "use strict";
  const top = "#ffbc62",
    bottom = "#8bd6ff",
    light = "#fff6e5";
  const escape = (str) =>
    String(str).replace(
      /[&<>"']/g,
      (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c],
    );
  const round = (n) => Math.round(n * 100) / 100;
  function boxOf(points) {
    const xs = points.map((p) => p[0]),
      ys = points.map((p) => p[1]);
    const low = (items) => items.reduce((a, b) => Math.min(a, b), Infinity);
    const high = (items) => items.reduce((a, b) => Math.max(a, b), -Infinity);
    const minx = low(xs),
      maxx = high(xs),
      miny = low(ys),
      maxy = high(ys);
    return { x: (minx + maxx) / 2, y: (miny + maxy) / 2, w: maxx - minx, h: maxy - miny };
  }
  function draw(node, board, model, opts = {}) {
    const {
      pair = [],
      blocked = [],
      remaining = [],
      layer = 0,
      flipped = false,
      tips = null,
      focus = "",
      whole = false,
      zoom = 1,
      pan = [0, 0],
      proposed = [],
    } = opts;
    const mini = node.id === "mini-board";
    const trial = node.id === "sample-map";
    const vivid = trial && !opts.dim;
    const uid = node.id === "lab-map" ? "lab" : mini ? "s" : trial ? "trial" : "m";
    const w = Math.max(250, node.clientWidth),
      h = Math.max(182, node.clientHeight);
    const pads = board.pads.filter((p) => p.net === model.net);
    const selected = board.traces.filter((t) => t.net === model.net);
    const extent = boxOf(
      whole ? board.outline : [...pads.map((p) => p.xy), ...selected.flatMap((t) => [t.a, t.b])],
    );
    const px = whole ? 40 : w < 450 ? 88 : 168;
    const py = whole
      ? 30
      : uid === "lab"
        ? Math.min(140, Math.max(102, h * 0.44))
        : h < 360
          ? 94
          : 126;
    const scale =
      Math.min((w - px) / Math.max(extent.w, 3), (h - py) / Math.max(extent.h, 3), 80) * zoom;
    const sign = flipped ? -1 : 1;
    const transform = ProbeTips.transform(w, h, pan, scale, extent, flipped);
    const X = (x) => round(transform.X(x));
    const Y = (y) => round(transform.Y(y));
    const project = (xy) => [X(xy[0]), Y(xy[1])];
    const path = (coords) => coords.map((v, i) => (i ? "L" : "M") + project(v).join(" ")).join(" ");
    const visible = (l) => !layer || l === layer || l === 12;
    const s = round(scale);
    const grid = scale * (scale > 25 ? 1 : scale > 12 ? 2 : 5);
    const shape = path(board.outline) + " Z";
    let svg =
      '<svg viewBox="0 0 ' +
      w +
      " " +
      h +
      '" role="group" aria-label="' +
      escape(model.net) +
      ' 分层铜图">';
    svg +=
      '<defs><pattern id="grid' +
      uid +
      '" width="' +
      grid +
      '" height="' +
      grid +
      '" x="' +
      X(0) +
      '" y="' +
      Y(0) +
      '" patternUnits="userSpaceOnUse"><path d="M0 ' +
      grid +
      " V0 H" +
      grid +
      '" fill="none" stroke="#90c8b8" stroke-width=".65" opacity=".17"/><circle r="1.4" fill="#75c2b5" opacity=".4"/></pattern></defs>';
    svg +=
      '<rect width="100%" height="100%" fill="#09282b"/>' +
      '<path d="' +
      shape +
      '" stroke="#729b89" stroke-width="1.3" fill="#123b3c"/>' +
      '<rect width="100%" height="100%" fill="url(#grid' +
      uid +
      ')"/>';
    const onLayer = (l) => (trial ? (l === 1 ? "#ff7261" : "#65b4ff") : l === 1 ? top : bottom);
    const maps = [false, true];
    for (const active of maps) {
      for (const z of [2, 1]) {
        if (!visible(z)) continue;
        svg += '<g fill="none" stroke-linecap="round" stroke-linejoin="round">';
        for (const tr of board.traces) {
          if ((tr.net === model.net) !== active || tr.layer !== z) continue;
          const color = active
            ? onLayer(z)
            : trial
              ? z === 1
                ? vivid
                  ? "#b14f50"
                  : "#563f4c"
                : vivid
                  ? "#326499"
                  : "#253f60"
              : z === 1
                ? "#31605a"
                : "#26505b";
          const width = Math.max(active ? 3 : 1.2, tr.width * s);
          const d = path([tr.a, tr.b]);
          if (active)
            svg += '<path d="' + d + '" stroke="#071f20" stroke-width="' + (width + 2.6) + '"/>';
          svg += '<path d="' + d + '" stroke="' + color + '" stroke-width="' + width + '"/>';
          if (z === 2 && active && !layer)
            svg +=
              '<path d="' + d + '" stroke="#235d79" stroke-width="1.2" stroke-dasharray="3 5"/>';
        }
        svg += "</g>";
      }
      for (const p of board.pads) {
        if ((p.net === model.net) !== active || !visible(p.layer)) continue;
        const [x, y] = project(p.xy),
          [kind, bw, bh] = p.shape;
        const pw = Math.max(2, round(bw * s)),
          ph = Math.max(2, round(bh * s));
        const color = active
          ? p.layer === 12
            ? "#ffe2a1"
            : onLayer(p.layer)
          : trial
            ? vivid
              ? "#b79a70"
              : p.layer === 2
                ? "#375578"
                : "#665965"
            : p.layer === 2
              ? "#39616b"
              : "#497369";
        svg +=
          '<g transform="translate(' +
          x +
          "," +
          y +
          ") rotate(" +
          -p.angle * sign +
          ')" fill="' +
          color +
          '" stroke="' +
          (active ? light : "#153b39") +
          '" stroke-width="' +
          (active ? 1.5 : 1) +
          '">';
        if (kind === "ELLIPSE") svg += '<ellipse rx="' + pw / 2 + '" ry="' + ph / 2 + '"/>';
        else
          svg +=
            '<rect x="' +
            -pw / 2 +
            '" y="' +
            -ph / 2 +
            '" width="' +
            pw +
            '" height="' +
            ph +
            '" rx="' +
            (kind === "OVAL" ? Math.min(pw, ph) / 2 : 0) +
            '"/>';
        if (p.hole) {
          const hw = p.hole[1] * s,
            hh = p.hole.at(-1) * s;
          svg +=
            '<rect x="' +
            (sign * p.offset[0] * s - hw / 2) +
            '" y="' +
            (-p.offset[1] * s - hh / 2) +
            '" width="' +
            hw +
            '" height="' +
            hh +
            '" rx="' +
            Math.min(hw, hh) / 2 +
            '" fill="#0a282b" stroke="none"/>';
        }
        svg += "</g>";
      }
      for (const v of board.vias) {
        if ((v.net === model.net) !== active) continue;
        const [x, y] = project(v.xy),
          r = Math.max(2.5, (s * v.diameter) / 2);
        svg +=
          '<circle cx="' +
          x +
          '" cy="' +
          y +
          '" r="' +
          r +
          '" fill="' +
          (active ? "#f7d39c" : trial ? "#636980" : "#5a8278") +
          '" stroke="#123233"/>' +
          '<circle cx="' +
          x +
          '" cy="' +
          y +
          '" r="' +
          Math.max(1, (s * v.drill) / 2) +
          '" fill="#0a282b"/>';
      }
    }
    for (const mark of opts.missing || []) {
      const [x, y] = project(mark.xy);
      if (mark.kind === "line") {
        svg +=
          '<path d="' +
          path([mark.a, mark.b]) +
          '" stroke="#ff9482" fill="none" stroke-width="2.5" stroke-dasharray="5 6"/>';
      }
      svg +=
        '<g transform="translate(' +
        x +
        " " +
        y +
        ')" fill="none" stroke="#ff9a89" stroke-width="2.5">' +
        '<circle r="12" stroke="#241b1d" stroke-width="5"/><circle r="12"/>' +
        (mark.kind === "gap"
          ? '<path d="M0 -22V-14M0 14V22"/>'
          : '<path d="M-4 -4L4 4M-4 4L4 -4"/>') +
        "</g>";
    }
    const chosen = model.sites.find((q) => q.key === focus);
    if (chosen?.path.length && visible(chosen.layer)) {
      svg +=
        '<path d="' +
        path(chosen.path) +
        '" stroke="#ff9365" stroke-width="' +
        Math.max(7, scale * 0.44) +
        '" fill="none" opacity=".9" stroke-linejoin="round" stroke-linecap="round"/>';
    }
    const obstacles = pads
      .filter((p) => visible(p.layer))
      .map((p) => [
        ...project(p.xy),
        Math.max(15, (Math.max(...p.shape.slice(1)) * scale) / 2 + 3),
      ]);
    if (uid === "lab") {
      for (const mark of opts.missing || []) obstacles.push([...project(mark.xy), 23]);
      for (const via of board.vias)
        if (via.net === model.net) obstacles.push([...project(via.xy), 13]);
    }
    const faultLabels = [];
    for (const f of model.sites) {
      if (!visible(f.layer) || (!remaining.includes(f.key) && f.key !== focus)) continue;
      const [x, y] = project(f.xy);
      const strong = f.key === focus || remaining.length <= 2;
      const r = strong ? 8 : 5;
      const name = escape(f.key);
      obstacles.push([x, y, r + 2]);
      if ((model.sites.length <= 8 && w > 455 && !whole) || strong)
        faultLabels.push({ xy: [x, y], name: f.key, strong });
      svg +=
        '<g transform="translate(' +
        x +
        " " +
        y +
        ')" data-fault="' +
        name +
        '" class="hit"><title>' +
        name +
        " · " +
        (f.kind === "via" ? "过孔" : "L" + f.layer + " 走线") +
        " · " +
        f.xy.map((n) => n.toFixed(3)).join(", ") +
        " mm</title>";
      if (strong)
        svg +=
          '<circle r="15" fill="#ee6c422a" stroke="#ffb084" stroke-width="1.3" stroke-dasharray="3 3"/>';
      svg +=
        '<rect class="focusable" x="' +
        -r * 0.74 +
        '" y="' +
        -r * 0.74 +
        '" width="' +
        r * 1.48 +
        '" height="' +
        r * 1.48 +
        '" fill="' +
        (strong ? "#de593c" : "#b94c35") +
        '" stroke="#ffdbc1" stroke-width="1.6" transform="rotate(45)"/>';
      svg += '<circle r="10" fill="transparent"/>';
      svg += "</g>";
    }
    const activePads = pads
      .filter((p) => visible(p.layer))
      .sort((a, b) => Number(pair.includes(b.label)) - Number(pair.includes(a.label)));
    const occupied = [];
    function badgeFor(pt, name, num, optional = false, proposal = false, fault = false) {
      const [x, y] = pt;
      const size = fault ? 11.5 : w < 460 ? 11.5 : 13;
      const width = round(
        Math.max(
          fault ? 21 : 43,
          Array.from(name).reduce(
            (v, c) => v + (c.charCodeAt(0) > 255 ? size : size * 0.62),
            fault ? 12 : 15,
          ),
        ) + (num ? 24 : 0),
      );
      const height = num ? 27 : fault ? 18 : 23;
      const dirs = [
        [1, 0],
        [-1, 0],
        [0, -1],
        [0, 1],
        [1, -1],
        [1, 1],
        [-1, -1],
        [-1, 1],
      ];
      let best;
      for (const offset of fault ? [12, 27, 45] : [24, 40, 65])
        for (const [dx, dy] of dirs) {
          const cx = round(x + dx * (offset + width / 2)),
            cy = round(y + dy * (offset + height / 2));
          const left = cx - width / 2,
            right = cx + width / 2,
            t = cy - height / 2,
            b = cy + height / 2;
          const collision = occupied.filter(
            (r) => left < r[1] + 4 && right > r[0] - 4 && t < r[3] + 3 && b > r[2] - 3,
          ).length;
          const overlap = obstacles.filter(
            ([ox, oy, r]) => left - r < ox && right + r > ox && t - r < oy && b + r > oy,
          ).length;
          const outside =
            left < 4 ||
            right > w - 4 ||
            t < 4 ||
            b > h - 5 ||
            (b > h - 34 && (left < 105 || right > w - 135));
          const penalty =
            (outside ? 10000 : 0) +
            collision * 800 +
            overlap * 300 +
            offset * 2 +
            ((x >= w / 2 ? 1 : -1) !== dx ? 20 : 0) +
            ((y >= h / 2 ? 1 : -1) === dy ? 0 : 10) +
            (dy !== 0 ? 18 : 0);
          if (!best || penalty < best.penalty) best = { cx, cy, left, right, t, b, penalty };
        }
      if (best.penalty >= 10000 || (optional && best.penalty >= 250)) return "";
      const { cx, cy, left, right, t, b } = best;
      occupied.push([left, right, t, b]);
      const color = proposal
        ? "#75f2ce"
        : num === 2
          ? "#ffbb58"
          : num === 1
            ? light
            : fault
              ? "#ffd7bc"
              : "#bad8ce";
      let html =
        '<path d="M' +
        x +
        " " +
        y +
        " L" +
        cx +
        " " +
        cy +
        '" stroke="' +
        color +
        '" opacity=".76" stroke-width="1.2" stroke-dasharray="2 3"/>';
      html +=
        '<rect class="focusable" x="' +
        left +
        '" y="' +
        t +
        '" width="' +
        width +
        '" height="' +
        height +
        '" rx="5" fill="' +
        (num ? color : "#102b30") +
        '" stroke="' +
        color +
        '" stroke-width="1.2"/>';
      if (num)
        html +=
          '<circle cx="' +
          (left + 13) +
          '" cy="' +
          cy +
          '" r="8.2" fill="#113335"/><text x="' +
          (left + 13) +
          '" y="' +
          (cy + 4) +
          '" font-size="11.5" text-anchor="middle" fill="' +
          color +
          '" font-weight="700">' +
          num +
          "</text>";
      html +=
        '<text x="' +
        (cx + (num ? 10 : 0)) +
        '" y="' +
        (cy + size * 0.35) +
        '" font-size="' +
        size +
        '" font-weight="700" text-anchor="middle" fill="' +
        (num ? "#102c2e" : color) +
        '">' +
        escape(name) +
        "</text>";
      return html;
    }
    for (const point of proposed) {
      if (!visible(point.layer)) continue;
      const [x, y] = project(point.xy);
      const radius = Math.max(9, point.diameter * 0.5 * s);
      svg +=
        '<circle cx="' +
        x +
        '" cy="' +
        y +
        '" r="' +
        radius +
        '" stroke="#75f2ce" fill="#12594f" stroke-width="2"/>' +
        '<circle cx="' +
        x +
        '" cy="' +
        y +
        '" r="' +
        (radius + 6) +
        '" stroke="#75f2ce" fill="none" stroke-dasharray="4 3"/>';
      svg += badgeFor([x, y], point.name, 0, false, true);
    }
    for (const p of activePads) {
      const [x, y] = project(p.xy);
      if (x < 0 || y < 0 || x > w || y > h) continue;
      const i = pair.indexOf(p.label) + 1;
      const target = i && tips ? tips.points[i - 1] : null;
      const showTip = !!target && visible(target.side);
      const anchor = showTip ? project(target.xy) : [x, y];
      const off = blocked.includes(p.label) || !model.matrix.terminals.includes(p.label);
      const r = Math.max(11, Math.min(36, Math.min(...p.shape.slice(1)) * s * 0.55 + 5));
      const color = i === 2 ? "#ffbe5a" : "#fffceb";
      svg +=
        '<g data-contact="' +
        escape(p.label) +
        '" class="hit"><title>' +
        escape(p.label) +
        " · " +
        p.xy.map((n) => n.toFixed(3)).join(", ") +
        " mm · " +
        (p.layer === 12 ? "通孔" : "L" + p.layer) +
        "</title>";
      if (i && (!target || showTip) && !(p.hole && showTip && target.radius * scale > 5.5))
        svg +=
          '<circle cx="' +
          x +
          '" cy="' +
          y +
          '" r="' +
          r +
          '" fill="none" stroke="' +
          color +
          '" stroke-width="2.2"/>' +
          '<circle cx="' +
          x +
          '" cy="' +
          y +
          '" r="' +
          (r + 5) +
          '" stroke="' +
          color +
          '" fill="none" stroke-dasharray="2 4" opacity=".62"/>';
      if (off)
        svg +=
          '<path d="M' +
          (x - 9) +
          " " +
          (y - 9) +
          ' l18 18m-18 0l18 -18" stroke="#fff" stroke-width="3"/>';
      svg +=
        '<circle cx="' +
        x +
        '" cy="' +
        y +
        '" r="' +
        Math.max(12, r - 4) +
        '" fill="transparent"/>';
      svg += badgeFor(anchor, p.label, off || (target && !showTip) ? 0 : i, !i);
      if (showTip && !off) {
        const [tx, ty] = anchor;
        const radius = target.radius * scale;
        svg +=
          '<g transform="translate(' +
          tx +
          " " +
          ty +
          ')"><title>表笔 ' +
          i +
          " · L" +
          target.side +
          " · " +
          target.xy.map((n) => n.toFixed(4)).join(", ") +
          " mm</title>";
        if (radius > 5.5)
          svg +=
            '<circle r="' +
            round(radius) +
            '" stroke="#17635b" stroke-width="1.6" fill="#168571" fill-opacity=".15" stroke-dasharray="3 3"/>';
        svg +=
          '<circle r="4" fill="white" stroke="#113338" stroke-width="1.5"/><circle r="1.75" fill="#183e40"/></g>';
      }
      svg += "</g>";
    }
    for (const f of faultLabels.sort(
      (a, b) => Number(b.name === focus) - Number(a.name === focus),
    )) {
      const [x, y] = f.xy;
      if (x < 0 || y < 0 || x > w || y > h) continue;
      const text = badgeFor(f.xy, f.name, 0, true, false, true);
      if (text) svg += '<g class="hit" data-fault="' + escape(f.name) + '">' + text + "</g>";
    }
    const step = [0.1, 0.2, 0.5, 1, 2, 5, 10, 20, 50, 100].filter((d) => d * s < 82).at(-1) || 0.1;
    const width = round(step * s);
    svg +=
      '<g transform="translate(17 ' +
      (h - 18) +
      ')" fill="#c2e1d9"><path d="M0 -6V0H' +
      width +
      'V-6" stroke="#a2c7be" stroke-width="1.5" fill="none"/><text y="-10" font-size="11">' +
      step +
      " mm</text></g>";
    svg +=
      '<text x="' +
      (w - 16) +
      '" y="' +
      (h - 18) +
      '" text-anchor="end" font-size="11.5" fill="#9bc9c1">' +
      escape(model.net) +
      " / " +
      (layer === 0 ? "TOP + BOT" : layer === 1 ? "TOP" : "BOT") +
      "</text>";
    if ((flipped || layer) && !mini)
      svg +=
        '<rect x="6" y="5" width="139" height="21" rx="4" fill="#0a2428" opacity=".91"/><text x="14" y="19" font-size="11" fill="#ffe5b6">' +
        (flipped ? "背面 · X 向左" : "正面 · X 向右") +
        (layer ? " · 单层" : " · 双层") +
        "</text>";
    if (trial) {
      // Palette changes only. Never substitute inside a net name, pad label or title.
      const colors = {
        "#09282b": "#081324",
        "#123b3c": "#111f33",
        "#90c8b8": "#6f91b9",
        "#75c2b5": "#aec7ea",
        "#729b89": "#a4b2c6",
        "#0a282b": "#0a1729",
        "#102b30": "#122036",
        "#153b39": "#18263a",
        "#bad8ce": "#c6d6ed",
        "#9bc9c1": "#b7c9df",
        "#071f20": "#0c182a",
        "#5a8278": "#455470",
      };
      svg = svg.replace(/(stroke|fill)="(#[0-9a-f]{6})"/g, (token, attr, c) =>
        colors[c] ? attr + '="' + colors[c] + '"' : token,
      );
    }
    node.innerHTML = svg + "</svg>";
    return {
      scale,
      xy: transform.xy,
      offset: (xy) => [w / 2 - transform.X(xy[0]), h / 2 - transform.Y(xy[1])],
    };
  }
  return { draw, escape };
})();
