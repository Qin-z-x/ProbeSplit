/* Entry format used by the Pro SDK. Only two manual PCB commands.
   Neither opens a project nor enables external interaction. */
var edaEsbuildExportName = (() => {
  "use strict";
  async function open(mode) {
    const doc = await eda.dmt_SelectControl.getCurrentDocumentInfo();
    if (doc?.documentType !== 3 || !doc.tabId || !doc.uuid) {
      eda.sys_Message.showToastMessage("请先打开要检查的 PCB。", "warn");
      return false;
    }
    const id = "ps-" + mode;
    if (await eda.sys_IFrame.showIFrame(id)) {
      eda.sys_Message.showToastMessage(
        "已显示上一轮。切换或修改板图后，请点「重新读取」。",
        "info",
      );
      return true;
    }
    const ok = await eda.sys_IFrame.openIFrame("/iframe/" + mode + ".html", 950, 620, id, {
      title: mode === "probe" ? "断点罗盘 · 从当前 PCB 选测点" : "断点罗盘 · 核对出图",
      minimizeButton: true,
      maximizeButton: true,
      grayscaleMask: false,
    });
    if (!ok) eda.sys_Message.showToastMessage("未能打开断点罗盘。请检查扩展包版本。", "error");
    return Boolean(ok);
  }
  function activate() {}
  const openPanel = () => open("probe");
  const openCompare = () => open("compare");
  // Optional CLI checks. The receipt contains counts only. No IPC data leaves the extension.
  const probeReceipt = () => eda.sys_MessageBus.pullAsync("ps-window-probe");
  const compareReceipt = () => eda.sys_MessageBus.pullAsync("ps-window-compare");
  return { activate, openPanel, openCompare, probeReceipt, compareReceipt };
})();
