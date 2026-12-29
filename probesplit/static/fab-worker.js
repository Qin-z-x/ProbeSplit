// Each invocation belongs to one tab. It receives at most two buffers or
// an already validated in-memory graph, never a file name or local path.
let board = null,
  plan = null;
self.onmessage = async function (event) {
  try {
    if (event.data.op === "gaps") {
      board = event.data.board;
      plan = FabGap.measure(board);
      self.postMessage({ plan });
      return;
    }
    if (event.data.op === "bridge") {
      const { id, serial } = event.data;
      try {
        self.postMessage({ serial, bridge: FabGap.bridge(board, plan, plan.rows[id]) });
      } catch (e) {
        self.postMessage({ serial, unstable: e.message });
      }
      return;
    }
    const data = await FabCompare.run(event.data.input, event.data.basis);
    self.postMessage({ data });
  } catch (error) {
    self.postMessage({ error: error.message || "无法读取。请检查 ZIP 和导出设置。" });
  }
};
