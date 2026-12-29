/* Compare pin equivalence, not group numbers. Geometry-only differences
   need an actual point on one union and away from the other and both drills. */
const FabCompare = (() => {
  "use strict";
  const G = typeof module === "undefined" ? FabGeometry : require("./fab-geometry.js");
  const Z = typeof module === "undefined" ? FabZip : require("./fab-zip.js");
  const A = typeof module === "undefined" ? FabInput : require("./fab-parse.js");
  function check(ok, msg) {
    if (!ok) throw Error(msg);
  }
  const distance = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
  const unique = (items) => new Set(items).size;
  const format = (x) => Math.round(x * 1e6) / 1e6;
  const MAX_EXAMPLES = 48;
  function pairs(pins, expected, actual, include = true) {
    const different = { open: [], short: [] };
    let opens = 0,
      shorts = 0,
      original = 0,
      current = 0;
    function order(a, b) {
      return a[0] - b[0] || a[1] - b[1] || a[2] - b[2] || a[3] - b[3];
    }
    for (let i = 0; i < pins.length; i++)
      for (let j = i + 1; j < pins.length; j++) {
        const before = expected[i] === expected[j];
        const after = actual[i] === actual[j];
        if (before) original++;
        if (after) current++;
        if (before === after) continue;
        if (before) opens++;
        else shorts++;
        if (!include) continue;
        const row = different[before ? "open" : "short"];
        const priority = [
          Number(pins[i].face !== pins[j].face),
          format(distance(pins[i].xy, pins[j].xy)),
          i,
          j,
        ];
        if (row.length < MAX_EXAMPLES || order(priority, row.at(-1)) < 0) {
          row.push(priority);
          row.sort(order);
          if (row.length > MAX_EXAMPLES) row.pop();
        }
      }
    const list = (xs) => xs.map((v) => v.slice(2));
    return {
      pairs: (pins.length * (pins.length - 1)) / 2,
      declaredGroups: unique(expected),
      actualGroups: unique(actual),
      declaredClosed: original,
      actualClosed: current,
      opens,
      shorts,
      open: list(different.open),
      short: list(different.short),
    };
  }
  function identity(p) {
    return JSON.stringify([p.name, p.face, p.kind, p.xy, p.shape, p.w, p.h, p.bore, p.span]);
  }
  function objectKey(m) {
    let [a, b] = [m.a, m.b];
    if (a[0] > b[0] || (a[0] === b[0] && a[1] > b[1])) [a, b] = [b, a];
    return JSON.stringify([m.face ?? 0, m.shape, m.w, m.h, a, b]);
  }
  function deltas(old, now) {
    const left = new Map(old.map((m) => [objectKey(m), m])),
      right = new Map(now.map((m) => [objectKey(m), m]));
    const diff = (a, b) => [...a.entries()].filter(([key]) => !b.has(key)).map(([, m]) => m);
    return [diff(left, right), diff(right, left)];
  }
  function* probes(s) {
    const ratios = [0.5, 0.25, 0.75, 0.125, 0.875, 0.375, 0.625, 0, 1];
    if (s.rect) {
      const [x, y, u, v] = s.box;
      for (const i of ratios.slice(0, 7))
        for (const j of ratios.slice(0, 7)) yield [x + (u - x) * i, y + (v - y) * j];
      return;
    }
    const { a, b, r } = s,
      dx = b[0] - a[0],
      dy = b[1] - a[1];
    if (dx === 0 && dy === 0) {
      yield a;
      for (const k of [0.5, 0.85])
        for (let i = 0; i < 16; i++)
          yield [
            a[0] + r * k * Math.cos((i * Math.PI) / 8),
            a[1] + r * k * Math.sin((i * Math.PI) / 8),
          ];
      return;
    }
    const d = Math.hypot(dx, dy);
    for (const k of [0, -0.65, 0.65])
      for (const f of ratios)
        yield [a[0] + dx * f - (k * r * dy) / d, a[1] + dy * f + (k * r * dx) / d];
  }
  function copper(before, after) {
    const [missing, extra] = deltas(before.objects, after.objects);
    const [lostHoles, newHoles] = deltas(before.holes, after.holes);
    const result = {
      removed: missing.length,
      added: extra.length,
      removedHoles: lostHoles.length,
      addedHoles: newHoles.length,
      examples: [],
      limited: false,
    };
    const holes = [...before.holes, ...after.holes].map((h) => G.primitive(h, G.EPS));
    for (const [kind, list, opposite] of [
      ["missing", missing, after],
      ["extra", extra, before],
    ]) {
      let budget = 1500000,
        count = 0;
      const outside = opposite.objects.map((m) => ({ ...G.primitive(m, G.EPS), face: m.face }));
      for (const mark of list) {
        if (count >= 8 || budget <= 0) {
          result.limited = true;
          break;
        }
        const narrow = G.primitive(mark, -G.EPS);
        const other = outside.filter((s) => s.face === mark.face);
        for (const candidate of probes(narrow)) {
          budget -= other.length + holes.length + 1;
          if (budget < 0) {
            result.limited = true;
            break;
          }
          const xy = candidate.map(format);
          if (
            G.clearance(narrow, xy) <= 1e-6 ||
            holes.some((h) => G.clearance(h, xy) >= -1e-6) ||
            other.some((s) => G.clearance(s, xy) >= -1e-6)
          )
            continue;
          result.examples.push({ kind, face: mark.face, object: mark.id, xy });
          count++;
          break;
        }
      }
    }
    return result;
  }
  function compare(target, reference = null) {
    const baseline = reference || target;
    const pins = target.pins;
    const local = pairs(pins, target.declared, target.classes);
    if (reference) {
      check(
        JSON.stringify(reference.outline) === JSON.stringify(target.outline),
        "两份板框不一致，请选坐标系相同的原版。",
      );
      check(
        reference.pins.length === pins.length &&
          pins.every((p, i) => identity(p) === identity(reference.pins[i])),
        "参考和待查的端点清单、位置或尺寸不同。不能直接比较，请检查是否选错版本。",
      );
      const controls = pairs(reference.pins, reference.declared, reference.classes, false);
      check(
        !reference.fly && !controls.shorts && !controls.opens,
        "参考包有飞线提示或自身通断冲突，不能用作基准。请先单独核对它。",
      );
    }
    const report = reference ? pairs(pins, baseline.declared, target.classes) : local;
    const declared = pairs(pins, baseline.declared, target.declared, false);
    const renamed = pins.filter((p, i) => p.net !== baseline.pins[i].net).length;
    const changes = reference ? copper(baseline, target) : null;
    const flags = [];
    if (report.opens || report.shorts) flags.push("connections");
    if (renamed) flags.push(declared.opens || declared.shorts ? "assignment" : "names");
    if (local.opens || local.shorts) flags.push("self");
    if (target.fly) flags.push("fly");
    if (changes) {
      if (changes.removedHoles || changes.addedHoles) flags.push("holes");
      if (changes.examples.length) flags.push("copper");
      else if (changes.removed || changes.added) flags.push("instructions");
    }
    return { target, reference, report, local, declared, renamed, changes, flags };
  }
  function trace(board, i, j) {
    check(
      Number.isInteger(i) && Number.isInteger(j) && i !== j && board.pins[i] && board.pins[j],
      "请选两个不同的端点。",
    );
    const chain = G.path(board, i, j);
    if (chain) {
      // A segment crossing a drilled void is connected around the hole by
      // its annulus. Include that copper even on a same-layer route.
      const collars = new Set(),
        route = new Set(chain.objects);
      const voids = board.holes.map((h) => G.primitive(h));
      for (const id of route) {
        const obj = board.objects[id],
          shape = G.primitive(obj);
        for (const bridge of board.bridges) {
          const pad = obj.face === 1 ? bridge.top : bridge.bottom;
          if (!route.has(pad) && G.intersects(shape, voids[bridge.hole])) collars.add(pad);
        }
      }
      return {
        closed: true,
        red: chain.objects,
        blue: [],
        collars: [...collars],
        holes: chain.holes,
      };
    }
    function island(id) {
      const root = board.roots[board.pins[id].object];
      return board.objects.filter((m) => board.roots[m.id] === root).map((m) => m.id);
    }
    return { closed: false, red: island(i), blue: island(j), collars: [], holes: [] };
  }
  function contextSpan(data, spot) {
    // Keep the nearest surviving copper in view, including at a long break.
    const side = spot.kind === "missing" ? data.target : data.reference;
    let distance = Infinity;
    for (const obj of side.objects)
      if (obj.face === spot.face) {
        distance = Math.min(distance, -G.clearance(G.primitive(obj), spot.xy));
      }
    return Math.max(4, distance * 4);
  }
  function documentFor(data) {
    const { target, reference, report, local, renamed, declared, flags, changes } = data;
    function summarize(board) {
      return {
        version: board.version,
        fly_line: board.fly,
        files: board.fileCount,
        crc32: board.digests,
        count: board.pins.length,
        combined_duplicates: board.repeats,
        drills: board.holes.length,
        vias: board.bridges.filter((b) => b.via).length,
        via_file: board.hasViaList,
        outline_mm: board.outline,
        objects: board.objects.length,
        uncertain_overlaps: board.fragile,
      };
    }
    return {
      schema: "probesplit.fabrication/1",
      physical_test: false,
      reference_type: reference ? "separate_archive" : "same_archive",
      purpose: "仅核对飞针表中的端点分组与支持的正片铜层、钻孔文件。不能判定加工合格。",
      margin_mm: G.EPS,
      reference: reference ? summarize(reference) : null,
      target: summarize(target),
      flags,
      report,
      local,
      renamed,
      declared,
      changes,
      example_limit_per_kind: MAX_EXAMPLES,
      indices_start: 0,
      pins: target.pins.map((p, i) => ({
        label: p.label,
        x_mm: format(p.xy[0]),
        y_mm: format(p.xy[1]),
        face: p.face,
        kind: p.kind,
        reference_net: (reference || target).pins[i].net,
        declared_net: p.net,
        group: target.classes[i],
      })),
    };
  }
  async function solve(bytes) {
    return G.solve(A.parse(await Z.read(bytes)));
  }
  async function run(input, baseline = null) {
    // Selecting a byte-for-byte duplicate adds no independent evidence.
    if (baseline && input.length === baseline.length && input.every((b, i) => b === baseline[i]))
      throw Error("两份 ZIP 内容完全相同。移除参考包可做同包核对。");
    const labeled = async (bytes, role) => {
      try {
        return await solve(bytes);
      } catch (e) {
        throw Error(role + " · " + e.message);
      }
    };
    const target = await labeled(input, "待查包");
    if (!baseline) return compare(target);
    return compare(target, await labeled(baseline, "参考包"));
  }
  return { pairs, compare, trace, contextSpan, documentFor, solve, run };
})();
if (typeof module !== "undefined" && module.exports) module.exports = FabCompare;
