/* One copper flash, one registered mask opening and all plated holes.
   Coordinates and continuous distances are in mm. Keep integral nm at the UI boundary.
   A lower bound always has a concrete point. The upper bound never grants access. */
const ContactGeometry = (() => {
  "use strict";
  const Z = typeof module === "undefined" ? FabZip : require("./fab-zip.js");
  const A = typeof module === "undefined" ? FabInput : require("./fab-parse.js");
  const G = typeof module === "undefined" ? FabGeometry : require("./fab-geometry.js");
  const LIMIT = 16384,
    TOL = 0.0004,
    ERR = 1e-9,
    NM = 1e6;
  function check(ok, msg) {
    if (!ok) throw Error(msg);
  }
  function rounded(m) {
    const [x, y] = m.a,
      a = m.w / 2,
      b = m.h / 2;
    const corner = m.shape === "R" ? 0 : m.shape === "RoundRect" ? m.corner : Math.min(a, b);
    check(
      ["C", "O", "RoundRect", "R"].includes(m.shape) && corner >= 0 && corner <= Math.min(a, b),
      "不支持这种接触面。",
    );
    return { x, y, a, b, corner };
  }
  // Signed distance to the boundary of an axis-aligned rounded rectangle.
  // A disc and an obround are its special cases. Positive means inside.
  function inside(s, x, y) {
    const u = Math.abs(x - s.x) - s.a + s.corner,
      v = Math.abs(y - s.y) - s.b + s.corner;
    return s.corner - Math.hypot(Math.max(u, 0), Math.max(v, 0)) - Math.min(Math.max(u, v), 0);
  }
  function distance(h, x, y) {
    const dx = h.b[0] - h.a[0],
      dy = h.b[1] - h.a[1],
      n = dx * dx + dy * dy;
    const u = x - h.a[0],
      v = y - h.a[1];
    const k = n ? Math.max(0, Math.min(1, (u * dx + v * dy) / n)) : 0;
    return Math.hypot(u - k * dx, v - k * dy) - h.w / 2;
  }
  const corners = ([x, y, u, v]) => [
    [u, v],
    [u, y],
    [x, v],
    [x, y],
  ];
  const clamp = (x, a, b) => Math.max(a, Math.min(x, b));
  // Upper bound from a hole and one eroded flash. A legal centre for a disc
  // of radius r is in core (+) disc(max(corner-r,0)). Distance to the hole's
  // segment is convex on the core and 1-Lipschitz on the extra disc.
  function holeBound(s, h, high) {
    let low = 0;
    for (let i = 0; i < 25; i++) {
      const r = (low + high) / 2,
        corner = Math.max(0, s.corner - r);
      const dx = Math.max(0, s.a - r - corner),
        dy = Math.max(0, s.b - r - corner);
      const far = Math.max(
        ...corners([s.x - dx, s.y - dy, s.x + dx, s.y + dy]).map(([x, y]) => distance(h, x, y)),
      );
      if (far + corner + ERR < r) high = r;
      else low = r;
    }
    return high;
  }
  function place(copper, mask, holes) {
    const a = rounded(copper),
      b = rounded(mask);
    const box = [
      Math.max(a.x - a.a, b.x - b.a),
      Math.max(a.y - a.b, b.y - b.b),
      Math.min(a.x + a.a, b.x + b.a),
      Math.min(a.y + a.b, b.y + b.b),
    ];
    const [x, y, u, v] = box;
    if (x >= u || y >= v) return { low: 0, high: 0, point: null, checks: 0, nearby: [] };
    let cap = Math.min(u - x, v - y) / 2;
    // Holes beyond this rectangle cannot constrain a disk of radius <= cap.
    const nearby = [];
    for (const [i, h] of holes.entries()) {
      const margin = cap + h.w / 2 + ERR;
      if (
        Math.max(h.a[0], h.b[0]) + margin < x ||
        Math.min(h.a[0], h.b[0]) - margin > u ||
        Math.max(h.a[1], h.b[1]) + margin < y ||
        Math.min(h.a[1], h.b[1]) - margin > v
      )
        continue;
      nearby.push(i);
    }
    check(nearby.length <= 24, "焊盘附近的钻孔过多，无法在本页核对。");
    const local = nearby.map((i) => holes[i]);
    let best = 0,
      point = null,
      checks = 0;
    function tryAt(cx, cy) {
      // The reported point, not a higher precision hidden point, must fit.
      const ax = Math.round(cx * NM) / NM,
        ay = Math.round(cy * NM) / NM;
      let gap = Math.min(inside(a, ax, ay), inside(b, ax, ay));
      for (const h of local) gap = Math.min(gap, distance(h, ax, ay));
      if (gap > best + 1e-11) {
        best = gap;
        point = [ax, ay];
      }
    }
    tryAt(a.x, a.y);
    tryAt(b.x, b.y);
    tryAt((x + u) / 2, (y + v) / 2);
    for (const h of local) cap = holeBound(a, h, holeBound(b, h, cap));
    for (const s of [a, b]) {
      const dx = s.a - cap,
        dy = s.b - cap;
      tryAt(s.x + dx, s.y);
      tryAt(s.x, s.y + dy);
      tryAt(s.x - dx, s.y);
      tryAt(s.x, s.y - dy);
      for (const [cx, cy] of corners([s.x - dx, s.y - dy, s.x + dx, s.y + dy])) tryAt(cx, cy);
    }
    let high = 0;
    const pending = [box];
    // Per cell use each flash's closest-to-centre point and the farthest
    // corner for each drill. Different witnesses are fine for upper bounds.
    while (pending.length) {
      const cell = pending.pop(),
        [x, y, u, v] = cell;
      const cx = (x + u) / 2,
        cy = (y + v) / 2;
      let ceiling = cap;
      for (const s of [a, b])
        ceiling = Math.min(ceiling, inside(s, clamp(s.x, x, u), clamp(s.y, y, v)));
      for (const h of local) {
        if (ceiling <= best + TOL) break;
        ceiling = Math.min(ceiling, Math.max(...corners(cell).map((p) => distance(h, ...p))));
      }
      tryAt(cx, cy);
      ++checks;
      if (ceiling <= best + TOL) {
        high = Math.max(high, ceiling);
        continue;
      }
      if (checks >= LIMIT) {
        high = cap;
        break;
      }
      if (u - x > v - y) pending.push([x, y, cx, v], [cx, y, u, v]);
      else pending.push([x, y, u, cy], [x, cy, u, v]);
    }
    const low = Math.max(0, Math.floor((best - ERR) * NM));
    const bound = Math.max(0, Math.ceil((Math.max(best, high) + ERR) * NM));
    let gaps = null;
    if (low) {
      const copper = inside(a, ...point),
        opening = inside(b, ...point);
      const drilled = holes.length ? Math.min(...holes.map((h) => distance(h, ...point))) : null;
      check(
        low / NM <= Math.min(copper, opening, drilled ?? Infinity),
        "未能复核落点到各条边的距离。",
      );
      gaps = { copper, opening, drilled };
    }
    return { point: low ? point : null, low, high: bound, gaps, checks, nearby };
  }
  function contacts(board, masks, indices) {
    const both = new Map(board.bridges.filter((b) => !b.via).map((b) => [b.hole, b]));
    const seen = new Set();
    return indices.map((i) => {
      const p = board.pins[i];
      const flash = p.hole === null ? [p.object] : [both.get(p.hole).top, both.get(p.hole).bottom];
      const faces = flash.map((k) => {
        const pad = board.objects[k],
          face = pad.face;
        const hits = masks[face - 1].filter(
          (o) => Math.hypot(o.a[0] - pad.a[0], o.a[1] - pad.a[1]) <= G.REG,
        );
        const off = { face, pad, mask: null, low: 0, high: 0, point: null, nearby: [], checks: 0 };
        if (!hits.length) return { ...off, reason: "未找到对齐开窗" };
        if (hits.length !== 1) return { ...off, reason: "同位开窗不唯一" };
        const mask = hits[0];
        check(!seen.has(mask), "多个铜焊盘引用同一开窗，不能独立确定落针位置。");
        seen.add(mask);
        const fit = place(pad, mask, board.holes);
        return {
          face,
          pad,
          mask,
          ...fit,
          reason: fit.low ? "" : fit.high ? "未找到足够大的落点" : "没有可用区域",
        };
      });
      return { name: p.label, faces };
    });
  }
  function parse(archive) {
    const stamp = new Set(),
      layers = [];
    for (const key of ["top", "bottom", "outline", "topMask", "bottomMask"]) {
      const s = archive.text[key];
      check(typeof s === "string", "需同时提供顶、底两面阻焊开窗。请使用完整制版 ZIP。");
      const lines = s.split(/\r?\n/).filter(Boolean);
      check(
        lines[2] === "G04 Gerber Generator version 0.3*" &&
          lines[4] === "G04 Dimensions in millimeters*" &&
          lines[5] ===
            "G04 Leading zeros omitted, absolute positions, 4 integers and 5 decimals*" &&
          lines[10] === "%FSLAX45Y45*%",
        "图层头含未验证的格式、极性或扩展属性。请使用同一次一键导出的原始文件。",
      );
      stamp.add(lines.slice(1, 10).join("\n"));
      if (key.endsWith("Mask")) layers.push(A.layer(s, key).marks);
    }
    check(stamp.size === 1, "铜、板框或阻焊的导出版本、时间或配置不一致。请使用同一次完整导出。");
    const board = G.solve(A.parse(archive));
    for (const [side, flashes] of layers.entries()) {
      const registered = new Set();
      const pads = board.objects.filter((p) => p.group === "Pad" && p.face === side + 1);
      for (const m of flashes) {
        const hit = pads.filter((p) => Math.hypot(p.a[0] - m.a[0], p.a[1] - m.a[1]) <= G.REG);
        check(
          hit.length === 1 && !registered.has(hit[0]),
          "存在偏移、重复或无法唯一对应到焊盘的阻焊开窗。请核对文件。",
        );
        registered.add(hit[0]);
      }
    }
    return { board, masks: layers };
  }
  const read = async (bytes) => parse(await Z.read(bytes, true));
  return { read, parse, contacts, place, inside, rounded, distance };
})();
if (typeof module !== "undefined" && module.exports) module.exports = ContactGeometry;
