// This helper receives only a packed tile, never the model or the whole song.
self.onmessage = ({ data: module }) => {
  const { memory, product } = new WebAssembly.Instance(module).exports;
  self.onmessage = ({ data: { buffer, rows, depth, columns } }) => {
    const a = 16;
    const b = a + rows * depth * 4;
    const c = b + depth * columns * 4;
    const end = c + rows * columns * 4;
    if (memory.buffer.byteLength < end)
      memory.grow(Math.ceil((end - memory.buffer.byteLength) / 65536));

    const bytes = new Uint8Array(memory.buffer);
    const descriptor = new Uint32Array(memory.buffer, 0, 2);
    descriptor[0] = c;
    descriptor[1] = rows;
    bytes.set(new Uint8Array(buffer, 0, end - a), a);
    product(0, a, b, rows, depth, columns);
    new Uint8Array(buffer).set(bytes.subarray(c, end), c - a);
    self.postMessage(buffer, [buffer]);
  };
  self.postMessage("ready");
};
