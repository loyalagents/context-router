import { parseRequestJson } from "../../../../scripts/hcp/trial-protocol.mjs";

// Process exit and complete output are separate facts. Keep consuming bytes
// after refusal so a blocked writer cannot delay supervision or receipt of EOF.
export function frames(stream, max, accept, failed) {
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let line = "",
    invalid = false,
    ended = false;
  const { promise, resolve } = Promise.withResolvers();
  function reject() {
    if (!invalid) {
      invalid = true;
      failed();
    }
  }
  stream.on("data", (data) => {
    if (invalid) return;
    try {
      line += decoder.decode(data, { stream: true });
      for (;;) {
        const cut = line.indexOf("\n");
        const bytes = cut < 0 ? line : line.slice(0, cut);
        if (Buffer.byteLength(bytes) > max) throw Error();
        if (cut < 0) break;
        line = line.slice(cut + 1);
        accept(parseRequestJson(bytes));
      }
    } catch {
      reject();
    }
  });
  stream.on("error", reject);
  stream.on("end", () => {
    ended = true;
    try {
      if (line || decoder.decode()) reject();
    } catch {
      reject();
    }
    resolve(!invalid);
  });
  stream.on("close", () => {
    if (!ended) reject();
    resolve(ended && !invalid);
  });
  return promise;
}
