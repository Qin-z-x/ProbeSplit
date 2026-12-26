// Only called on a newly created ECO directory, never on the source project.
const args = __CLI__.args;
const project = await eda.dmt_Project.getCurrentProjectInfo();
if (project?.friendlyName !== args.project || project.data.filter(b => b.pcb).length !== 1) {
    throw Error("工程不匹配，停止写入");
}
const pcb = project.data.find(b => b.pcb).pcb;
const tab = await eda.dmt_EditorControl.openDocument(pcb.uuid);
if (!tab || !(await eda.dmt_EditorControl.waitForDocumentReady(tab,30000))) {
    throw Error("PCB 未就绪");
}
const existing = await eda.pcb_PrimitivePad.getAll();
const traces = await eda.pcb_PrimitiveLine.getAll();
if (!traces.some(t => t.getState_Net()===args.net)) throw Error("找不到目标网络");
const units = mm => mm/0.0254;
const created = [];
for (const item of args.items) {
    if (![1,2].includes(item.layer) || existing.some(p=>String(p.getState_PadNumber())===item.pin)) {
        throw Error("探点编号重复或图层错误");
    }
    const d=units(args.diameter);
    const opening=units(0.05);
    // Shrinking by exactly a radius can leave a spurious zero-size flash
    // after the editor rounds the diameter and expansion separately.
    const noPaste=-units(100);
    // In our 4.1.140 bottom-layer trial, supplying bottomPasteMask alone
    // persisted null and the GBP still flashed 0.8 mm. These are unpopulated
    // test lands. Specify both paste fields, then audit the actual output side.
    const mask={topPasteMask:noPaste,bottomPasteMask:noPaste};
    if (item.layer===1) mask.topSolderMask=opening;
    else mask.bottomSolderMask=opening;
    const pad=await eda.pcb_PrimitivePad.create(
        item.layer,item.pin,units(item.xy[0]),units(item.xy[1]),0,["ELLIPSE",d,d],
        args.net,null,0,0,0,false,1,undefined,mask
    );
    if (!pad || pad.getState_PadType()!==1 || pad.getState_Net()!==args.net) {
        throw Error("无法创建 TEST 焊盘");
    }
    created.push({id:pad.getState_PrimitiveId(),pin:item.pin});
}
if (!(await eda.pcb_Document.save())) throw Error("PCB 保存失败");
const persisted=await eda.sch_SourceDocument.waitForPersistReady({
    projectId:project.uuid,timeoutMs:60000
});
if (!persisted.ok) throw Error("未确认落盘，请关闭后核对副本");
const drc=await eda.pcb_Drc.check(true,false,true);
const rat=await eda.pcb_Document.getRatlines();
return {created,drcGroups:drc.length,ratlines:rat.total};
