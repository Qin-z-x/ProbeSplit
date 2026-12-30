/* Minimum number of terminals covering every changed pair. This is
   partition distance, not a count or a localization of physical faults.
   Rows and columns are in order of first occurrence, then zero padding.
   See plan/ipc.md for the reduction and the ambiguity certificate. */
const IpcReview = (() => {
  "use strict";
  function assert(ok) {
    if (!ok) throw Error("无法证明最小复核集合，请核对输入。");
  }

  function index(ids) {
    const order = new Map();
    const values = ids.map((id) => {
      if (!order.has(id)) order.set(id, order.size);
      return order.get(id);
    });
    return { n: order.size, values };
  }

  // Hungarian shortest augmenting paths, minimum cost = minus overlap.
  // Column zero is a temporary unmatched root. All potentials are integers.
  function maximize(w) {
    const n = w.length,
      vec = () => new Int32Array(n + 1);
    const u = vec(),
      v = vec(),
      owner = vec(),
      prev = vec();
    for (let start = 1; start <= n; start++) {
      owner[0] = start;
      const distance = vec().fill(1 << 26),
        seen = vec();
      let col = 0;
      do {
        seen[col] = 1;
        const row = owner[col];
        let delta = 1 << 26,
          next = 0;
        for (let j = 1; j <= n; j++) {
          if (seen[j]) continue;
          const value = -w[row - 1][j - 1] - u[row] - v[j];
          if (value < distance[j]) {
            distance[j] = value;
            prev[j] = col;
          }
          if (distance[j] < delta) {
            delta = distance[j];
            next = j;
          }
        }
        assert(next > 0);
        for (let j = 0; j <= n; j++) {
          if (seen[j]) {
            u[owner[j]] += delta;
            v[j] -= delta;
          } else distance[j] -= delta;
        }
        col = next;
      } while (owner[col]);
      do {
        const from = prev[col];
        owner[col] = owner[from];
        col = from;
      } while (col);
    }
    const selected = Array(n),
      owners = Array(n);
    for (let j = 1; j <= n; j++) {
      selected[owner[j] - 1] = j - 1;
      owners[j - 1] = owner[j] - 1;
    }
    const prices = (vector) => Array.from(vector.subarray(1), (x) => -x || 0);
    return { selected, owners, rows: prices(u), cols: prices(v) };
  }

  // A tight edge i -> owner(j) can replace a chosen edge iff it closes an
  // alternating cycle. A component of size one has no such replacement.
  function components(next) {
    const n = next.length,
      back = next.map(() => []),
      order = [],
      seen = new Set();
    next.forEach((list, i) => list.forEach((j) => back[j].push(i)));
    function visit(i) {
      if (seen.has(i)) return;
      seen.add(i);
      next[i].forEach(visit);
      order.push(i);
    }
    next.forEach((_, i) => visit(i));
    const id = new Int32Array(n).fill(-1),
      sizes = [];
    function paint(i, k) {
      if (id[i] >= 0) return;
      id[i] = k;
      sizes[k]++;
      for (const j of back[i]) paint(j, k);
    }
    while (order.length) {
      const i = order.pop();
      if (id[i] === -1) {
        sizes.push(0);
        paint(i, sizes.length - 1);
      }
    }
    return { id, sizes };
  }

  // Exhibit a second optimum, not just a multiplicity caused by dummy cells.
  function rotate(next, selected, start) {
    const queue = [start],
      parent = new Map([[start, null]]);
    for (let k = 0; k < queue.length; k++) {
      const i = queue[k];
      for (const j of next[i]) {
        if (j === start && i !== start) {
          const other = selected.slice();
          other[i] = selected[start];
          for (let r = i; r !== start; r = parent.get(r)) other[parent.get(r)] = selected[r];
          return other;
        }
        if (!parent.has(j)) {
          parent.set(j, i);
          queue.push(j);
        }
      }
    }
    throw Error("没有找到第二种复核方案。");
  }

  function solve(left, right) {
    assert(
      Array.isArray(left) &&
        Array.isArray(right) &&
        left.length === right.length &&
        left.length > 0 &&
        left.length <= 512,
    );
    const a = index(left),
      b = index(right),
      n = Math.max(a.n, b.n);
    const w = Array.from({ length: n }, () => new Int32Array(n));
    for (let k = 0; k < left.length; k++) w[a.values[k]][b.values[k]]++;
    const { selected, owners, rows, cols } = maximize(w);
    const next = w.map(() => []);
    for (let i = 0; i < n; i++) {
      for (let j = 0; j < n; j++) {
        const margin = rows[i] + cols[j] - w[i][j];
        assert(margin >= 0);
        if (!margin) next[i].push(owners[j]);
      }
      assert(next[i].includes(i));
    }
    const { id, sizes } = components(next);
    const always = [],
      sometimes = [],
      one = [];
    let example = -1;
    for (let k = 0; k < left.length; k++) {
      const i = a.values[k],
        j = b.values[k];
      if (selected[i] === j) {
        if (sizes[id[i]] > 1) {
          sometimes.push(k);
          example = i;
        }
      } else {
        one.push(k);
        if (rows[i] + cols[j] === w[i][j] && id[i] === id[owners[j]]) sometimes.push(k);
        else always.push(k);
      }
    }
    const sum = (arr) => arr.reduce((a, b) => a + b, 0);
    // A feasible dual plus an assignment attaining that bound proves optimality.
    assert(sum(rows) + sum(cols) === left.length - one.length);
    let other = null;
    if (sometimes.length) {
      assert(example !== -1);
      const alternative = rotate(next, selected, example);
      other = [];
      for (let k = 0; k < left.length; k++)
        if (alternative[a.values[k]] !== b.values[k]) other.push(k);
      assert(other.length === one.length && other.some((k) => !one.includes(k)));
    }
    return { minimum: one.length, one, always, sometimes, other, proof: { selected, rows, cols } };
  }
  return { solve };
})();
if (typeof module !== "undefined" && module.exports) module.exports = IpcReview;
