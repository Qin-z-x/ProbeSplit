/* Registration is one to one and deliberately independent of net names.
   A misregistered file is not evidence of a defect. */
const IpcRegister = (() => {
  "use strict";
  const LIMIT = 0.0014; // mm, 0.1 mil half-step plus rounding allowance
  const near = (a, b, t = LIMIT) => Math.abs(a - b) <= t + 1e-10;
  const offset = (a, b) => Math.max(Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1]));
  function requireAt(value, msg, r) {
    if (!value) throw Error((r ? "IPC 第 " + r.line + " 行 · " : "配对 · ") + msg);
  }
  function geometry(r, p) {
    if (r.height === null) {
      if (
        p.kind === "DIP" &&
        p.shape === "O" &&
        p.span > p.bore &&
        near(Math.min(p.w, p.h), r.width)
      )
        return "slot"; // An unrecorded slot length is never invented.
      requireAt(
        p.shape === "C" && near(r.width, p.w) && near(r.width, p.h),
        "圆形焊盘尺寸与飞针表不同。",
        r,
      );
      return "normal";
    }
    const [w, h] = r.angle % 180 === 90 ? [r.height, r.width] : [r.width, r.height];
    if (near(w, p.w) && near(h, p.h) && p.shape === "R") return "normal";
    if (p.shape === "O" && p.kind === "SMD") {
      // The captured 555 uses width and straight section, not full length.
      // Check the observed convention separately. This does not verify shape.
      const match = (short, long, x, y) => near(short, x) && near(long, x + y, 2 * LIMIT);
      if (r.angle % 180 === 90 ? match(p.h, p.w, h, w) : match(p.w, p.h, w, h)) return "oblong";
    }
    throw Error("IPC 第 " + r.line + " 行 · 焊盘尺寸或旋转与已支持的对应方式不符。");
  }
  function align(ipc, board) {
    const vias = board.bridges.filter((b) => b.via);
    requireAt(
      ipc.outline.every((v, i) => near(v, board.outline[i])),
      "板框或原点不符。请核对导出方向和版本。",
    );
    requireAt(
      board.pins.length === ipc.pads.length,
      "IPC 与飞针表的焊盘数不同，不能只核对重叠部分。",
    );
    requireAt(ipc.vias.length === vias.length, "IPC 与制版图的过孔数不同，不能推断缺孔或改版。");
    const pads = Array(board.pins.length).fill(null);
    let maxOffset = 0;
    for (const r of ipc.pads) {
      const hits = [];
      board.pins.forEach((p, i) => {
        if (p.name === r.name && offset(r.xy, p.xy) <= LIMIT + 1e-10) hits.push(i);
      });
      requireAt(hits.length === 1, "位号、脚号和 XY 不能唯一对应。请核对方向和文件来源。", r);
      const k = hits[0],
        p = board.pins[k];
      requireAt(!pads[k], "多个 IPC 焊盘指向同一端点。", r);
      requireAt(
        (r.ref ? r.kind : "TP") === p.kind &&
          (p.kind === "DIP" ? r.kind === "DIP" : r.face === p.face),
        "焊盘种类或板面不符。",
        r,
      );
      requireAt(near(r.bore, p.bore), "孔径不符。", r);
      const profile = geometry(r, p);
      maxOffset = Math.max(maxOffset, offset(r.xy, p.xy));
      pads[k] = { ...r, profile };
    }
    const taken = new Set(),
      matched = [];
    for (const r of ipc.vias) {
      const hits = vias.filter((b) => offset(board.holes[b.hole].a, r.xy) <= LIMIT + 1e-10);
      requireAt(hits.length === 1 && !taken.has(hits[0].hole), "过孔中心不能唯一对应。", r);
      const b = hits[0],
        h = board.holes[b.hole];
      requireAt(
        near(h.w, r.bore) &&
          [b.top, b.bottom].every((i) => {
            const o = board.objects[i];
            return (
              o.shape === "C" &&
              near(r.width, o.w) &&
              near(r.width, o.h) &&
              offset(r.xy, o.a) <= LIMIT + 1e-10
            );
          }),
        "过孔的铜径、中心或孔径不符。",
        r,
      );
      taken.add(b.hole);
      maxOffset = Math.max(maxOffset, offset(r.xy, h.a));
      matched.push({ ...r, object: b.top, hole: b.hole });
    }
    requireAt(pads.every(Boolean) && taken.size === vias.length, "端点不完整。");
    return { pads, vias: matched, maxOffsetUm: Math.round(maxOffset * 1e6) / 1000 };
  }
  return { align, LIMIT };
})();
if (typeof module !== "undefined" && module.exports) module.exports = IpcRegister;
