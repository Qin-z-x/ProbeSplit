// The page sends only byte arrays and a single explicit N/C choice.
self.onmessage = async ({ data: { ipc, zip, reference, isolate } }) => {
  try {
    const data = await IpcCheck.run(ipc, zip, { reference, isolate });
    self.postMessage({ data });
  } catch (e) {
    self.postMessage({ error: e.message || "文件无法核对。请检查导出选项。" });
  }
};
