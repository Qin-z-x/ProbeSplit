// Executed in JLCEDA Pro's CLI invoke scope. Never save, import or run auto-routing.
const project = await eda.dmt_Project.getCurrentProjectInfo();
if (!project || project.friendlyName !== __CLI__.args.project) throw Error("工程不匹配");
const boards = project.data.filter(item => item.pcb);
if (boards.length !== 1) throw Error("仅支持一个已配对的 PCB");
const {pcb, schematic} = boards[0];
if (schematic?.page?.length !== 1) throw Error("请选择包含单页原理图的配对工程");

async function openDoc(id) {
    const tab = await eda.dmt_EditorControl.openDocument(id);
    if (!tab || !(await eda.dmt_EditorControl.waitForDocumentReady(tab, 30000))) {
        throw Error("工程文档打开失败");
    }
}
function drcSummary(items) {
    if (!Array.isArray(items)) throw Error("未获得设计检查明细");
    let count = 0;
    const types = new Set();
    function visit(item) {
        if (Array.isArray(item.list) && item.list.length) item.list.forEach(visit);
        else {
            count++;
            types.add(item.errorType || item.name || item.type || "unknown");
        }
    }
    items.forEach(visit);
    return {count, types:[...types].sort()};
}
await openDoc(schematic.page[0].uuid);
const state = await eda.sch_Document.waitForAllDocsConsistent({timeoutMs:60000});
if (!state.ok) throw Error("原理图读取尚未稳定");
const schDrc = drcSummary(await eda.sch_Drc.check(true, false, true));
const netlist = JSON.parse(await eda.sch_Netlist.getNetlist("JLCEDA"));
const pins = [];
for (const c of Object.values(netlist.components)) {
    for (const [pin, value] of Object.entries(c.pinInfoMap)) {
        pins.push({ref:c.props.Designator, pin, net:value.net || ""});
    }
}
await openDoc(pcb.uuid);
const layers = (await eda.pcb_Layer.getAllLayers())
    .filter(item => item.type === "SIGNAL" && item.layerStatus !== 0)
    .map(item => item.id);
const drc = drcSummary(await eda.pcb_Drc.check(true, false, true));
const rat = await eda.pcb_Document.getRatlines();
const parts = await eda.pcb_PrimitiveComponent.getAll();
const xy = p => [p.getState_X(), p.getState_Y()];
const net = p => p.getState_Net() || "";
const id = p => String(p.getState_PrimitiveId());
const layer = p => p.getState_Layer();
function padState(p, ref) {
    return {
        ref, pin:String(p.getState_PadNumber()), id:id(p), net:net(p), xy:xy(p), layer:layer(p),
        shape:p.getState_Pad(), angle:p.getState_Rotation(), hole:p.getState_Hole(),
        offset:[p.getState_HoleOffsetX(),p.getState_HoleOffsetY()],
        plated:p.getState_Metallization(), kind:p.getState_PadType(),
        special:p.getState_SpecialPad(), mask:p.getState_SolderMaskAndPasteMaskExpansion()
    };
}
const pads = [];
for (const c of parts) {
    const contacts = await eda.pcb_PrimitiveComponent.getAllPinsByPrimitiveId(c.getState_PrimitiveId());
    for (const pad of contacts) pads.push(padState(pad, c.getState_Designator()));
}
const freePads = await eda.pcb_PrimitivePad.getAll();
for (const pad of freePads) pads.push(padState(pad, ""));
const traces = (await eda.pcb_PrimitiveLine.getAll()).map(l => ({
    net:net(l), layer:layer(l), id:id(l), width:l.getState_LineWidth(),
    a:[l.getState_StartX(), l.getState_StartY()], b:[l.getState_EndX(), l.getState_EndY()]
}));
const vias = (await eda.pcb_PrimitiveVia.getAll()).map(v => ({
    net:net(v), id:id(v), xy:xy(v), drill:v.getState_HoleDiameter(),
    diameter:v.getState_Diameter(), kind:v.getState_ViaType(), mask:v.getState_SolderMaskExpansion()
}));
const extra = [];
for (const [kind, api] of [
    ["arc", eda.pcb_PrimitiveArc], ["fill", eda.pcb_PrimitiveFill],
    ["polyline", eda.pcb_PrimitivePolyline], ["pour", eda.pcb_PrimitivePour],
    ["text", eda.pcb_PrimitiveString], ["region", eda.pcb_PrimitiveRegion]
]) {
    for (const obj of await api.getAll()) {
        extra.push({kind, id:id(obj), layer:layer(obj)});
    }
}
// The autorouter exchange file is independent of getAll()'s object segmentation.
const f = await eda.pcb_ManufactureData.getAutoRouteJsonFile("ProbeSplit");
if (!f?.size) throw Error("未获得布线交换文件");
const route = JSON.parse((await f.text()).replace(/^\uFEFF/, ""));
return {
    name:project.friendlyName, pcb:pcb.name, version:await eda.sys_Environment.getEditorCurrentVersion(),
    pins, pads, traces, vias, extra, layers, drc, schDrc,
    ratlines:rat.total, ratItems:rat.items.length, route
};
