// A dedicated instance receives at most two buffers, returns a solved graph
// and is always terminated by the parent. No file name or local path is sent.
self.onmessage = async function (event) {
  try {
    const data = await FabCompare.run(event.data.input, event.data.basis);
    self.postMessage({ data });
  } catch (error) {
    self.postMessage({ error: error.message || "无法读取。请检查 ZIP 和导出设置。" });
  }
};
