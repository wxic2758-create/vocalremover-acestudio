import { Rejected } from "./events.mjs";

export async function read(request, limit) {
  if (!request.body || Number(request.headers.get("content-length")) > limit) throw new Rejected();
  const reader = request.body.getReader();
  const bytes = new Uint8Array(limit);
  let i = 0;
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    if (i + value.length > limit) { await reader.cancel(); throw new Rejected(); }
    bytes.set(value,i);
    i += value.length;
  }
  try { return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes.subarray(0,i)); }
  catch { throw new Rejected(); }
}
