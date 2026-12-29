/* Read a bounded subset of native Gerber archives. Never unpack to disk.
   PKWARE APPNOTE 4.3.7, 4.3.12, 4.3.16. No ZIP64, data descriptors,
   encrypted entries, split disks, recursive folders or partial extraction. */
const FabZip = (() => {
  "use strict";
  const names = Object.freeze({
    top: "Gerber_TopLayer.GTL",
    bottom: "Gerber_BottomLayer.GBL",
    outline: "Gerber_BoardOutlineLayer.GKO",
    pins: "FlyingProbeTesting.json",
    holes: "Drill_PTH_Through.DRL",
    vias: "Drill_PTH_Through_Via.DRL",
  });
  const maskKeys = new Map([
    ["Gerber_TopSolderMaskLayer.GTS", "topMask"],
    ["Gerber_BottomSolderMaskLayer.GBS", "bottomMask"],
  ]);
  const optional = new Set([
    "Gerber_TopSilkscreenLayer.GTO",
    "Gerber_BottomSilkscreenLayer.GBO",
    ...maskKeys.keys(),
    "Gerber_TopPasteMaskLayer.GTP",
    "Gerber_BottomPasteMaskLayer.GBP",
    "Gerber_DrillDrawingLayer.GDD",
    "Gerber_DocumentLayer.GDL",
    "PCB下单必读.txt",
  ]);
  const accepted = new Map(Object.entries(names).map(([key, name]) => [name, key]));
  const MAX_BYTES = 8 * 1024 * 1024;
  const MAX_FILE = 2 * 1024 * 1024;
  const MAX_EXPANDED = 12 * 1024 * 1024;
  function check(value, message) {
    if (!value) throw new Error(message);
  }
  const lookup = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let value = i;
    for (let j = 0; j < 8; j++) value = (value >>> 1) ^ (value & 1 ? 0xedb88320 : 0);
    lookup[i] = value;
  }
  function crc32(bytes) {
    let value = 0xffffffff;
    for (const b of bytes) value = (value >>> 8) ^ lookup[(value ^ b) & 255];
    return (value ^ 0xffffffff) >>> 0;
  }
  function decode(bytes) {
    try {
      return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    } catch {
      throw Error("文件编码不符合 UTF-8，未读取。");
    }
  }
  function directory(input) {
    check(
      input instanceof Uint8Array && input.length >= 22 && input.length <= MAX_BYTES,
      "请选择不超过 8 MiB 的原厂 ZIP。",
    );
    const view = new DataView(input.buffer, input.byteOffset, input.byteLength);
    const u16 = (i) => view.getUint16(i, true);
    const u32 = (i) => view.getUint32(i, true);
    const end = input.length - 22;
    check(
      u32(end) === 0x06054b50 && !u16(end + 20) && !u32(end + 4),
      "需要原厂单卷 ZIP，不支持注释、额外尾部或截断的文件。",
    );
    const count = u16(end + 10);
    const first = u32(end + 16);
    check(
      4 <= count &&
        count <= 24 &&
        u16(end + 8) === count &&
        first > 0 &&
        first + u32(end + 12) === end,
      "ZIP 成员数量或目录范围异常。",
    );
    const result = new Map();
    const intervals = [];
    let pos = first,
      total = 0;
    for (let i = 0; i < count; i++) {
      check(pos + 46 <= end && u32(pos) === 0x02014b50, "ZIP 目录有损坏。");
      const flags = u16(pos + 8),
        method = u16(pos + 10),
        crc = u32(pos + 16);
      const packed = u32(pos + 20),
        size = u32(pos + 24),
        length = u16(pos + 28),
        start = u32(pos + 42);
      const more = u16(pos + 30),
        comment = u16(pos + 32),
        disk = u16(pos + 34);
      const attrs = u32(pos + 38);
      check(
        (flags & ~0x0800) === 0 &&
          (method === 0 || method === 8) &&
          !disk &&
          !more &&
          !comment &&
          !(attrs & 16) &&
          (attrs >>> 28 === 0 || attrs >>> 28 === 8) &&
          length >= 1 &&
          length <= 96 &&
          pos + 46 + length <= end &&
          start + 30 + length <= first,
        "仅支持原厂的平铺目录、普通文件和 Store / Deflate 压缩。",
      );
      const bytes = input.subarray(pos + 46, pos + 46 + length);
      const name = decode(bytes);
      check(
        !bytes.includes(0) &&
          new TextEncoder().encode(name).length === length &&
          (flags === 0x800 || bytes.every((b) => b < 128)) &&
          (accepted.has(name) || optional.has(name)),
        "出现未支持的文件、额外图层或加工孔。请核对是否有内层、挖槽、非金属化孔或打包目录。",
      );
      check(!result.has(name), "ZIP 里同名文件出现多次。");
      total += size;
      check(
        size <= MAX_FILE &&
          total <= MAX_EXPANDED &&
          (method !== 0 || packed === size) &&
          (packed > 0 || size === 0),
        "压缩包长度异常，或单文件超过 2 MiB、解压总量超过 12 MiB。",
      );
      const begin = start + 30 + length,
        stop = begin + packed;
      check(
        u32(start) === 0x04034b50 &&
          flags === u16(start + 6) &&
          method === u16(start + 8) &&
          u32(start + 14) === crc &&
          packed === u32(start + 18) &&
          size === u32(start + 22) &&
          length === u16(start + 26) &&
          !u16(start + 28) &&
          stop <= first &&
          bytes.every((b, i) => b === input[start + 30 + i]),
        "ZIP 目录和文件头不一致。",
      );
      intervals.push([start, stop]);
      result.set(name, { method, crc, size, bytes: input.subarray(begin, stop) });
      pos += 46 + length;
    }
    intervals.sort((a, b) => a[0] - b[0]);
    check(
      pos === end &&
        intervals.at(-1)[1] === first &&
        intervals.every(([start], i) => start === (i ? intervals[i - 1][1] : 0)),
      "ZIP 的文件区间有空洞或重叠。",
    );
    for (const kind of ["top", "bottom", "outline", "pins"]) {
      check(
        result.has(names[kind]),
        "缺少 " + names[kind] + "。请使用嘉立创 EDA 专业版一键导出的双层制版包。",
      );
    }
    check(!result.has(names.vias) || result.has(names.holes), "缺少完整钻孔表，不能只用过孔分表。");
    return result;
  }
  async function inflate(row) {
    if (!row.method) return row.bytes;
    let filter;
    try {
      filter = new DecompressionStream("deflate-raw");
    } catch {
      throw Error("浏览器缺少 Deflate 解码。可换新版浏览器或在本机用命令行核对。");
    }
    // Bound the input to a transform call even when the header understates the
    // output size. Back pressure stops us early if an inflated chunk is too big.
    let offset = 0;
    const stream = new ReadableStream({
      pull(controller) {
        if (offset === row.bytes.length) {
          controller.close();
          return;
        }
        const end = Math.min(offset + 4096, row.bytes.length);
        controller.enqueue(row.bytes.subarray(offset, end));
        offset = end;
      },
    }).pipeThrough(filter);
    const reader = stream.getReader(),
      out = new Uint8Array(row.size);
    let length = 0;
    try {
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        if (length + value.length > out.length) throw Error();
        out.set(value, length);
        length += value.length;
      }
      if (length !== out.length) throw Error();
    } catch {
      try {
        await reader.cancel();
      } catch {
        /* Already closed. */
      }
      throw Error("解压失败。文件可能损坏，或实际长度和声明不一致。");
    } finally {
      reader.releaseLock();
    }
    return out;
  }
  async function read(input, withMasks = false) {
    const index = directory(input);
    const text = {},
      digests = {};
    for (const [name, row] of index) {
      const bytes = await inflate(row);
      check(crc32(bytes) === row.crc, "ZIP 成员的 CRC 不符，不能使用这份文件。");
      const key = accepted.get(name) ?? (withMasks === true && maskKeys.get(name));
      if (key) {
        text[key] = decode(bytes);
        digests[key] = row.crc.toString(16).padStart(8, "0");
      }
    }
    return { text, digests, count: index.size };
  }
  return { names, MAX_BYTES, crc32, directory, read };
})();
if (typeof module !== "undefined" && module.exports) module.exports = FabZip;
