/* Bound file reads even if a CLI input changes while it is being opened. */
"use strict";
const fs = require("node:fs");
function regular(file, limit, suffix, reason) {
  if (typeof file !== "string" || !suffix.test(file)) throw Error(reason);
  const st = fs.lstatSync(file);
  if (!st.isFile() || st.size > limit) throw Error(reason);
  const fd = fs.openSync(file, "r");
  try {
    const same = (s) =>
      s.isFile() &&
      s.dev === st.dev &&
      s.ino === st.ino &&
      s.size === st.size &&
      s.mtimeMs === st.mtimeMs;
    if (!same(fs.fstatSync(fd))) throw Error(reason);
    const buf = Buffer.alloc(st.size + 1);
    let used = 0;
    while (used < buf.length) {
      const n = fs.readSync(fd, buf, used, buf.length - used, null);
      if (!n) break;
      used += n;
    }
    if (used !== st.size || !same(fs.fstatSync(fd))) throw Error("读取期间文件有变化。");
    return buf.subarray(0, used);
  } finally {
    fs.closeSync(fd);
  }
}
module.exports = { regular };
