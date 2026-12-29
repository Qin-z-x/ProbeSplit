/* Verify observed terminal equivalence without trusting any predicted fault.
   Point indices start at zero. Row numbers shown to people start at one. */
const NetTable = (() => {
  "use strict";
  function check(test, message) {
    if (!test) throw new Error(message);
  }
  const word = (v) => (v ? "closed" : "open");
  const opposite = (v) => (v === "closed" ? "open" : "closed");
  function valid(table, answers) {
    check(
      Array.isArray(answers) &&
        answers.length <= table.tests.length &&
        answers.every((v) => v === "closed" || v === "open"),
      "读数格式或笔数与当前表不符",
    );
  }
  function encode(table, answers) {
    valid(table, answers);
    return {
      schema: "probesplit.readings/1",
      source: "manual",
      table: table.id,
      readings: answers.slice(),
    };
  }
  function decode(table, record) {
    check(
      record &&
        typeof record === "object" &&
        !Array.isArray(record) &&
        Object.keys(record).sort().join(",") === "readings,schema,source,table" &&
        record.schema === "probesplit.readings/1" &&
        record.source === "manual" &&
        record.table === table.id,
      "只读取同一版测量表的手动记录。请核对工程、板面和容错选项。",
    );
    valid(table, record.readings);
    return record.readings.slice();
  }
  function components(links) {
    const owner = links.map(() => -1);
    for (let i = 0; i < links.length; i++)
      if (owner[i] === -1) {
        owner[i] = i;
        const stack = [i];
        while (stack.length) {
          const at = stack.pop();
          for (const [other] of links[at])
            if (owner[other] === -1) {
              owner[other] = i;
              stack.push(other);
            }
        }
      }
    return owner;
  }
  function path(links, a, b) {
    const back = new Map([[a, null]]);
    const todo = [a];
    for (let i = 0; i < todo.length && !back.has(b); i++) {
      const x = todo[i];
      for (const [y, row] of links[x])
        if (!back.has(y)) {
          todo.push(y);
          back.set(y, [x, row]);
        }
    }
    const rows = [];
    for (let next = b; next !== a; ) {
      const [prev, row] = back.get(next);
      rows.push(row);
      next = prev;
    }
    return rows.reverse();
  }
  function fit(table, answers, flipped = 0) {
    const links = table.points.map(() => []);
    const opened = [];
    answers.forEach((value, index) => {
      const row = index + 1,
        [i, j] = table.tests[index];
      const closed = (value === "closed") !== (flipped === row);
      if (closed) {
        links[i].push([j, row]);
        links[j].push([i, row]);
      } else opened.push([i, j, row]);
    });
    const groups = components(links);
    for (const [i, j, row] of opened)
      if (groups[i] === groups[j]) {
        return { cycle: [...path(links, i, j), row], example: null };
      }
    return { cycle: [], example: groups };
  }
  function assess(table, answers) {
    valid(table, answers);
    if (table.blocked) return { status: "blocked", complete: false, disagreements: [] };
    const disagree = [];
    answers.forEach((v, index) => {
      if (v !== word(table.expected[index])) disagree.push(index + 1);
    });
    const complete = answers.length === table.tests.length;
    const common = { complete, disagreements: disagree };
    if (disagree.length <= table.errors)
      return { ...common, status: complete ? "match" : "partial" };
    const { cycle, example } = fit(table, answers);
    if (example) return { ...common, status: "different", cycle, example, flip: null };
    if (table.errors) {
      // Any single correction must touch this contradictory cycle.
      for (const row of [...cycle].sort((a, b) => a - b)) {
        const result = fit(table, answers, row);
        if (result.example)
          return { ...common, status: "different", cycle, example: result.example, flip: row };
      }
    }
    return { ...common, status: "inconsistent", cycle, example: null, flip: null };
  }
  function omission(table, row) {
    const n = table.tests.length;
    check(Number.isInteger(row) && row > 0 && row <= n, "没有这个行号");
    const [a, b] = table.tests[row - 1];
    const original = table.points.map((p) => p.group);
    const other = original.slice();
    const part = original[a];
    let change;
    if (part !== original[b]) {
      change = { kind: "merge", nets: [part, original[b]] };
      for (const node of table.sets[original[b]]) other[node] = part;
    } else {
      let members;
      const links = original.map(() => []);
      table.tests.forEach(([i, j], id) => {
        if (table.expected[id] && id !== row - 1) {
          links[i].push([j, id + 1]);
          links[j].push([i, id + 1]);
        }
      });
      if (table.errors) {
        members = [links[a].length <= links[b].length ? a : b];
      } else {
        const block = components(links);
        members = table.sets[part].filter((i) => block[i] === block[a]);
      }
      for (const i of members) other[i] = table.sets.length;
      change = { kind: "split", members };
    }
    const different = [];
    table.tests.forEach(([i, j], id) => {
      if ((other[i] === other[j]) !== table.expected[id]) different.push(id + 1);
    });
    check(different.includes(row) && different.length === 2 * table.errors + 1, "未能核实删行反例");
    const rest = different.filter((k) => k !== row);
    return {
      omitted: row,
      change,
      other,
      different,
      flip_design: rest.slice(0, 1),
      flip_other: rest.slice(1),
    };
  }
  function fileValues(table, file, flipped = []) {
    valid(table, file.values);
    check(
      file.values.length === table.tests.length &&
        Array.isArray(flipped) &&
        flipped.every((k) => Number.isInteger(k) && k >= 1 && k <= file.values.length),
      "文件演练的行号或长度有误",
    );
    const changed = new Set(flipped);
    return file.values.map((v, j) => (changed.has(j + 1) ? opposite(v) : v));
  }
  return { word, opposite, assess, omission, encode, decode, fileValues };
})();
if (typeof module !== "undefined" && module.exports) module.exports = NetTable;
