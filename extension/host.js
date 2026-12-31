/* Public editor calls only. Return data to the current iframe, never a server.
   Never use a pin from a different project, drawing or document tab. */
const ProbeHost = (() => {
  "use strict";
  const error = (ok, message) => {
    if (!ok) throw Error(message);
  };
  function create(api) {
    async function identity() {
      const doc = await api.dmt_SelectControl.getCurrentDocumentInfo();
      error(
        doc?.documentType === 3 && doc.uuid && doc.tabId && doc.parentProjectUuid,
        "请先让要检查的 PCB 处于当前标签页。",
      );
      const pcb = await api.dmt_Pcb.getCurrentPcbInfo();
      error(
        pcb && pcb.uuid === doc.uuid && pcb.parentProjectUuid === doc.parentProjectUuid,
        "画布与工程树不一致。请重新读取。",
      );
      return { project: doc.parentProjectUuid, document: doc.uuid, tab: doc.tabId, name: pcb.name };
    }
    async function guard(id) {
      const actual = await identity();
      error(
        actual.document === id.document && actual.project === id.project && actual.tab === id.tab,
        "画布已切换。旧结果已锁定，请重新读取当前 PCB。",
      );
    }
    async function snapshot(expected = null) {
      const id = expected || (await identity());
      await guard(id);
      error(
        await api.dmt_EditorControl.waitForDocumentReady(id.tab, 18000),
        "PCB 仍在载入。稍后再试。",
      );
      await guard(id);
      const file = await api.pcb_ManufactureData.getGerberFile("ProbeSplit", false, "mm");
      error(file?.size >= 22 && file.size <= 8388608, "未取得有效制版包，或文件超过 8 MiB。");
      const bytes = new Uint8Array(await file.arrayBuffer());
      error(bytes.length === file.size, "制版文件未读取完整。请重试。");
      await guard(id);
      return { id, bytes };
    }
    async function inspectPins(id) {
      await guard(id);
      const parts = await api.pcb_PrimitiveComponent.getAll();
      error(
        Array.isArray(parts) && parts.length > 0 && parts.length <= 350,
        "当前板的器件数量超出交叉定位范围。",
      );
      const pins = [];
      for (const part of parts) {
        const pads = await api.pcb_PrimitiveComponent.getAllPinsByPrimitiveId(
          part.getState_PrimitiveId(),
        );
        const ref = part.getState_Designator();
        error(Array.isArray(pads) && pins.length + pads.length <= 1200, "未能完整核对器件引脚。");
        for (const p of pads) {
          pins.push({
            name: String(ref) + "_" + String(p.getState_PadNumber()),
            net: p.getState_Net(),
            layer: p.getState_Layer(),
            x: p.getState_X(),
            y: p.getState_Y(),
          });
        }
      }
      await guard(id);
      return pins;
    }
    async function locate(id, terminals, pins) {
      error(terminals.length === 2, "需要当前建议的两个焊盘。");
      const matched = terminals.map((p) => {
        const hits = pins.filter(
          (q) =>
            q.name === p.name &&
            q.net === p.net &&
            Number.isFinite(q.x) &&
            Number.isFinite(q.y) &&
            (p.kind === "DIP" ? q.layer === 12 : q.layer === p.face) &&
            Math.abs(q.x * 0.0254 - p.xy[0]) <= 0.002 &&
            Math.abs(q.y * 0.0254 - p.xy[1]) <= 0.002,
        );
        error(hits.length === 1, "位号、网络、板面或坐标没有唯一匹配，未移动画布。");
        return hits[0];
      });
      const x = matched.map((q) => q.x),
        y = matched.map((q) => q.y);
      error(
        matched[0] !== matched[1] && Math.hypot(x[0] - x[1], y[0] - y[1]) > 0,
        "两个测点重合，未移动画布。",
      );
      const pad = Math.max(80, Math.hypot(x[0] - x[1], y[0] - y[1]) * 0.18);
      await guard(id);
      const ok = await api.dmt_EditorControl.zoomToRegion(
        Math.min(...x) - pad,
        Math.max(...x) + pad,
        Math.min(...y) - pad,
        Math.max(...y) + pad,
        id.tab,
      );
      error(ok, "当前编辑器未完成缩放，请在画布上核对位号。");
      await guard(id);
      return true;
    }
    return { identity, guard, snapshot, inspectPins, locate };
  }
  return { create };
})();
if (typeof module !== "undefined") module.exports = ProbeHost;
