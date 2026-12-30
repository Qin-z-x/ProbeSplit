/* JLCEDA Pro's recorded two-layer 356A output only. Never infer units,
   join N/Cs, repair fields, or turn route comments into copper. */
const IpcInput = (() => {
  "use strict";
  const MAX_BYTES = 1024 * 1024;
  const STEP = 0.00254; // CUST 0, 0.1 mil. Keep integers until slicing is done.
  const headers = [
    /^C  Project Name:.{0,230}$/u,
    /^C  Board Name:.{0,230}$/u,
    /^C  PCB Name:.{0,230}$/u,
    /^C  Date:\d{4}\/\d{1,2}\/\d{1,2}$/,
    /^C  Time:\d{1,2}:\d{2}:\d{2}$/,
    "C  --------------- Layer Stackup --------------------",
    /^C  (TOP|Top Layer)$/,
    /^C  (BOTTOM|Bottom Layer)$/,
    "C  ------------- Replace The Group ------------------",
    "C  --------------------------------------------------",
    "P  JOB ",
    "P  CODE  UTF-8",
    "P  UNITS  CUST 0",
    "P  TITLE  ",
    "P  NUM   1.0",
    "P  REV   A",
    "P  VER   IPC-D-356A",
  ];
  function need(value, message, line) {
    if (!value) throw Error("IPC" + (line ? " 第 " + line + " 行" : "") + " · " + message);
  }
  function token(value, max, line, empty = false) {
    const text = value.trimEnd();
    need(
      (empty && !text) ||
        (text.length <= max && /^[A-Za-z0-9.+/$#:@-][A-Za-z0-9._+/$#:@-]*$/.test(text)),
      "字段为空、过长或含暂不识别的字符。请核对名称及列宽。",
      line,
    );
    return text;
  }
  const mm = (s) => Number(s) * STEP;
  function terminal(s, line) {
    need(
      s.length === 74 &&
        s[26] === "-" &&
        s[37] === "P" &&
        /^X[ -]\d{6}Y[ -]\d{6}X\d{4}Y(?:\d{4}| {4})(?:R(?:000|090|180|270)| {4}) S[0123]$/.test(
          s.slice(41),
        ),
      "焊盘记录错列、截断或含未支持的坐标、旋转或阻焊字段。",
      line,
    );
    const net = token(s.slice(3, 20), 14, line);
    const ref = token(s.slice(20, 26), 6, line, true);
    const pin = token(s.slice(27, 32), 5, line, true);
    const via = ref === "VIA" && !pin;
    const smd = s.startsWith("327"),
      access = s.slice(38, 41),
      mask = s.slice(72);
    const xy = [mm(s.slice(42, 49)), mm(s.slice(50, 57))];
    const drill = s.slice(32, 37);
    const width = mm(s.slice(58, 62)),
      size = s.slice(63, 67);
    const round = size === "    ";
    const height = round ? null : mm(size);
    const rotation = s.slice(67, 71);
    const angle = round ? 0 : Number(rotation.slice(1));
    need(
      width > 0 && (round ? rotation === "    " : height > 0 && rotation.startsWith("R")),
      "尺寸、旋转信息不完整。",
      line,
    );
    if (smd) {
      need(
        drill === "     " &&
          !via &&
          ((access === "A01" && mask === "S2") || (access === "A02" && mask === "S1")),
        "仅接收表面焊盘及对应的顶底面标记。",
        line,
      );
    } else {
      need(
        /^D\d{4}$/.test(drill) &&
          Number(drill.slice(1)) > 0 &&
          access === "A00" &&
          (via ? mask === "S3" && round && net !== "N/C" : mask === "S0"),
        "通孔或过孔的孔径、层或标识不符。",
        line,
      );
    }
    need(
      via || (pin && !pin.includes("_") && !ref.includes("_") && ref !== "VIA" && ref !== "TPJLC"),
      "缺少脚号，或位号和脚号的分隔方式有歧义。",
      line,
    );
    return {
      line,
      ref,
      pin,
      net,
      xy,
      kind: via ? "VIA" : smd ? "SMD" : "DIP",
      face: smd ? Number(access.at(-1)) : 0,
      bore: smd ? 0 : mm(drill.slice(1)),
      width,
      height,
      angle,
      name: via ? null : (ref || (access === "A02" ? "TPJLC2" : "TPJLC")) + "_" + pin,
    };
  }

  // Only verify the framing of 378/078. They do not describe the
  // connectivity we are trying to recover independently from Gerber.
  function track(s, line, continuable) {
    if (s.startsWith("378")) {
      token(s.slice(3, 18), 14, line);
      need(
        /^L0[12] X\d{1,6} X-?\d{1,6}Y-?\d{1,6}(?: +(?:X-?\d{1,6}(?:Y-?\d{1,6})?|Y-?\d{1,6}))* *$/.test(
          s.slice(18),
        ),
        "超出支持范围的走线记录。",
        line,
      );
    } else {
      need(
        continuable && /^078(?: +(?:X-?\d{1,6}(?:Y-?\d{1,6})?|Y-?\d{1,6}))+ *$/.test(s),
        "续行缺少前一段走线或含未知字段。",
        line,
      );
    }
  }
  function parse(bytes) {
    need(
      bytes instanceof Uint8Array && bytes.length > 0 && bytes.length <= MAX_BYTES,
      "请提供不超过 1 MiB 的原厂 .356a 文件。",
    );
    let text;
    try {
      text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    } catch {
      throw Error("IPC · 需要 UTF-8 编码的文本。");
    }
    need(
      !/[\x00-\x09\x0b\x0c\x0e-\x1f\x7f-\x9f\u2028\u2029\u202a-\u202e\u2066-\u2069]/u.test(text),
      "含控制字符，请重新导出。",
    );
    text = text.replace(/\r\n/g, "\n");
    need(
      !text.includes("\r") && (text.match(/\n/g) || []).length <= 12000,
      "换行异常或超过 12,000 行。",
    );
    const lines = text.split("\n");
    if (lines.at(-1) === "") lines.pop();
    need(
      lines.length <= 12000 && lines.every((s) => s.length > 0 && s.length <= 260),
      "存在空行、超长行或记录过多。",
    );
    headers.forEach((field, i) => {
      const val = lines[i];
      need(
        typeof val === "string" && (typeof field === "string" ? val === field : field.test(val)),
        i === 12
          ? "仅支持 CUST 0 坐标单位。"
          : i >= 6 && i <= 9
            ? "仅支持已验证的双层叠层，暂不读取别名替换表。"
            : "不符合已验证的嘉立创专业版导出头。",
        i + 1,
      );
    });
    need((lines[6] === "C  TOP") === (lines[7] === "C  BOTTOM"), "叠层名称不成对。");
    need(lines.at(-1) === "999", "缺少结束行，或结束行之后还有数据。");
    const frame =
      /^389BOARD_EDGE +X(\d{1,6})Y(\d{1,6}) X0Y0 X(\d{1,6}) +Y(\d{1,6}) +X0 +Y0 *$/.exec(
        lines.at(-2),
      );
    need(
      frame &&
        frame[1] === frame[2] &&
        Number(frame[1]) > 0 &&
        Number(frame[3]) > 0 &&
        Number(frame[4]) > 0,
      "需要从原点出发的单一矩形板框。",
      lines.length - 1,
    );
    const outline = [0, 0, mm(frame[3]), mm(frame[4])];
    const pads = [],
      vias = [],
      spots = new Set();
    let paths = 0,
      continuations = 0;
    for (let i = headers.length; i < lines.length - 2; i++) {
      const s = lines[i],
        line = i + 1;
      if (s.startsWith("378") || s.startsWith("078")) {
        track(s, line, paths > 0);
        if (s.startsWith("378")) paths++;
        else continuations++;
        continue;
      }
      need(
        !paths && (s.startsWith("317") || s.startsWith("327")),
        "未知类型、顺序异常或存在额外记录。",
        line,
      );
      const record = terminal(s, line);
      const [x, y] = record.xy;
      need(x > 0 && y > 0 && x < outline[2] && y < outline[3], "坐标超出矩形板框。", line);
      for (const side of record.face ? [record.face] : [1, 2]) {
        const key = side + ":" + x + "," + y;
        need(!spots.has(key), "出现同面同坐标的重复记录。", line);
        spots.add(key);
      }
      (record.kind === "VIA" ? vias : pads).push(record);
      need(pads.length <= 512 && vias.length <= 512, "最多读取 512 个焊盘和 512 个过孔。", line);
    }
    need(pads.length >= 2, "焊盘不足两个。");
    return { pads, vias, outline, paths, continuations, lines: lines.length };
  }
  return { MAX_BYTES, parse };
})();
if (typeof module !== "undefined" && module.exports) module.exports = IpcInput;
