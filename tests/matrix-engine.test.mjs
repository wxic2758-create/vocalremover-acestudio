import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import wabtFactory from "wabt";
import { matrixEngine } from "../scripts/matrix-engine.mjs";

const wabt = await wabtFactory();
const source = readFileSync(new URL("../public/audio-engine/demucs_free.wasm", import.meta.url));
const native = wabt.readWasm(source, { readDebugNames: false });
native.generateNames();
native.applyNames();
const original = native.toText({ foldExprs: false, inlineExport: false });
native.destroy();

const { leader, helper } = matrixEngine(original);
function compiled(text) {
  const ast = wabt.parseWat("matrix-test.wat", text);
  try {
    ast.validate();
    return new WebAssembly.Module(ast.toBinary({}).buffer);
  } finally {
    ast.destroy();
  }
}
const serial = new WebAssembly.Instance(compiled(helper)).exports;
// Instantiate the actual pinned transformation with the runtime's imports.
// Export the matrix entry point here to exercise success and failure directly.
const leaderModule = compiled(leader.replace(/\)\s*$/, '(export "matrixTest" (func $f208)))'));

function fixture(memory, rows, depth, columns, stride = rows + 4) {
  const a = 1024 * 1024, b = a + rows * depth * 4, c = b + depth * columns * 4;
  const end = c + stride * columns * 4;
  if (memory.buffer.byteLength < end)
    memory.grow(Math.ceil((end - memory.buffer.byteLength) / 65536));
  new Uint32Array(memory.buffer, 0, 2).set([c, stride]);
  const values = new Float32Array(memory.buffer);
  let seed = 17385;
  for (let i = a / 4; i < end / 4; i++) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    values[i] = (seed / 2 ** 31) - 1;
  }
  return { a, b, c, end, stride };
}

const supportsJSPI = typeof WebAssembly.Suspending === "function" && typeof WebAssembly.promising === "function";
for (const [label, mode, rows, depth, columns, split] of [
  ["successful helper with a depth remainder", "success", 48, 75, 64, 32],
  ["successful helpers with uneven tiles", "success", 48, 75, 64, 24],
  ["failed helper restores the other columns", "failure", 64, 128, 48, 16],
  ["serial fallback for an unsupported shape", "serial", 31, 77, 15, 0],
]) {
  test(label, { skip: !supportsJSPI }, async () => {
    const expected = fixture(serial.memory, rows, depth, columns);
    serial.product(0, expected.a, expected.b, rows, depth, columns);
    const result = new Uint8Array(serial.memory.buffer).slice(expected.c, expected.end);
    const external = Object.fromEntries(WebAssembly.Module.imports(leaderModule)
      .filter(({ module }) => module === "a").map(({ name }) => [name, () => 0]));
    let instance, input, joins = 0;
    const waiting = [];
    instance = new WebAssembly.Instance(leaderModule, {
      a: external,
      audition: { first() {} },
      matrix: {
        start(out, a, b, m, k, n) {
          assert.deepEqual([out, a, b, m, k, n], [0, input.a, input.b, rows, depth, columns]);
          if (mode === "serial") return 0;
          for (let offset = split; offset < columns; offset += split) {
            const width = Math.min(split, columns - offset);
            const peer = new WebAssembly.Instance(compiled(helper)).exports;
            const slot = fixture(peer.memory, rows, depth, width, rows);
            const from = new Float32Array(instance.exports.s.buffer);
            const to = new Float32Array(peer.memory.buffer);
            to.set(from.subarray(a / 4, b / 4), slot.a / 4);
            const packed = b / 4 + offset * depth;
            to.set(from.subarray(packed, packed + width * depth), slot.b / 4);
            for (let j = 0; j < width; j++) {
              const start = input.c / 4 + (offset + j) * input.stride;
              to.set(from.subarray(start, start + rows), slot.c / 4 + j * rows);
            }
            peer.product(0, slot.a, slot.b, rows, depth, width);
            waiting.push({ offset, width, samples: to.subarray(slot.c / 4, slot.end / 4) });
            // This tile finished, but a different helper failed before joining.
            if (mode === "failure") break;
          }
          return split;
        },
        join: new WebAssembly.Suspending(async () => {
          joins++;
          if (mode === "failure") return 0;
          const actual = new Float32Array(instance.exports.s.buffer);
          for (const { offset, width, samples } of waiting) {
            for (let j = 0; j < width; j++) {
              actual.set(samples.subarray(j * rows, (j + 1) * rows),
                input.c / 4 + (offset + j) * input.stride);
            }
          }
          return 1;
        }),
      },
    });
    input = fixture(instance.exports.s, rows, depth, columns);
    await WebAssembly.promising(instance.exports.matrixTest)(0, input.a, input.b, rows, depth, columns);
    assert.equal(joins, mode === "serial" ? 0 : 1);
    assert.deepEqual(new Uint8Array(instance.exports.s.buffer).slice(input.c, input.end), result);
  });
}
