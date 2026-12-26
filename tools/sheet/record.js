/* No vector, sample label or copper geometry is passed to assess().
 * The chapter's solver sees just the intact model and recorded readings.
 */
const SplitBook = (() => {
  "use strict";
  const channels = ["plot", "manual"];
  const limit = 96;
  const fresh = () => Array.from({ length: 16 }, () => []);
  const exact = (o, fields) =>
    !!o &&
    typeof o === "object" &&
    !Array.isArray(o) &&
    Object.keys(o).length === fields.length &&
    fields.every((k) => Object.hasOwn(o, k));
  function assess(engine, model, checks, entries) {
    const solver = engine.create(model),
      rows = [],
      indices = [],
      contact = new Map();
    entries.forEach(({ code, value }, i) => {
      if (checks.includes(code)) {
        if (value !== "skip") contact.set(code, value);
      } else {
        const pos = model.codes.indexOf(code);
        if (pos < 0) throw Error("该区没有这对端点");
        rows.push({ pair: model.matrix.tests[pos], value });
        indices.push(i + 1);
      }
    });
    const r = solver.analyze(rows);
    const action = r.next ?? r.witness?.checks[0];
    const suggested = action ? model.codes[solver.pairIndex(action.pair)] : null;
    const obstruction = checks.find((c) => contact.get(c) === "open");
    return {
      r,
      obstruction,
      suggested: obstruction ?? suggested,
      conflict: r.conflict.map((n) => indices[n - 1]),
      confirm: !!action && !r.next,
    };
  }
  function create(engine, data) {
    const books = { plot: fresh(), manual: fresh() };
    function sheet(mode, n) {
      if (!channels.includes(mode) || !Number.isInteger(n) || n < 1 || n > 16)
        throw Error("未知记录类型或分区");
      const zone = data.zones[n - 1];
      return { zone, model: data.models[zone.key], book: books[mode][n - 1] };
    }
    function expected(n, code) {
      const { zone, model } = sheet("plot", n);
      if (zone.checks.includes(code)) return "closed";
      const pos = model.codes.indexOf(code);
      const v = data.references[n - 1].vector[pos];
      if (v !== "0" && v !== "1") throw Error("缺少正确的光绘读数");
      return v === "1" ? "closed" : "open";
    }
    function valid(mode, n, row) {
      const { zone, model } = sheet(mode, n);
      if (
        !exact(row, ["code", "value"]) ||
        ![...zone.checks, ...model.codes].includes(row.code) ||
        !["closed", "open", "skip"].includes(row.value)
      )
        throw Error("端点或读数无效");
      if (mode === "plot" && row.value !== "skip" && row.value !== expected(n, row.code))
        throw Error("文件演练的结果与光绘不符");
      return { code: row.code, value: row.value };
    }
    function state(mode, n) {
      const { model, zone, book } = sheet(mode, n);
      return {
        ...assess(engine, model, zone.checks, book),
        entries: book.map((row) => ({ ...row })),
        full: book.length >= limit,
      };
    }
    function append(mode, n, code, value) {
      const { book } = sheet(mode, n);
      if (book.length >= limit) throw Error("本区已达 96 条，请先导出记录");
      if (mode === "plot" && value === undefined) value = expected(n, code);
      book.push(valid(mode, n, { code, value }));
    }
    function dump(mode) {
      sheet(mode, 1);
      return JSON.stringify(
        {
          schema: "splitlab.log/1",
          identity: data.identity,
          source: mode,
          verifiedPhysical: false,
          zones: books[mode],
        },
        null,
        2,
      );
    }
    function parse(text) {
      if (typeof text !== "string" || text.length > 256 * 1024) throw Error("记录不能超过 256 KiB");
      const x = engine.decodeLog(text);
      if (
        !exact(x, ["schema", "identity", "source", "verifiedPhysical", "zones"]) ||
        x.schema !== "splitlab.log/1" ||
        x.identity !== data.identity ||
        x.verifiedPhysical !== false ||
        !channels.includes(x.source) ||
        !Array.isArray(x.zones) ||
        x.zones.length !== 16
      )
        throw Error("请使用本版本练习板导出的 JSON 记录");
      const zones = x.zones.map((entries, i) => {
        if (!Array.isArray(entries) || entries.length > limit) throw Error("每区最多 96 条记录");
        return entries.map((v) => valid(x.source, i + 1, v));
      });
      return { mode: x.source, count: zones.reduce((n, rows) => n + rows.length, 0), zones };
    }
    function restore(text) {
      const { mode, zones } = parse(text);
      books[mode] = zones;
      return mode;
    }
    function csv(mode) {
      sheet(mode, 1);
      const lines = ["来源,实物状态,分区,序号,用途,端点一,端点二,读数"];
      books[mode].forEach((entries, i) => {
        const n = i + 1;
        for (const [j, { code, value }] of entries.entries()) {
          const check = data.zones[i].checks.includes(code);
          lines.push(
            [
              mode === "plot" ? "光绘演练" : "手工录入",
              "未经实物核验",
              n,
              j + 1,
              check ? "接触核对" : "诊断",
              code[0] + n,
              code[1] + n,
              { closed: "通", open: "断", skip: "跳过" }[value],
            ].join(","),
          );
        }
      });
      return "\ufeff" + lines.join("\r\n") + "\r\n";
    }
    return {
      state,
      append,
      expected,
      dump,
      parse,
      restore,
      csv,
      counts: (mode) => data.zones.map((z) => sheet(mode, z.n).book.length),
      undo: (mode, n) => sheet(mode, n).book.pop(),
      clear: (mode, n) => {
        sheet(mode, n).book.length = 0;
      },
    };
  }
  return { create, assess };
})();
if (typeof module !== "undefined") module.exports = SplitBook;
