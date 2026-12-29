/* Pure pair lookup. Compare the two actual partitions independently of the supplied totals. */
const AuditCore = (() => {
  "use strict";
  const relation = { open: "应通未通", short: "意外连通", same: "相符" };
  function check(condition) {
    if (!condition) throw new Error("报告与端点分组不一致，已停止显示。请从原文件重新生成。");
  }

  function index(partition, names) {
    const lookup = new Map();
    for (const [key, part] of Object.entries(partition)) {
      check(Array.isArray(part) && part.length > 0);
      for (const name of part) {
        check(names.has(name) && !lookup.has(name));
        lookup.set(name, key);
      }
    }
    check(lookup.size === names.size);
    return lookup;
  }

  function model(pads, report) {
    check(report.schema === "probesplit.audit/1" && report.physical_test === false);
    const names = new Set(pads.map((p) => p[0]));
    check(pads.length >= 2 && pads.length <= 512 && names.size === pads.length);
    const design = index(report.design, names);
    const actual = index(report.artwork, names);
    function pair(a, b) {
      check(a !== b && names.has(a) && names.has(b));
      const want = design.get(a) === design.get(b);
      const got = actual.get(a) === actual.get(b);
      return { a, b, want, got, kind: want === got ? "same" : want ? "open" : "short" };
    }
    const rows = [];
    const counts = {
      terminals: names.size,
      networks: new Set(design.values()).size,
      components: new Set(actual.values()).size,
      design_connected: 0,
      artwork_connected: 0,
      open: 0,
      short: 0,
      both_connected: 0,
      both_separate: 0,
    };
    for (let i = 0; i < pads.length; i++) {
      for (let j = i + 1; j < pads.length; j++) {
        const p = pair(pads[i][0], pads[j][0]);
        rows.push(p);
        if (p.want) counts.design_connected++;
        if (p.got) counts.artwork_connected++;
        if (p.kind !== "same") counts[p.kind]++;
        else counts[p.got ? "both_connected" : "both_separate"]++;
      }
    }
    check(rows.length === report.counts.pairs);
    for (const [k, value] of Object.entries(counts)) check(report.counts[k] === value);
    const different = counts.open + counts.short > 0;
    check(report.status === (different ? "different" : "same_partition"));
    check(
      report.verdict ===
        (different
          ? "changed_connections"
          : report.positive_copper_changes.length
            ? "changed_copper"
            : "no_difference_found"),
    );
    const witnesses = [];
    for (const item of report.findings) {
      check(item.kind === "short" || item.kind === "open");
      for (const key of item.witnesses) {
        const p = pair(...key);
        check(p.kind === item.kind);
        witnesses.push(p);
      }
    }
    check(Boolean(witnesses.length) === different);
    function filter(mode) {
      if (mode === "all") return rows;
      return rows.filter((p) => (mode === "changed" ? p.kind !== "same" : p.kind === mode));
    }
    return { design, actual, pair, rows, filter, witnesses, different };
  }

  function trialText(code, log, report) {
    // Only a public exercise ID and the reader's explicit clicks are shared.
    check(/^K0[1-8]$/.test(code));
    const recent = log.slice(-12).map((p) => {
      check([p.a, p.b].every((k) => /^[ABCD][1-3]\.1$/.test(k)));
      return p.a + " ↔ " + p.b + "，文件读数" + (p.got ? "通" : "断");
    });
    const items = ["断点罗盘 · " + code + " · 制造文件复算，未做实物电测"];
    if (recent.length) items.push((log.length > 12 ? "最近 12 对" : "已查") + "  " + recent.join(" / "));
    if (report) {
      const c = report.counts;
      items.push(
        "程序核对 " + c.pairs + " 对，应通未通 " + c.open + " 对，意外连通 " + c.short + " 对。",
      );
    }
    return items.join("\n");
  }
  return { model, relation, trialText };
})();
if (typeof module !== "undefined") module.exports = AuditCore;
