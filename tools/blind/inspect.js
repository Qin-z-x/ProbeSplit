/* Locate plotted differences on this coupon, using neither its sample ID nor its fault key. */
const BlindInspect = (() => {
  "use strict";
  function close(a, b) {
    return Math.abs(a - b) < 0.00001;
  }
  function same(a, b) {
    return a.length === b.length && a.every((n, i) => close(n, b[i]));
  }
  function findGap(a, b) {
    const lo = (m, k) => Math.min(m.a[k], m.b[k]) - m.w / 2;
    const hi = (m, k) => Math.max(m.a[k], m.b[k]) + m.w / 2;
    const tracks = b.objects.filter((m) => m.face === 1 && m.shape === "L");
    const result = [];
    // Compare the union of plotted round-capped intervals against the uncut reference.
    for (const s of a.objects.filter((m) => m.face === 1 && m.shape === "L")) {
      const dir = close(s.a[0], s.b[0]) ? 1 : close(s.a[1], s.b[1]) ? 0 : -1;
      if (dir < 0) continue;
      const cross = 1 - dir;
      const axis = s.a[cross];
      const pieces = tracks
        .filter(
          (t) =>
            close(t.a[cross], axis) &&
            close(t.b[cross], axis) &&
            close(t.w, s.w) &&
            lo(t, dir) >= lo(s, dir) - 1e-6 &&
            hi(t, dir) <= hi(s, dir) + 1e-6,
        )
        .sort((u, v) => lo(u, dir) - lo(v, dir));
      if (
        !pieces.length ||
        !close(lo(pieces[0], dir), lo(s, dir)) ||
        !close(hi(pieces.at(-1), dir), hi(s, dir))
      )
        throw Error("样板原线段与新图无法配准。");
      for (let i = 1; i < pieces.length; i++) {
        const start = hi(pieces[i - 1], dir),
          end = lo(pieces[i], dir);
        if (start >= end) continue;
        const mid = (start + end) / 2;
        result.push({
          kind: "gap",
          xy: dir ? [axis, mid] : [mid, axis],
          vertical: Boolean(dir),
          width: end - start,
        });
      }
    }
    return result;
  }
  function difference(ref, actual) {
    const found = findGap(ref, actual);
    for (const h of ref.holes)
      if (!actual.holes.some((k) => same(k.a, h.a) && same(k.b, h.b))) {
        found.push({ kind: "via", xy: h.a, width: h.w });
      }
    if (found.length > 1) throw Error("发现多处差异，超出单故障练习范围。");
    if (found.length === 1) return found[0];
    if (ref.holes.length !== 1 || ref.objects.length !== actual.objects.length)
      throw Error("未能核对完好版。");
    return { kind: "ok", xy: ref.holes[0].a };
  }
  return { difference };
})();
if (typeof module !== "undefined" && module.exports) module.exports = BlindInspect;
