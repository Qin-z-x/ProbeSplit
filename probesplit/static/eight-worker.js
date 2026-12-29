/* This worker only consumes the bundled public ZIP. Never receives a URL. */
self.onmessage = async ({ data }) => {
  try {
    const result = await EightChecks.study(data, (phase) => self.postMessage({ phase }));
    self.postMessage({ result });
  } catch {
    self.postMessage({ failed: true });
  }
};
