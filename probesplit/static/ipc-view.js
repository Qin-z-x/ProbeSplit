/* Single-file controller. A changed choice invalidates the entire session.
   A private comparison never writes into a link, storage or a network request. */
(() => {
  "use strict";
  const $ = (id) => document.getElementById(id);
  const show = (id, on) => {
    $(id).hidden = !on;
  };
  const text = (id, s) => {
    $(id).textContent = s;
  };
  const content = JSON.parse($("samples").textContent);
  const code = $("logic").textContent + "\n" + $("task").textContent;
  const decode = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
  const demos = {
    swap: [
      "两版各通 10 对，哪一对能认版？",
      "两个版本只对调 B1 和 A2 的去向。直接量这两点，能分清吗？",
    ],
    same: ["铜图没换，换回同版网表", "这次网表和待查制版包都来自换线版。再看 B1 和 C1。"],
    names: ["网名全变了，要返工吗？", "STAR 改叫 BUS3，另两组也改了名字。从一对焊盘开始核对。"],
    fork: [
      "四个点分成两组，先查哪一边？",
      "原版四点跨面相通。新版只保留两对同面连接。试着在下方用两枚标记覆盖所有差异。",
    ],
    copper: [
      "开路和搭桥恰好抵消",
      "对着同一颗 A2，另一支表笔先放 B2，再换到 B1。两次读数会说明什么？",
    ],
    loop: [
      "36 对都一样，少的铜在哪？",
      "对照待查和存档铜图的左下角。点下方少铜坐标，检查还有哪条路能通。",
    ],
    table: [
      "如果飞针表也跟着错了呢？",
      "人工反例。沿用 K03 真正导出的铜图，只把包内飞针表的四个 LINK 改成 STAR。",
    ],
    pulse: [
      "四个焊盘都叫 J1_7，怎么认？",
      "555 练习板按位置区分同名端点。样例中已核实 U2_7 未接，将这一处 N/C 单列。",
    ],
    practice: [
      "第十四区的测点属于哪一组？",
      "十六区练习板有 76 个焊盘。可放大找 E14，再从逐点记录里核对坐标。",
    ],
    original: [
      "从一份完整的原图开始",
      "存档网表与 K01 来自同一版布局。切到「拿错版本」时只换掉待查制版包。",
    ],
  };
  let ticket = 0,
    worker = null,
    timer = null,
    result = null,
    demo = null,
    privateMode = false,
    last = "swap",
    activePair = null;
  const probe = IpcProbe.mount((pair) => {
    activePair = pair.slice();
    show("copyStatus", false);
    text("copyStatus", "");
  });
  const game = IpcGame.mount((pair) => probe.jump(pair));
  const privateInputs = ["designFile", "jobFile", "baseFile"];
  function message(s = "", error = false) {
    text("message", s);
    $("message").classList.toggle("error", error);
    show("message", !!s);
    $("message").setAttribute("role", error ? "alert" : "status");
  }
  function stop() {
    clearTimeout(timer);
    timer = null;
    if (worker) {
      worker.terminate();
      worker = null;
    }
    show("cancel", false);
    $("run").disabled = false;
  }
  function clear() {
    ticket++;
    stop();
    result = null;
    demo = null;
    activePair = null;
    show("output", false);
    message();
    probe.set(null);
    game.set(null);
    IpcFindings.clear();
    text("copyStatus", "");
    show("copyStatus", false);
    show("share", false);
  }
  function clearFiles() {
    for (const id of privateInputs) $(id).value = "";
    $("isolate").checked = false;
    show("noBase", false);
  }
  function mode(local) {
    clear();
    clearFiles();
    privateMode = local;
    show("files", local);
    show("intro", !local);
    show("practiceLinks", !local);
    text("mine", local ? "返回公开样板" : "核对自己的文件");
    $("mine").setAttribute("aria-expanded", String(local));
  }
  function save(name, bytes, type = "application/octet-stream") {
    const link = document.createElement("a");
    const objectURL = URL.createObjectURL(new Blob([bytes], { type }));
    link.href = objectURL;
    link.download = name;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(objectURL), 15000);
  }
  function present(data, tag, requested, items) {
    const demoShort = tag && !["pulse", "practice"].includes(tag);
    const label = (i) => (demoShort ? data.aligned.pads[i].ref : data.board.pins[i].label);
    demo = tag;
    result = data;
    show("output", true);
    show("share", !!tag);
    message();
    probe.set(data, tag, label, requested);
    game.set(data, label);
    const names = items
      ? Object.fromEntries(Object.entries(items).map(([k, t]) => [k, t.name]))
      : null;
    IpcFindings.render(data, tag, probe, label, names);
    if (items)
      for (const [key, item] of Object.entries(items)) {
        const b = document.createElement("button");
        b.textContent = { ipc: "网表", zip: "待查", reference: "存档" }[key] + " · " + item.name;
        b.onclick = () => save(item.name, decode(item.value));
        $("downloads").append(b);
      }
  }
  function fail(id, reason) {
    if (id !== ticket) return;
    clear();
    message(reason, true);
  }
  function submit(id, buffers, isolate, tag = null, requested = null, items = null) {
    if (ticket !== id) return;
    const url = URL.createObjectURL(new Blob([code], { type: "text/javascript" }));
    try {
      worker = new Worker(url);
    } finally {
      URL.revokeObjectURL(url);
    }
    show("cancel", true);
    $("run").disabled = true;
    worker.onerror = (e) => {
      e.preventDefault();
      fail(id, "本地计算未能完成。请用新版浏览器打开离线文件，并检查是否允许 Worker。");
    };
    worker.onmessage = (event) => {
      if (ticket !== id) return;
      stop();
      if (event.data.error) {
        fail(id, event.data.error);
        return;
      }
      try {
        present(event.data.data, tag, requested, items);
      } catch (e) {
        fail(id, "显示失败。请刷新后重试。");
      }
    };
    timer = setTimeout(() => fail(id, "本次计算超过 30 秒，已停止。请复核文件范围。"), 30000);
    worker.postMessage(
      { ...buffers, isolate },
      Object.values(buffers).map((b) => b.buffer),
    );
  }
  function sample(tag, requested = null) {
    mode(false);
    if (!Object.hasOwn(content.examples, tag) || !Object.hasOwn(demos, tag)) tag = "swap";
    last = tag;
    $("demo").value = tag;
    text("headline", demos[tag][0]);
    text("lead", demos[tag][1]);
    const [i, z] = content.examples[tag];
    const items = {
      ipc: { name: i + ".356a", value: content.ipc[i] },
      zip: { name: z + ".zip", value: content.zips[z] },
    };
    if (i === "SplitLab" && z !== "148-K01")
      items.reference = { name: "148-K01.zip", value: content.zips["148-K01"] };
    const id = ticket;
    message("正在读取原始文件并重建铜区…");
    try {
      const bytes = Object.fromEntries(
        Object.entries(items).map(([key, item]) => [key, decode(item.value)]),
      );
      submit(id, bytes, tag === "pulse", tag, requested, items);
    } catch (e) {
      fail(id, "公开样板未能打开。请在新版浏览器重新打开单页。");
    }
  }
  function fromLink() {
    const m = /^#([a-z]{3,12})(?:\.(\d{1,3})-(\d{1,3}))?$/.exec(location.hash);
    sample(m?.[1] || "swap", m?.[2] ? [Number(m[2]), Number(m[3])] : null);
  }
  function change(tag) {
    try {
      history.replaceState(null, "", "#" + tag);
    } catch {}
    sample(tag);
  }
  async function fileBytes(id) {
    const p = $(id).files[0],
      ipc = id === "designFile";
    if (!p) throw Error(ipc ? "请先选择存档 .356a。" : "请再选择待查 ZIP。");
    const limit = ipc ? IpcInput.MAX_BYTES : FabZip.MAX_BYTES;
    if (!p.size || p.size > limit || !(ipc ? /\.356a$/i : /\.zip$/i).test(p.name))
      throw Error(
        ipc ? "请使用不超过 1 MiB 的非空 .356a 文件。" : "请使用不超过 8 MiB 的非空 ZIP。",
      );
    let buf;
    try {
      buf = new Uint8Array(await p.arrayBuffer());
    } catch {
      throw Error("本机读取失败，请重新选择文件。");
    }
    if (buf.length !== p.size) throw Error("读取期间文件长度有变化。");
    return buf;
  }
  async function runOwn() {
    if (!privateMode) return;
    clear();
    const id = ticket;
    const isolate = $("isolate").checked,
      ref = $("baseFile").files.length > 0;
    message("正在本机读取，不会上传…");
    show("cancel", true);
    $("run").disabled = true;
    try {
      const [ipc, zip, reference] = await Promise.all([
        fileBytes("designFile"),
        fileBytes("jobFile"),
        ref ? fileBytes("baseFile") : null,
      ]);
      if (ticket !== id) return;
      const bytes = { ipc, zip };
      if (reference) bytes.reference = reference;
      submit(id, bytes, isolate);
    } catch (e) {
      fail(id, e.name === "Error" ? e.message : "本机计算启动失败。请检查浏览器对 Worker 的支持。");
    }
  }
  function edited() {
    clear();
    show("noBase", $("baseFile").files.length > 0);
    if ($("designFile").files.length && $("jobFile").files.length)
      message("文件已选。请按「在本机核对」重新计算。");
  }
  for (const id of privateInputs)
    $(id).onchange = () => {
      if (id === "designFile") $("isolate").checked = false;
      edited();
    };
  $("isolate").onchange = edited;
  $("noBase").onclick = () => {
    $("baseFile").value = "";
    edited();
  };
  $("run").onclick = runOwn;
  $("cancel").onclick = () => {
    clear();
    message("已停止计算。可换文件或重新选择样板。");
  };
  $("wipe").onclick = () => {
    clear();
    clearFiles();
    message("本页的文件选择与核对结果已清空。");
  };
  $("mine").onclick = () => {
    if (privateMode) change(last);
    else {
      mode(true);
      $("designFile").focus();
    }
  };
  $("leave").onclick = () => change(last);
  $("limitsButton").onclick = () => {
    $("limits").open = true;
    $("limits").scrollIntoView({ block: "start" });
  };
  $("demo").onchange = (e) => change(e.target.value);
  for (const b of document.querySelectorAll("[data-demo]"))
    b.onclick = () => {
      change(b.dataset.demo);
      $("intro").scrollIntoView({ block: "start" });
    };
  $("share").onclick = async () => {
    if (privateMode || !demo || !activePair) return;
    const url =
      "https://qin-z-x.github.io/ProbeSplit/ipc.html#" + demo + "." + activePair.join("-");
    const id = ticket,
      key = activePair;
    let ok = false;
    try {
      await navigator.clipboard.writeText(url);
      ok = true;
    } catch {}
    if (id === ticket && key === activePair) {
      show("copyStatus", true);
      text("copyStatus", (ok ? "已复制公开题链接　" : "请复制公开题链接　") + url);
    }
  };
  $("report").onclick = () => {
    if (!result) return;
    save(
      "ProbeSplit-ipc-report.json",
      JSON.stringify(IpcCheck.documentFor(result), null, 2) + "\n",
      "application/json",
    );
  };
  window.addEventListener("hashchange", () => {
    if (!privateMode) fromLink();
  });
  window.addEventListener("pagehide", () => {
    if (privateMode) {
      clear();
      clearFiles();
    } else stop();
  });
  window.addEventListener("pageshow", (e) => {
    if (e.persisted && !privateMode && !result) fromLink();
  });
  fromLink();
})();
