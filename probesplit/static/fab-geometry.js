/* Positive copper is a union of convex discs, capsules and axis-aligned
   rectangles. The pin net names never contribute an edge. See plan/fab.md. */
const FabGeometry = (() => {
  "use strict";
  const EPS = 0.005; // independent inner and outer envelope, in mm
  const REG = 0.003;
  const CAP = 120000;
  class UncertainEnvelope extends Error {}
  const isUncertain = (error) => error instanceof UncertainEnvelope;
  const len = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
  const mid = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
  const near = (a, b) => len(a, b) <= REG;
  function check(ok, msg) {
    if (!ok) throw Error(msg);
  }
  function unique(rows, match, msg) {
    let chosen;
    for (const row of rows)
      if (match(row)) {
        check(!chosen, msg);
        chosen = row;
      }
    check(chosen, msg);
    return chosen;
  }
  function pointDistance(point, a, b) {
    const dx = b[0] - a[0],
      dy = b[1] - a[1],
      sq = dx * dx + dy * dy;
    if (!sq) return len(point, a);
    const t = Math.max(0, Math.min(1, ((point[0] - a[0]) * dx + (point[1] - a[1]) * dy) / sq));
    return Math.hypot(point[0] - a[0] - t * dx, point[1] - a[1] - t * dy);
  }
  const turn = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  function segments(a, b, c, d) {
    // Strict crossing only. Endpoint and collinear cases use projections.
    if (turn(a, b, c) * turn(a, b, d) < 0 && turn(c, d, a) * turn(c, d, b) < 0) return 0;
    return Math.min(
      pointDistance(a, c, d),
      pointDistance(b, c, d),
      pointDistance(c, a, b),
      pointDistance(d, a, b),
    );
  }
  function rectDistance(p, [x, y, u, v]) {
    const dx = Math.max(x - p[0], p[0] - u),
      dy = Math.max(y - p[1], p[1] - v);
    return dx < 0 && dy < 0 ? Math.max(dx, dy) : Math.hypot(Math.max(0, dx), Math.max(0, dy));
  }
  function segmentBox(a, b, box) {
    const da = rectDistance(a, box),
      db = rectDistance(b, box);
    if (da <= 0 || db <= 0) return 0;
    const [x, y, u, v] = box;
    const corners = [
      [x, y],
      [u, y],
      [u, v],
      [x, v],
    ];
    let result = Math.min(da, db);
    for (let i = 0; i < 4; i++)
      result = Math.min(result, segments(a, b, corners[i], corners[(i + 1) % 4]));
    return result;
  }
  function primitive(m, offset = 0) {
    const [x, y] = m.a;
    if (m.shape === "R") {
      const w = m.w / 2 + offset,
        h = m.h / 2 + offset;
      check(w > 0 && h > 0, "矩形宽度小于边界复核要求。");
      return { box: [x - w, y - h, x + w, y + h], rect: true };
    }
    let a = m.a,
      b = m.b;
    if (m.shape === "O") {
      const dx = Math.max(0, m.w - m.h) / 2,
        dy = Math.max(0, m.h - m.w) / 2;
      a = [x - dx, y - dy];
      b = [x + dx, y + dy];
    }
    const r = Math.min(m.w, m.h) / 2 + offset;
    check(r > 0, "铜图宽度小于边界复核要求。");
    const box = [
      Math.min(a[0], b[0]) - r,
      Math.min(a[1], b[1]) - r,
      Math.max(a[0], b[0]) + r,
      Math.max(a[1], b[1]) + r,
    ];
    return { box, a, b, r, rect: false };
  }
  const clearance = (s, p) => (s.rect ? -rectDistance(p, s.box) : s.r - pointDistance(p, s.a, s.b));
  function intersects(s, t, guard = 0) {
    const [x, y, u, v] = s.box,
      [xx, yy, uu, vv] = t.box;
    if (x > uu + guard || xx > u + guard || y > vv + guard || yy > v + guard) return false;
    if (s.rect && t.rect) return true;
    if (s.rect) return segmentBox(t.a, t.b, s.box) <= t.r + guard;
    if (t.rect) return segmentBox(s.a, s.b, t.box) <= s.r + guard;
    return segments(s.a, s.b, t.a, t.b) <= s.r + t.r + guard;
  }
  class Groups {
    constructor(n) {
      this.parent = Array.from({ length: n }, (_, i) => i);
    }
    get(i) {
      while (i !== this.parent[i]) {
        this.parent[i] = this.parent[this.parent[i]];
        i = this.parent[i];
      }
      return i;
    }
    join(i, j) {
      const a = this.get(i),
        b = this.get(j);
      if (a !== b) this.parent[Math.max(a, b)] = Math.min(a, b);
    }
  }
  function register(art, objects, inner, outer) {
    const pins = [],
      bridges = [],
      used = new Set(),
      checked = new Set();
    const holes = art.holes.map((h, i) => ({ ...h, centre: mid(h.a, h.b), id: i }));
    const disks = holes.map((h) => primitive(h));
    const [x, y, u, v] = art.outline;
    const pads = objects.filter((m) => m.group === "Pad");
    const viaPads = objects.filter((m) => m.group === "Via");
    for (const { box } of outer)
      check(
        box[0] >= x && box[1] >= y && box[2] <= u && box[3] <= v,
        "存在铜图接近或越过板框，不能排除铣切影响。",
      );
    for (let i = 0; i < holes.length; i++)
      for (let j = 0; j < i; j++) {
        const a = disks[i],
          b = disks[j];
        check(segments(a.a, a.b, b.a, b.b) > a.r + b.r + 0.1, "钻孔重叠或间距不足以独立检查孔环。");
      }
    function mark(list, side, xy) {
      const o = unique(
        list,
        (m) => m.face === side && near(xy, m.a),
        "无法在相应板面唯一对齐飞针、焊盘或过孔。请检查导出设置和孔位。",
      );
      check(!used.has(o.id), "一个铜面焊盘对应了多个端点。");
      used.add(o.id);
      return o;
    }
    function bridge(h, top, bottom, via) {
      check(!checked.has(h.id), "同一钻孔对应多个端点。");
      // A slot is the convex hull of its two end discs. Both discs,
      // plus 40 um of surrounding copper, must fit in ONE flash on each face.
      for (const m of [top, bottom]) {
        const shape = inner[m.id];
        for (const p of [h.a, h.b]) {
          check(
            clearance(shape, p) >= h.w / 2 + 0.04,
            "孔环不足或孔位偏移。无法在收缩后的两面铜区内确认完整孔环。",
          );
        }
      }
      checked.add(h.id);
      bridges.push({ top: top.id, bottom: bottom.id, hole: h.id, via });
    }
    for (const pin of art.pins) {
      const layer = pin.kind === "DIP" ? [1, 2] : [pin.face];
      const contact = layer.map((side) => mark(pads, side, pin.xy));
      for (const o of contact) {
        check(
          o.shape === pin.shape && Math.abs(o.w - pin.w) <= REG && Math.abs(o.h - pin.h) <= REG,
          "有焊盘的形状或尺寸和飞针表不一致。",
        );
      }
      let hole = null;
      if (pin.kind === "DIP") {
        const h = unique(
          holes,
          (o) =>
            near(o.centre, pin.xy) &&
            Math.abs(o.w - pin.bore) <= REG &&
            Math.abs(o.w + len(o.a, o.b) - pin.span) <= REG,
          "通孔焊盘和钻孔位置、孔宽或总长度不匹配。",
        );
        bridge(h, contact[0], contact[1], false);
        hole = h.id;
      } else {
        check(
          clearance(inner[contact[0].id], pin.xy) > EPS &&
            disks.every((d) => clearance(d, pin.xy) < -EPS),
          "贴片焊盘中心落在钻孔内或接近铜区边缘。",
        );
      }
      pins.push({ ...pin, object: contact[0].id, hole });
    }
    const remaining = holes.filter((h) => !checked.has(h.id));
    if (art.hasViaList)
      check(art.vias.length === remaining.length, "过孔分表与完整钻孔表的数量不一致。");
    const viaRows = new Set();
    for (const h of remaining) {
      check(len(h.a, h.b) === 0, "没有焊盘对应的金属化槽孔。");
      if (art.hasViaList) {
        const row = unique(
          art.vias,
          (o) => len(o.a, h.a) === 0 && o.w === h.w,
          "过孔分表的坐标或孔径与完整钻孔表不符。",
        );
        check(!viaRows.has(row), "过孔分表重复引用。");
        viaRows.add(row);
      }
      bridge(h, mark(viaPads, 1, h.a), mark(viaPads, 2, h.a), true);
    }
    check(
      used.size === pads.length + viaPads.length,
      "存在未登记的焊盘或过孔。核对钻孔表与飞针表，不能缩减端点继续。",
    );
    return { pins, bridges };
  }
  function group(pins, label) {
    const assigned = new Map();
    return pins.map((pin) => {
      const value = label(pin);
      if (!assigned.has(value)) assigned.set(value, assigned.size);
      return assigned.get(value);
    });
  }
  function solve(art, { includeViaGroups = false } = {}) {
    const objects = [];
    for (const [side, marks] of art.layers.entries())
      for (const m of marks) objects.push({ ...m, id: objects.length, face: side + 1 });
    const n = objects.length;
    const inner = objects.map((m) => primitive(m, -EPS)),
      outer = objects.map((m) => primitive(m, EPS));
    const { pins, bridges } = register(art, objects, inner, outer);
    const solid = new Groups(n),
      possible = new Groups(n);
    const graph = objects.map(() => []);
    const link = (a, b, hole = null) => {
      graph[a].push([b, hole]);
      graph[b].push([a, hole]);
      solid.join(a, b);
      possible.join(a, b);
    };
    for (const { top, bottom, hole } of bridges) link(top, bottom, hole);
    const queue = objects.map((o) => o.id).sort((i, j) => outer[i].box[0] - outer[j].box[0]);
    let compared = 0,
      fragile = 0;
    for (let i = 0; i < n; i++) {
      const a = queue[i];
      for (let j = i + 1; j < n; j++) {
        const b = queue[j];
        if (outer[b].box[0] > outer[a].box[2] + 1e-8) break;
        if (
          objects[a].face !== objects[b].face ||
          outer[b].box[1] > outer[a].box[3] + 1e-8 ||
          outer[a].box[1] > outer[b].box[3] + 1e-8
        )
          continue;
        check(++compared <= CAP, "候选相交过多。请用本机命令行或人工复核。");
        if (intersects(inner[a], inner[b], -1e-8)) link(a, b);
        else if (intersects(outer[a], outer[b], 1e-8)) {
          possible.join(a, b);
          fragile++;
        }
      }
    }
    const narrow = group(pins, (p) => solid.get(p.object)),
      wide = group(pins, (p) => possible.get(p.object));
    if (!narrow.every((v, i) => v === wide[i]))
      throw new UncertainEnvelope(
        "铜边内缩与外扩 5 µm 时分组不一致，可能存在狭缝或相切。请复查原图。",
      );
    if (includeViaGroups && fragile) {
      // IPC identifies vias as well as pins. Agreement on pins alone cannot
      // rule out a marginal connection to an otherwise isolated barrel.
      const points = pins.concat(bridges.filter((b) => b.via).map((b) => ({ object: b.top })));
      const a = group(points, (p) => solid.get(p.object));
      const b = group(points, (p) => possible.get(p.object));
      if (a.some((v, i) => v !== b[i]))
        throw new UncertainEnvelope("过孔与铜区的关系在 ±5 µm 下变化，无法核对 IPC 过孔分组。");
    }
    return {
      objects,
      pins,
      bridges,
      holes: art.holes,
      outline: art.outline,
      version: art.version,
      fly: art.fly,
      repeats: art.repeats,
      fileCount: art.fileCount,
      digests: art.digests,
      classes: narrow,
      declared: group(pins, (p) => p.net),
      graph,
      fragile,
      compared,
      roots: objects.map((o) => solid.get(o.id)),
      hasViaList: art.hasViaList,
    };
  }
  function path(board, a, b) {
    const root = board.pins[a].object,
      target = board.pins[b].object;
    if (board.roots[root] !== board.roots[target]) return null;
    const parent = new Map([[root, null]]),
      queue = [root];
    for (let i = 0; i < queue.length && !parent.has(target); i++) {
      const v = queue[i];
      for (const [w, hole] of board.graph[v]) {
        if (parent.has(w)) continue;
        parent.set(w, [v, hole]);
        queue.push(w);
      }
    }
    check(parent.has(target), "铜区连接证据不完整。");
    const objects = [target],
      holes = [];
    while (objects.at(-1) !== root) {
      const [id, hole] = parent.get(objects.at(-1));
      objects.push(id);
      if (hole !== null) holes.push(hole);
    }
    return { objects: objects.reverse(), holes: holes.reverse() };
  }
  return { EPS, REG, primitive, clearance, intersects, solve, path, isUncertain };
})();
if (typeof module !== "undefined" && module.exports) module.exports = FabGeometry;
