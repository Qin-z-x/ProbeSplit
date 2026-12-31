/* Exactly one worker and one immutable geometry snapshot per panel. */
const job = EditorStudy.create();
self.onmessage = async ({ data: { id, cmd, args } }) => {
  try {
    if (!["load", "configure", "enter", "revalidate", "compare", "terminals"].includes(cmd))
      throw Error("操作不支持");
    const value = await job[cmd](...args);
    self.postMessage({ id, value });
  } catch (error) {
    self.postMessage({
      id,
      error:
        /[\u4e00-\u9fff]/.test(error.message) && error.message.length < 245
          ? error.message
          : "未能读取制版文件，请检查版本和格式。",
    });
  }
};
