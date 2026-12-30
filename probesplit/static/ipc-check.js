/* IPC intent → placed terminals → copper and flying-table equivalence.
   An agreement between files cannot certify the physical board. */
const IpcCheck = (() => {
  "use strict";
  const Z = typeof module === "undefined" ? FabZip : require("./fab-zip.js");
  const A = typeof module === "undefined" ? FabInput : require("./fab-parse.js");
  const G = typeof module === "undefined" ? FabGeometry : require("./fab-geometry.js");
  const C = typeof module === "undefined" ? FabCompare : require("./fab-compare.js");
  const I = typeof module === "undefined" ? IpcInput : require("./ipc-input.js");
  const R = typeof module === "undefined" ? IpcRegister : require("./ipc-register.js");
  const M = typeof module === "undefined" ? IpcReview : require("./ipc-review.js");
  const different = (d) => d.opens + d.shorts;
  const numbered = (labels) => {
    const map = new Map();
    return labels.map((x) => {
      if (!map.has(x)) map.set(x, map.size);
      return map.get(x);
    });
  };
  function compareVias(board, aligned) {
    const marks = aligned.pads.concat(aligned.vias);
    const roots = board.pins
      .map((p) => board.roots[p.object])
      .concat(aligned.vias.map((p) => board.roots[p.object]));
    const n = board.pins.length;
    let opens = 0,
      shorts = 0,
      pairs = 0;
    const examples = [];
    for (let j = n; j < marks.length; j++)
      for (let i = 0; i < j; i++) {
        const old = marks[j].net === marks[i].net,
          now = roots[i] === roots[j];
        pairs++;
        if (old === now) continue;
        if (old) opens++;
        else shorts++;
        if (examples.length < 12)
          examples.push({ lines: [marks[i].line, marks[j].line], expected: old, copper: now });
      }
    return { pairs, opens, shorts, examples };
  }
  function compare(board, ipc, { isolate = false } = {}) {
    const aligned = R.align(ipc, board),
      pins = board.pins;
    const isolated = [],
      names = [],
      partial = [];
    aligned.pads.forEach((r, i) => {
      if (r.net === "N/C") isolated.push(i);
      if (r.net !== pins[i].net) names.push(i);
      if (r.profile !== "normal") partial.push(i);
    });
    if (isolated.length && isolate !== true)
      throw Error("IPC 含 N/C。请先核实每一处都应独立，再勾选确认并重算。");
    if (pins.filter((p) => p.net === "N/C").length > 1)
      throw Error("飞针表有多个 N/C，不能确认它们是同一张网还是多个独立点。");
    const design = numbered(aligned.pads.map((r) => (r.net === "N/C" ? Symbol() : r.net)));
    const copper = board.classes,
      fly = board.declared;
    const diffs = {
      designCopper: C.pairs(pins, design, copper),
      designFly: C.pairs(pins, design, fly),
      flyCopper: C.pairs(pins, fly, copper),
    };
    const review = M.solve(design, copper);
    const viaCheck = compareVias(board, aligned);
    let status = "agree";
    if (different(diffs.designCopper)) {
      if (!different(diffs.flyCopper)) status = "check-design";
      else if (!different(diffs.designFly)) status = "check-copper";
      else status = "mixed";
    } else if (different(diffs.designFly)) status = "check-flying";
    else if (different(viaCheck)) status = "check-vias";
    else if (board.fly) status = "check-warning";
    return {
      board,
      aligned,
      design,
      isolated,
      names,
      partial,
      diffs,
      review,
      viaCheck,
      status,
      ipcInfo: { paths: ipc.paths, continuations: ipc.continuations, lines: ipc.lines },
    };
  }
  async function fingerprint(bytes) {
    if (!globalThis.crypto?.subtle)
      throw Error("当前环境缺少本地 SHA-256 支持。请用新版浏览器打开离线页。");
    const h = await globalThis.crypto.subtle.digest("SHA-256", bytes);
    return Array.from(new Uint8Array(h), (x) => x.toString(16).padStart(2, "0")).join("");
  }
  async function loadBoard(bytes) {
    return G.solve(A.parse(await Z.read(bytes)), { includeViaGroups: true });
  }
  async function run(ipcBytes, zipBytes, options = {}) {
    const ipc = I.parse(ipcBytes);
    const board = await loadBoard(zipBytes);
    const data = compare(board, ipc, options);
    data.source = { ipc: await fingerprint(ipcBytes), zip: await fingerprint(zipBytes) };
    if (options.reference != null) {
      try {
        const reference = await loadBoard(options.reference);
        data.source.reference = await fingerprint(options.reference);
        if (data.source.reference === data.source.zip)
          throw Error("两份 ZIP 字节相同。请移除可选存档或另选文件。");
        const base = compare(reference, ipc, options);
        if (base.status !== "agree")
          throw Error("存档 ZIP 与 IPC 或包内分组有冲突，或带飞线提示。不能用作基准。");
        const { changes } = C.compare(board, reference);
        data.changes = changes;
        data.reference = reference;
      } catch (e) {
        throw Error("存档 ZIP · " + e.message);
      }
    }
    return data;
  }
  function attention(doc) {
    const c = doc.artwork;
    return (
      doc.status !== "agree" ||
      Boolean(c && (c.added || c.removed || c.addedHoles || c.removedHoles || c.limited))
    );
  }
  function documentFor(data) {
    const {
      board: b,
      aligned,
      diffs,
      review,
      viaCheck,
      isolated,
      names,
      partial,
      status,
      source,
      ipcInfo,
    } = data;
    return {
      schema: "probesplit.ipc-compare/1",
      scope: "file-only",
      requires_review: attention({ status, artwork: data.changes }),
      artwork: data.changes ?? null,
      source_sha256: source,
      status,
      ipc: ipcInfo,
      gerber: {
        version: b.version,
        members: b.fileCount,
        fly_line: b.fly,
        duplicateDips: b.repeats,
        marginalEdges: b.fragile,
        outline_mm: b.outline,
        envelope_mm: G.EPS,
      },
      limits: { max_axis_mm: R.LIMIT, max_witnesses_each_direction: 48, via_witnesses: 12 },
      offset_max_um: aligned.maxOffsetUm,
      indices_start: 0,
      isolated_nc: isolated,
      changed_labels: names,
      partial_dimensions: partial,
      diffs,
      review,
      viaCheck,
      pads: b.pins.map((p, i) => {
        const r = aligned.pads[i];
        return {
          name: p.label,
          kind: p.kind,
          face: p.kind === "DIP" ? 0 : p.face,
          xy_mm: p.xy,
          ipc_line: r.line,
          ipc_xy_mm: r.xy,
          ipc_net: r.net,
          flying_net: p.net,
          dimension: r.profile,
          design_group: data.design[i],
          copper_group: b.classes[i],
          flying_group: b.declared[i],
          copper_root: b.roots[p.object],
        };
      }),
      vias: aligned.vias.map((r) => ({
        ipc_line: r.line,
        ipc_net: r.net,
        ipc_xy_mm: r.xy,
        xy_mm: b.holes[r.hole].a,
        copper_root: b.roots[r.object],
      })),
    };
  }
  return { run, compare, documentFor, different, attention };
})();
if (typeof module !== "undefined" && module.exports) module.exports = IpcCheck;
