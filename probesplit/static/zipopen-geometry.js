/* Single-open models built from a verified two-layer export, in mm.
   No generic Gerber interpretation: the same registration, permitted shapes
   and perturbation as the fabrication inspector are prerequisites. */
const ZipOpenGeometry = (() => {
  "use strict";
  const G = typeof module === "undefined" ? FabGeometry : require("./fab-geometry.js");
  const GAP = 0.12;
  const EPS = G.EPS;
  const SEAM = 0.01;
  const casesLimit = 384;
  const vcmp = (a, b) => a[0] - b[0] || a[1] - b[1];
  const lex = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
  function ensure(ok, msg) {
    if (!ok) throw Error(msg);
  }
  function catalog(board) {
    ensure(!board.fly, "原版有飞线提示。请先修复或换一份已确认的原版。");
    const nets = new Map(),
      roots = new Map();
    for (const [i, p] of board.pins.entries()) {
      const root = board.roots[p.object];
      const g = nets.get(p.net);
      ensure(
        (!g || g.root === root) && (!roots.has(root) || roots.get(root) === p.net),
        "飞针表与实际铜区的端点分组不一致。请先核对原版，不能在已经开路或短接的图上继续。",
      );
      if (!g) nets.set(p.net, { name: p.net, root, pins: [], metal: [] });
      nets.get(p.net).pins.push(i);
      roots.set(root, p.net);
    }
    for (const m of board.objects) {
      const g = nets.get(roots.get(board.roots[m.id]));
      ensure(g, "存在不能归到已知端点的铜区。请复查基线文件。");
      g.metal.push(m.id);
    }
    const results = [...nets.values()].sort((a, b) => lex(a.name, b.name));
    for (const g of results) {
      const n = g.pins.length;
      if (n < 2) g.stop = "不足两个端点";
      else if (n > 32) g.stop = "超过本页每网 32 个端点的上限";
      else if (g.metal.length > 512) g.stop = "超过本页每网 512 个铜图元的上限";
      else if (!g.metal.some((i) => board.objects[i].group !== "Pad"))
        g.stop = "没有可设置单开路的走线或过孔";
      else g.stop = "";
    }
    return results;
  }
  // Merge only overlapping centre segments in the same Gerber grid line.
  // Use the exact 4.5 coordinates even where products exceed 2^53.
  function lane(t) {
    const [x, y] = t.a.map((v) => Math.round(v * 100000));
    const [u, v] = t.b.map((q) => Math.round(q * 100000));
    let dx = u - x,
      dy = v - y;
    let a = Math.abs(dx),
      b = Math.abs(dy);
    while (b) [a, b] = [b, a % b];
    ensure(a > 0, "走线长度小于导出网格。");
    dx /= a;
    dy /= a;
    const cross = BigInt(x) * BigInt(dy) - BigInt(y) * BigInt(dx);
    return [t.face, t.w, dx, dy, cross].join(",");
  }
  function normalize(tracks) {
    const lanes = new Map();
    for (const m of tracks) {
      ensure(m.group === "Track" && m.shape === "L" && m.w === m.h, "仅支持圆头直线。");
      const t = { face: m.face, w: m.w, h: m.w, group: m.group, shape: m.shape, sources: [m.id] };
      [t.a, t.b] = vcmp(m.a, m.b) < 0 ? [m.a, m.b] : [m.b, m.a];
      const key = lane(t);
      if (!lanes.has(key)) lanes.set(key, []);
      lanes.get(key).push(t);
    }
    const order = (a, b) => a.face - b.face || vcmp(a.a, b.a) || vcmp(a.b, b.b) || a.w - b.w;
    const result = [];
    for (const seq of lanes.values()) {
      let last;
      for (const t of seq.sort(order)) {
        if (last && vcmp(t.a, last.b) <= 0) {
          last.sources.push(...t.sources);
          if (vcmp(t.b, last.b) > 0) last.b = t.b;
        } else {
          last = t;
          result.push(last);
        }
      }
    }
    return result.sort(order);
  }
  function frame(t) {
    const [x, y] = t.a,
      dx = t.b[0] - x,
      dy = t.b[1] - y;
    const length = Math.hypot(dx, dy);
    ensure(length > 0, "走线端点重合。");
    const ux = dx / length,
      uy = dy / length;
    return {
      length,
      point: (q) => [x + q * ux, y + q * uy],
      local: ([a, b]) => [(a - x) * ux + (b - y) * uy, (b - y) * ux - (a - x) * uy],
    };
  }
  // Project the part of one neighbour within the track's infinite strip onto
  // the track axis. A capsule is a rectangle and its two round caps. Intersect
  // each edge with both strip boundaries; include vertices and circular arcs.
  function contact(axis, half, shape) {
    let low = Infinity,
      high = -Infinity;
    function accept(x) {
      low = Math.min(low, x);
      high = Math.max(high, x);
    }
    function polygon(vertices) {
      for (const [i, [x, y]] of vertices.entries()) {
        const [u, v] = vertices[(i + 1) % vertices.length];
        if (Math.abs(y) <= half) accept(x);
        if (y === v) continue;
        for (const h of [-half, half]) {
          const ratio = (h - y) / (v - y);
          if (ratio >= 0 && ratio <= 1) accept(x + ratio * (u - x));
        }
      }
    }
    if (shape.rect) {
      const [a, b, c, d] = shape.box;
      polygon(
        [
          [a, b],
          [a, d],
          [c, d],
          [c, b],
        ].map(axis.local),
      );
    } else {
      const a = axis.local(shape.a),
        b = axis.local(shape.b),
        r = shape.r;
      for (const [x, y] of [a, b]) {
        const dy = Math.max(0, Math.abs(y) - half);
        if (dy <= r) {
          const dx = Math.sqrt(Math.max(0, r * r - dy * dy));
          accept(x - dx);
          accept(x + dx);
        }
      }
      const dx = b[0] - a[0],
        dy = b[1] - a[1],
        len = Math.hypot(dx, dy);
      if (len > 0) {
        const offset = ([x, y], sign) => [x - (sign * dy * r) / len, y + (sign * dx * r) / len];
        polygon([offset(a, 1), offset(a, -1), offset(b, -1), offset(b, 1)]);
      }
    }
    return low <= high ? [low, high] : null;
  }
  function windows(track, blockers) {
    const axis = frame(track);
    const start = GAP / 2 + EPS,
      end = axis.length - start;
    if (end - start < SEAM) return { cuts: [], reason: "short" };
    const forbidden = [];
    for (const shape of blockers) {
      // The outer edge is displaced by EPS. No neighbour may touch the
      // entire rectangular tear plus the small guard along either edge.
      const range = contact(axis, track.w / 2 + EPS + 1e-7, shape);
      if (range && range[0] <= end + start && range[1] >= 0)
        forbidden.push([range[0] - start, range[1] + start]);
    }
    const slots = [];
    let at = start;
    for (const [a, b] of forbidden.sort((u, v) => u[0] - v[0])) {
      if (Math.min(end, a) - at >= SEAM) slots.push([at, Math.min(end, a)]);
      at = Math.max(at, b);
    }
    if (end - at >= SEAM) slots.push([at, end]);
    const cuts = slots.map(([l, h]) => {
      const centre = (l + h) / 2;
      return {
        at: axis.point(centre),
        left: axis.point(centre - GAP / 2),
        right: axis.point(centre + GAP / 2),
        run: [axis.point(l), axis.point(h)],
      };
    });
    return { cuts, reason: cuts.length ? "" : "near" };
  }
  function topology(board, net) {
    const original = net.metal.map((i) => board.objects[i]);
    const tracks = original.filter((m) => m.group === "Track");
    const flashes = original.filter((m) => m.group !== "Track");
    const normalized = normalize(tracks);
    const marks = flashes.concat(normalized);
    const local = new Map(flashes.map((m, i) => [m.id, i]));
    const pins = net.pins.map((i) => local.get(board.pins[i].object));
    const bridges = board.bridges
      .filter((b) => local.has(b.top) || local.has(b.bottom))
      .map((b) => {
        ensure(local.has(b.top) && local.has(b.bottom), "过孔没有完整的跨层连接。");
        return { ...b, top: local.get(b.top), bottom: local.get(b.bottom) };
      });
    ensure(pins.every(Number.isInteger), "端点没有唯一铜区。");
    const shapes = [-EPS, EPS].map((offset) => marks.map((m) => G.primitive(m, offset)));
    const edges = [];
    for (let i = 0; i < marks.length; i++)
      for (let j = 0; j < i; j++) {
        if (marks[i].face !== marks[j].face) continue;
        const narrow = G.intersects(shapes[0][i], shapes[0][j], -1e-8);
        if (narrow || G.intersects(shapes[1][i], shapes[1][j], 1e-8)) {
          edges.push([i, j, narrow]);
          ensure(edges.length <= 16000, "同网重叠过多，未建立开路表。");
        }
      }
    return { pins, marks, bridges, shapes, edges, raw: tracks.length, merged: normalized.length };
  }
  function partition(graph, cut, wide) {
    const { marks, pins, bridges, edges, shapes } = graph;
    const extra = marks.length;
    const parent = Int32Array.from({ length: extra + 1 }, (_, k) => k);
    const root = (x) => {
      while (parent[x] !== x) {
        parent[x] = parent[parent[x]];
        x = parent[x];
      }
      return x;
    };
    const join = (x, y) => {
      parent[root(x)] = root(y);
    };
    const skip = cut?.type === "via" ? cut.hole : -1;
    for (const b of bridges) if (b.hole !== skip) join(b.top, b.bottom);
    const target = cut?.type === "track" ? cut.mark : -1;
    let anchor;
    if (target !== -1) {
      const m = marks[target],
        axis = frame(m),
        centre = axis.local(cut.at)[0];
      anchor = (i) => {
        // A convex neighbour of the unsplit capsule lies wholly on one side
        // of a verified clear window, including contacts on the round ends.
        const range = contact(axis, m.w / 2 + EPS + 1e-7, shapes[1][i]);
        ensure(range, "走线接触范围不稳定。");
        const left = range[1] < centre - GAP / 2,
          right = range[0] > centre + GAP / 2;
        ensure(left !== right, "缺口经过其他铜区，不能独立模拟。");
        return left ? target : extra;
      };
    }
    for (const [a, b, solid] of edges) {
      if (!solid && !wide) continue;
      if (a === target) join(anchor(b), b);
      else if (b === target) join(a, anchor(a));
      else join(a, b);
    }
    const first = root(pins[0]),
      labels = pins.map(root);
    ensure(new Set(labels).size <= 2, "单处缺口产生了超过两个端点组。");
    return labels.map((i) => (i === first ? "0" : "1")).join("");
  }
  function model(board, name) {
    const g = catalog(board).find((v) => v.name === name);
    ensure(g, "请在飞针表中选择一个网络。");
    ensure(!g.stop, g.stop);
    const graph = topology(board, g);
    const { pins, marks, bridges, shapes } = graph;
    const candidates = [],
      excluded = [];
    let tracks = 0,
      via = 0;
    const number = (i) => String(i).padStart(2, "0");
    function simulate(site) {
      ensure(candidates.length <= casesLimit, "代表位置超过 384 个，本次停止。");
      const narrow = partition(graph, site, false),
        wide = partition(graph, site, true);
      ensure(narrow === wide, "模拟开路后，铜边内缩和外扩的端点分组不同。请复查几何。");
      candidates.push({ ...site, bits: narrow });
    }
    simulate({ key: "OK", type: "unchanged" });
    ensure(candidates[0].bits === "0".repeat(pins.length), "原版端点没有全部接通。");
    for (const [mark, m] of marks.entries()) {
      if (m.group !== "Track") continue;
      const blockers = shapes[1].filter((s, k) => k !== mark && marks[k].face === m.face);
      const { cuts, reason } = windows(m, blockers);
      const info = { face: m.face, w: m.w, a: m.a, b: m.b, sources: m.sources };
      if (reason) excluded.push({ ...info, reason });
      for (const cut of cuts)
        simulate({ key: "T" + number(++tracks), type: "track", mark, ...info, ...cut });
    }
    for (const link of bridges
      .filter((b) => b.via)
      .sort((a, b) => vcmp(board.holes[a.hole].a, board.holes[b.hole].a))) {
      const h = board.holes[link.hole];
      simulate({ key: "V" + number(++via), type: "via", hole: link.hole, at: h.a, bore: h.w });
    }
    ensure(candidates.length > 1, "没有可独立模拟的走线截面或过孔，不能只保留原图来判定正常。");
    const terminals = g.pins.map((i) => board.pins[i].label);
    const tests = [],
      indices = [];
    for (let i = 0; i < terminals.length; i++)
      for (let j = i + 1; j < terminals.length; j++) {
        tests.push([terminals[i], terminals[j]]);
        indices.push([i, j]);
      }
    const signature = Object.fromEntries(
      candidates.map((s) => [
        s.key,
        indices.map(([i, j]) => (s.bits[i] === s.bits[j] ? "1" : "0")).join(""),
      ]),
    );
    const matrix = { terminals, tests, hypotheses: candidates.map((s) => s.key), signature };
    return {
      net: name,
      pins: g.pins,
      metal: g.metal,
      gap: GAP,
      tracks,
      via,
      raw: graph.raw,
      merged: graph.merged,
      excluded,
      candidates,
      matrix,
    };
  }
  // Restrict the comparison to the isolated part of a trace centreline.
  // This does not infer that an unknown physical crack has this position.
  function lostAlong(board, site, grow = 0) {
    ensure(
      site.type === "track" && [0, EPS, -EPS].includes(grow),
      "需要一段直线和明确的边界条件。",
    );
    const axis = frame({ a: site.run[0], b: site.run[1] });
    function cover(marks, delta) {
      const intervals = [];
      for (const m of marks) {
        const hit = contact(axis, 0, G.primitive(m, delta));
        if (!hit) continue;
        const a = Math.max(0, hit[0]),
          b = Math.min(axis.length, hit[1]);
        if (b > a + 1e-8) intervals.push([a, b]);
      }
      return intervals;
    }
    function invert(intervals) {
      const result = [];
      let t = 0;
      for (const [a, b] of intervals.sort((u, v) => u[0] - v[0])) {
        if (a > t + 1e-8) result.push([t, a]);
        t = Math.max(b, t);
      }
      if (axis.length > t + 1e-8) result.push([t, axis.length]);
      return result;
    }
    const absent = invert(
      cover(
        board.objects.filter((m) => m.face === site.face),
        grow,
      ),
    );
    const holes = cover(board.holes, -grow);
    return invert(invert(absent.concat(holes))).map(([a, b]) => ({
      a: axis.point(a),
      b: axis.point(b),
      middle: axis.point((a + b) / 2),
      length: b - a,
    }));
  }
  function atPoint(board, site) {
    ensure(site.type === "track", "需要一段直线。");
    const state = (grow) => {
      const inCopper = board.objects.some(
        (m) => m.face === site.face && G.clearance(G.primitive(m, grow), site.at) > 0,
      );
      return inCopper && !board.holes.some((m) => G.clearance(G.primitive(m, -grow), site.at) >= 0);
    };
    return state(-EPS) ? "present" : state(EPS) ? "uncertain" : "absent";
  }
  return { GAP, catalog, model, normalize, windows, lostAlong, atPoint };
})();
if (typeof module !== "undefined" && module.exports) module.exports = ZipOpenGeometry;
