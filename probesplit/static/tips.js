/* Front and back use the same engineering coordinates. Artifacts contain no scripts. */
const ProbeTips = (() => {
  "use strict";
  const esc = (x) =>
    String(x)
      .replace(/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g, " ")
      .replace(
        /[&<>"']/g,
        (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c],
      );
  const ink = "#113b3b",
    green = "#007665";
  const number = (n) => Number(n.toFixed(4));
  const direction = (side) => (side === 2 ? -1 : 1);
  function transform(w, h, pan, scale, extent, flipped) {
    const mx = w / 2 + pan[0],
      my = h / 2 + pan[1],
      sign = flipped ? -1 : 1;
    const X = (x) => mx + sign * (x - extent.x) * scale;
    const Y = (y) => my - (y - extent.y) * scale;
    return { X, Y, xy: (x, y) => [extent.x + (sign * (x - mx)) / scale, extent.y - (y - my) / scale] };
  }
  function plan(model, pair, preferred = 1) {
    if (pair.length !== 2 || pair[0] === pair[1]) return null;
    const options = pair.map((name) => model.contacts[name]);
    if (options.some((x) => !x || (!x[1] && !x[2]))) return null;
    const order = [preferred, 3 - preferred];
    const common = order.filter((side) => options.every((x) => x[side]));
    const points = pair.map((name, i) => {
      const side = common[0] || order.find((n) => options[i][n]);
      return { name, side, ...options[i][side] };
    });
    let title =
      common.length === 2
        ? "顶底均可"
        : common[0] === 1
          ? "同测顶面"
          : common[0] === 2
            ? "同测底面"
            : "需双面接触";
    return { points, title };
  }
  function faceName(side) {
    return side === 1 ? "顶面 · X →" : "底面 · X ←";
  }
  function disk(p, t, x, y, diameter) {
    const sign = direction(t.side);
    const [kind, w, h] = p.shape;
    const a = (p.angle * Math.PI) / 180;
    const k =
      diameter /
      Math.max(
        Math.abs(w * Math.cos(a)) + Math.abs(h * Math.sin(a)),
        Math.abs(w * Math.sin(a)) + Math.abs(h * Math.cos(a)),
      );
    const width = w * k,
      height = h * k;
    const copper =
      kind === "ELLIPSE"
        ? `<ellipse rx="${width / 2}" ry="${height / 2}"/>`
        : `<rect x="${-width / 2}" y="${-height / 2}" width="${width}" height="${height}" rx="${kind === "OVAL" ? Math.min(width, height) / 2 : 0}"/>`;
    let hole = "";
    if (p.hole) {
      const hw = p.hole[1] * k,
        hh = p.hole.at(-1) * k;
      hole = `<rect x="${sign * p.offset[0] * k - hw / 2}" y="${-p.offset[1] * k - hh / 2}" width="${hw}" height="${hh}" rx="${Math.min(hw, hh) / 2}" fill="#123939"/>`;
    }
    const dx = sign * (t.xy[0] - p.xy[0]) * k,
      dy = -(t.xy[1] - p.xy[1]) * k;
    const radius = t.radius * k;
    return `<g transform="translate(${x} ${y})">
      <g transform="rotate(${-p.angle * sign})" fill="#f7c174">${copper}${hole}</g>
      <g transform="translate(${dx} ${dy})"><circle r="${radius}" fill="${green}" fill-opacity=".15" stroke="${green}" stroke-width="1.4" stroke-dasharray="3 2"/>
      <circle r="${Math.max(2.7, diameter * 0.05)}" fill="#ffffff" stroke="${ink}" stroke-width="1.2"/><circle r="${Math.max(1.4, diameter * 0.025)}" fill="${ink}"/></g></g>`;
  }
  function controls(board, result, checked) {
    const line = result.points
      .map((t, i) => {
        const p = board.pads.find((a) => a.label === t.name);
        const label = esc(t.name);
        const view = faceName(t.side);
        return `<button data-tip="${i}" aria-label="在板图定位 ${label} ${t.side === 1 ? "顶面" : "底面"}" title="在板图定位 ${label}">
         <span>${i + 1} · ${view}</span>
         <svg viewBox="0 0 102 80" aria-hidden="true">${disk(p, t, 51, 40, 65)}</svg>
         <b>${label}</b>
         <small>X ${t.xy[0].toFixed(4)}<br>Y ${t.xy[1].toFixed(4)}</small>
         <em>${p.hole ? "避孔落在焊环" : "焊盘中心"} ↗</em></button>`;
      })
      .join("");
    return `<div class="tip-grid">${line}</div><p>${checked ? "已核对铜、孔和开窗" : "快照估算，先核对开窗与钻孔"}。白心标落点，坐标沿用原设计，单位 mm。点小图定位。</p>`;
  }

  function text(x, y, str, size, weight = 500, fill = ink, anchor = "start", limit = 0) {
    // Fit long designators without altering the underlying names.
    const length = Array.from(String(str)).reduce(
      (n, c) => n + size * (c.charCodeAt(0) > 255 ? 1.04 : 0.66),
      0,
    );
    const width =
      limit && length > limit ? ` textLength="${limit}" lengthAdjust="spacingAndGlyphs"` : "";
    return `<text stroke="none" x="${x}" y="${y}" font-size="${size}" font-weight="${weight}" fill="${fill}" text-anchor="${anchor}"${width}>${esc(str)}</text>`;
  }
  function map(board, model, t, idx) {
    const side = t.side;
    const bounds = board.outline.reduce(
      ([a, b, c, d], [x, y]) => [Math.min(a, x), Math.max(b, x), Math.min(c, y), Math.max(d, y)],
      [Infinity, -Infinity, Infinity, -Infinity],
    );
    const [l, r, b, u] = bounds,
      s = Math.min(520 / (r - l), 292 / (u - b));
    const { X, Y } = transform(600, 330, [0, 0], s, { x: (l + r) / 2, y: (u + b) / 2 }, side === 2);
    const at = ([x, y]) => [number(X(x)), number(Y(y))].join(" ");
    const outline = board.outline.map(at).join(" L");
    let body = `<path d="M${outline} Z" stroke="#749c90" stroke-width="2" fill="#e1f0e9"/>`;
    for (const tr of board.traces) {
      if (tr.net !== model.net || tr.layer !== side) continue;
      body += `<path d="M${at(tr.a)} L${at(tr.b)}" fill="none" stroke="#719d95" stroke-width="${Math.max(1.4, number(s * tr.width))}" stroke-linecap="round"/>`;
    }
    for (const p of board.pads) {
      if (![side, 12].includes(p.layer)) continue;
      const [kind, w, h] = p.shape,
        w1 = number(w * s),
        h1 = number(h * s);
      body += `<g transform="translate(${at(p.xy)}) rotate(${-direction(side) * p.angle})" fill="${p.net === model.net ? ink : "#afc8be"}">`;
      if (kind === "ELLIPSE") body += `<ellipse rx="${w1 / 2}" ry="${h1 / 2}"/>`;
      else
        body += `<rect x="${-w1 / 2}" y="${-h1 / 2}" width="${w1}" height="${h1}" rx="${kind === "OVAL" ? Math.min(w1, h1) / 2 : 0}"/>`;
      body += "</g>";
    }
    const cx = number(X(t.xy[0])),
      cy = number(Y(t.xy[1]));
    const off = cx > 300 ? -51 : 51,
      up = cy > 165 ? -36 : 36;
    const color = idx ? "#af570a" : green;
    body += `<g transform="translate(${cx} ${cy})" stroke="${color}"><circle r="19" fill="none" stroke-width="3.5"/><circle r="5" fill="#fff" stroke-width="3"/>
     <path d="M${Math.sign(off) * 16} ${Math.sign(up) * 11} L${off} ${up}" stroke-width="2.5"/>
     <circle cx="${off}" cy="${up}" r="17" fill="${color}"/>
     ${text(off, up + 7, idx + 1, 21, 700, "white", "middle")}</g>`;
    return body;
  }
  function card(board, model, result) {
    const title = `${board.name} / ${model.net}`;
    let svg = `<svg xmlns="http://www.w3.org/2000/svg" width="280mm" height="192mm" viewBox="0 0 1400 960" role="img" font-family="Microsoft YaHei, Noto Sans CJK SC, sans-serif">
    <title>${esc(title)} · 落针卡</title><rect width="1400" height="960" fill="white"/>
    <rect width="1400" height="12" fill="${ink}"/>
    ${text(54, 76, "断点罗盘", 36, 750)}${text(222, 74, "PROBESPLIT    /    落针卡", 21, 650, green)}
    ${text(1346, 70, title, 30, 700, ink, "end", 785)}
    ${text(54, 125, result.title + "    ·    上边保持朝上，底面左右翻转。X、Y 沿用顶视工程坐标，单位 mm。", 22)}
    ${text(1346, 125, model.model.slice(0, 12), 21, 600, "#50706c", "end")}`;
    result.points.forEach((t, i) => {
      const p = board.pads.find((a) => a.label === t.name);
      const x = 54 + i * 662,
        color = i ? "#9c510c" : green;
      svg += `<g transform="translate(${x} 159)">
      <rect width="630" height="595" rx="18" fill="#f8fbf9" stroke="#bfd3cb" stroke-width="2"/>
      <circle cx="46" cy="44" r="23" fill="${color}"/>${text(46, 53, i + 1, 26, 700, "white", "middle")}
      ${text(87, 54, t.name, 30, 700, ink, "start", 315)}
      ${text(599, 52, faceName(t.side), 24, 650, color, "end")}
      <g transform="translate(15 83)">${map(board, model, t, i)}</g>
      <path d="M28 428 H602" stroke="#bfd3cb" stroke-width="2"/>
      ${disk(p, t, 100, 512, 127)}
      ${text(199, 479, "X  " + t.xy[0].toFixed(4), 23, 700, ink, "start", 187)}
      ${text(410, 479, "Y  " + t.xy[1].toFixed(4), 23, 700, ink, "start", 187)}
      ${text(199, 521, (p.hole ? "落在焊环，避开孔心" : "焊盘中心") + "  ·  R " + t.radius.toFixed(4), 21, 580, color)}
      ${text(199, 560, "白心为落点，虚线为建议区", 19, 500, "#436661")}</g>`;
    });
    svg += `<path d="M55 795 H1345" stroke="#bfd3cb" stroke-width="1.8"/>
     ${text(54, 847, "读数     □ 通      □ 断      □ 跳过", 26, 650)}
     ${text(580, 847, "复测   ________________           记录   ___________________", 23, 520)}
     ${text(54, 899, "仅限断电、未装件、无外接的双层裸板。图为方位示意，不能作钻孔或夹具模板。", 20, 600)}
     ${text(54, 933, (model.tips_checked ? "铜层、金属化钻孔、飞针表与阻焊开窗已经文件核对。" : "仅按快照估算。请核对钻孔及开窗。") + "落针区半径 R 未扣除加工或操作误差，接触不稳时先复测。", 18, 480, "#476962")}</svg>`;
    return svg;
  }
  function follow(view, pair) {
    // Single-pad focus is temporary. A new pair needs both layers in view.
    if (!view.focusedPair || view.focusedPair.every((p, i) => pair[i] === p)) return view;
    return { flipped: view.flipped, layer: 0, whole: false, zoom: 1, pan: [0, 0] };
  }
  return { plan, controls, transform, card, follow };
})();
if (typeof module !== "undefined") module.exports = ProbeTips;
