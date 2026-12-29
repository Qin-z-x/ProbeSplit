/* Same-face separations in the registered positive copper of an internally
   consistent ZIP. Ranking only. This does not test a bare board or certify DRC. */
const FabGap = (() => {
  "use strict";
  const G = typeof module === "undefined" ? FabGeometry : require("./fab-geometry.js");
  const MAX_NETS = 128;
  const WIDTH = 0.06; // synthetic local stress case, not a production parameter
  const tiny = 1e-10;
  const types = ["all", "pads"];
  const lex = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
  const clamp = (x, a, b) => Math.max(a, Math.min(x, b));
  const distance = ([x, y], [u, v]) => Math.hypot(x - u, y - v);
  function assert(ok, msg) {
    if (!ok) throw Error(msg);
  }
  function project([x, y], a, b) {
    const vx = b[0] - a[0],
      vy = b[1] - a[1],
      norm = vx * vx + vy * vy;
    if (!norm) return a;
    const k = clamp(((x - a[0]) * vx + (y - a[1]) * vy) / norm, 0, 1);
    return [a[0] + k * vx, a[1] + k * vy];
  }
  function axis(x, u, t, w) {
    if (u < t) return [u, t];
    if (w < x) return [x, w];
    const middle = (Math.max(x, t) + Math.min(u, w)) / 2;
    return [middle, middle];
  }
  function boxPair([x, y, u, v], [s, t, w, z]) {
    const [a, b] = axis(x, u, s, w),
      [c, d] = axis(y, v, t, z);
    return [
      [a, c],
      [b, d],
    ];
  }
  function skeleton(s) {
    if (!s.rect) return [[s.a, s.b]];
    const [x, y, u, v] = s.box;
    const a = [x, y],
      b = [u, y],
      c = [u, v],
      d = [x, v];
    return [
      [a, b],
      [b, c],
      [c, d],
      [d, a],
    ];
  }
  function nearestAxes(s, t) {
    if (s.rect && t.rect) return boxPair(s.box, t.box);
    let best = Infinity,
      ends;
    // For disjoint segments a minimum includes at least one endpoint.
    // In a parallel tie a midpoint of two closest pairs is equally close.
    function take(p, q) {
      const d = distance(p, q);
      if (d + tiny < best) {
        best = d;
        ends = [p, q];
      } else if (Math.abs(d - best) < tiny && distance(ends[0], p) > tiny) {
        const mid = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
        ends = [mid(ends[0], p), mid(ends[1], q)];
      }
    }
    const right = skeleton(t);
    for (const [a, b] of skeleton(s))
      for (const [c, d] of right) {
        take(a, project(a, c, d));
        take(b, project(b, c, d));
        take(project(c, a, b), c);
        take(project(d, a, b), d);
      }
    return ends;
  }
  function nearest(s, t) {
    assert(!G.intersects(s, t), "异网正片已经相交，不能按间距排序。");
    const [a, b] = nearestAxes(s, t);
    const len = distance(a, b),
      r = s.r || 0,
      h = t.r || 0;
    const gap = len - r - h;
    assert(Number.isFinite(gap) && gap > tiny, "无法稳定确定异网间距。");
    const direction = (u, v, k) => [
      u[0] + ((v[0] - u[0]) * k) / len,
      u[1] + ((v[1] - u[1]) * k) / len,
    ];
    return { distance: gap, p: direction(a, b, r), q: direction(b, a, h) };
  }
  function separationBounds([x, y, u, v], [s, t, w, z]) {
    return Math.max(0, x - w, s - u, y - z, t - v);
  }
  function pair(board, shapes, left, right) {
    let all = null,
      pads = null;
    const { objects } = board;
    for (const i of left)
      for (const j of right) {
        const a = objects[i],
          b = objects[j];
        if (a.face !== b.face) continue;
        const pad = a.group === "Pad" && b.group === "Pad";
        const la = shapes[i],
          lb = shapes[j];
        const min = separationBounds(la.box, lb.box);
        if (all && min >= all.distance && (!pad || (pads && min >= pads.distance))) continue;
        const found = { ...nearest(la, lb), face: a.face, marks: [i, j] };
        if (!all || found.distance + tiny < all.distance) all = found;
        if (pad && (!pads || found.distance + tiny < pads.distance)) pads = found;
      }
    return { all, pads };
  }
  function clusters(board) {
    assert(!board.fly, "待查包有飞线提示，请先核对通断或换一份可信原版。");
    const byRoot = new Map(),
      byName = new Map();
    for (const [i, pin] of board.pins.entries()) {
      const root = board.roots[pin.object],
        name = pin.net;
      const g = byName.get(name);
      assert(
        (!g || g.root === root) && (!byRoot.has(root) || byRoot.get(root) === name),
        "待查包内的飞针分组与铜图不符，请先检查通断，或单独打开可信原版。",
      );
      byRoot.set(root, name);
      if (!g) byName.set(name, { name, root, pins: [i], metal: [] });
      else g.pins.push(i);
    }
    assert(byName.size >= 2, "当前只有一个网络，无法比较异网铜区。");
    assert(byName.size <= MAX_NETS, "间距视图限 128 个网络，通断核对不受此限制。");
    for (const obj of board.objects) {
      const group = byName.get(byRoot.get(board.roots[obj.id]));
      assert(group, "有正片铜区无法稳定归到任何端点，请检查孤立铜或很窄的连接。");
      group.metal.push(obj.id);
    }
    return [...byName.values()].sort((a, b) => lex(a.name, b.name));
  }
  function available(board) {
    try {
      clusters(board);
      return "";
    } catch (e) {
      return e.message;
    }
  }
  function measure(board) {
    const nets = clusters(board);
    const shapes = board.objects.map((m) => G.primitive(m));
    const rows = [];
    for (let a = 0; a < nets.length; a++)
      for (let b = a + 1; b < nets.length; b++) {
        const result = pair(board, shapes, nets[a].metal, nets[b].metal);
        rows.push({ id: rows.length, a, b, ...result });
      }
    return { nets, rows };
  }
  const microns = (d) => Math.floor(d * 1000 + 0.5 + 1e-8);
  function ranked(plan, kind) {
    assert(types.includes(kind), "未识别的距离口径。");
    const rows = plan.rows.filter((r) => r[kind]);
    return rows.sort(
      (l, r) => microns(l[kind].distance) - microns(r[kind].distance) || l.id - r.id,
    );
  }
  function summarize(plan, limit, kind = "all") {
    assert(
      Number.isSafeInteger(limit) && limit >= 0 && limit <= 1000000,
      "请输入 0–1,000,000 的整数微米数。",
    );
    const sorted = ranked(plan, kind),
      other = ranked(plan, kind === "all" ? "pads" : "all");
    const inside = sorted.filter((r) => microns(r[kind].distance) <= limit);
    const firstOutside = sorted[inside.length] || plan.rows.find((r) => !r[kind]) || null;
    const k = Math.min(5, sorted.length, other.length);
    const head = new Set(sorted.slice(0, k).map((r) => r.id));
    return {
      kind,
      limit,
      k,
      sorted,
      inside,
      firstOutside,
      shared: other.slice(0, k).filter((row) => head.has(row.id)).length,
      noFace: plan.rows.length - sorted.length,
      outside: plan.rows.length - inside.length,
    };
  }
  function merged(plan, report, row) {
    assert(plan.rows[row.id] === row, "没有选中网络对。");
    const [a, b] = [plan.nets[row.a], plan.nets[row.b]];
    // In this explicitly declared thought experiment every original group
    // stays intact, and just the two selected groups become one.
    return {
      detected: report.inside.some((item) => item.id === row.id),
      different: a.pins.length * b.pins.length,
      original: plan.nets.length,
      after: plan.nets.length - 1,
    };
  }
  function bridge(board, plan, row) {
    return stroke(board, plan, row, "all", WIDTH);
  }
  function stroke(board, plan, row, kind, width) {
    assert(types.includes(kind) && [0.04, WIDTH, 0.12].includes(width), "未定义的对照条件。");
    assert(plan.rows[row.id] === row && row[kind], "这两网没有同面铜区，不能构造直线。");
    assert(board.objects.length < 2048, "再加一段会超过 2,048 个图元，本次不模拟。");
    // Keep the source graph unchanged. On a new list of marks, run the entire
    // registration and both copper envelopes again, including any third net.
    const layers = [1, 2].map((face) => board.objects.filter((o) => o.face === face));
    const s = row[kind];
    layers[s.face - 1].push({ group: "Track", shape: "L", a: s.p, b: s.q, w: width, h: width });
    const art = {
      ...board,
      layers,
      vias: board.bridges.filter((x) => x.via).map((x) => board.holes[x.hole]),
    };
    const after = G.solve(art);
    const group = plan.nets.map((n) => after.classes[n.pins[0]]);
    assert(group[row.a] === group[row.b], "没有观察到预期的跨网连接，不能确认模拟结果。");
    const touched = group.map((n, i) => (n === group[row.a] ? i : null)).filter((i) => i !== null);
    assert(new Set(group).size === plan.nets.length - touched.length + 1, "出现多组不相关变化。");
    const affected = plan.rows.filter((pair) => group[pair.a] === group[pair.b]);
    const different = affected.reduce(
      (sum, v) => sum + plan.nets[v.a].pins.length * plan.nets[v.b].pins.length,
      0,
    );
    return { width, id: row.id, touched, different, affected: affected.map((v) => v.id) };
  }
  function visibility(report, test) {
    const ids = new Set(test.affected);
    return report.inside.filter((row) => ids.has(row.id)).map((row) => row.id);
  }
  function firstVisible(plan, report, test) {
    const distances = test.affected.map((id) => plan.rows[id][report.kind]).filter(Boolean);
    return distances.length ? Math.min(...distances.map((s) => microns(s.distance))) : null;
  }
  function documentFor(board, plan, report, trial = null) {
    function point(p) {
      return p.map((n) => Number(n.toFixed(7)));
    }
    function info(v) {
      if (!v) return null;
      return {
        layer: v.face,
        rounded_um: microns(v.distance),
        distance_mm: Number(v.distance.toFixed(8)),
        from_mm: point(v.p),
        to_mm: point(v.q),
        features: v.marks.map((i) => board.objects[i].group),
      };
    }
    const order = new Map(report.sorted.map((r, i) => [r.id, i + 1]));
    const result = {
      schema: "probesplit.net-gap/1",
      physical_test: false,
      source: "target_artwork",
      crc32: board.digests,
      unit: "mm",
      top_view: true,
      net_count: plan.nets.length,
      meaning: "只按同层几何距离提供排查线索，未验证阻焊、可落针区、遮挡、绝缘与工艺合格性。",
      filter: report.kind,
      max_rounded_um: report.limit,
      inside: report.inside.length,
      omitted: report.outside,
      no_same_face: report.noFace,
      pairs: plan.rows.map((r) => ({
        index: r.id,
        rank: order.get(r.id) ?? null,
        from: plan.nets[r.a].name,
        to: plan.nets[r.b].name,
        in_window: !!r[report.kind] && microns(r[report.kind].distance) <= report.limit,
        all: info(r.all),
        pads: info(r.pads),
      })),
    };
    if (trial) {
      result.synthetic = {
        method: "added_uniform_stroke_on_copy",
        source_pair: trial.id,
        from_filter: "all",
        width_mm: trial.width,
        changed_pin_pairs: trial.different,
        joined: trial.touched.map((i) => plan.nets[i].name),
        affected_pairs: trial.affected,
        inside_pairs: visibility(report, trial),
        first_visible_um: firstVisible(plan, report, trial),
      };
    }
    return result;
  }
  return {
    MAX_NETS,
    WIDTH,
    nearest,
    measure,
    available,
    microns,
    ranked,
    summarize,
    merged,
    bridge,
    stroke,
    visibility,
    firstVisible,
    documentFor,
  };
})();
if (typeof module !== "undefined" && module.exports) module.exports = FabGap;
