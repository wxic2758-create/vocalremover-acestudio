// Build bounded-memory serial and JSPI variants of the pinned MIT runtime.
// Re-audit these insertion points before updating either WABT
// or the upstream binary. No changes to any model ops, weights or precision.
import { createHash } from "node:crypto";
import wabtFactory from "wabt";
import { tileDecoder } from "./tile-engine.mjs";
import { normalizeEngine } from "./normalize-engine.mjs";
import { attentionEngine } from "./attention-engine.mjs";
import { matrixEngine } from "./matrix-engine.mjs";

export async function windowEngine(bytes, { parallel = true, preview = false, matrix = false } = {}) {
  const pinned = "7a273398b3c3804d9ffaa10ec8c3baefe724afeb1d21aba44f2b887c3d7829e6";
  if (createHash("sha256").update(bytes).digest("hex") !== pinned)
    throw new Error("Unrecognized Demucs build. Review the window ABI.");
  const wabt = await wabtFactory();
  const original = wabt.readWasm(bytes, { readDebugNames: false });
  original.generateNames();
  original.applyNames();
  let wat = original.toText({ foldExprs: false, inlineExport: false });
  original.destroy();
  wat = tileDecoder(wat);
  wat = normalizeEngine(wat);
  wat = attentionEngine(wat);
  function before(anchor, code) {
    anchor = "\n" + anchor;
    code = "\n" + code;
    const index = wat.indexOf(anchor);
    if (index < 0 || index !== wat.lastIndexOf(anchor)) throw new Error("Window ABI mismatch at " + anchor);
    wat = wat.slice(0, index) + code + "\n" + wat.slice(index);
  }
  // The upstream pseudo-random shift is zero on its first invocation.
  // Reusing one instance across passes/blocks must preserve that alignment.
  before("    local.tee $l76\n    call $f59", "    drop i32.const 0");
  if (preview) {
    before("  (func $v (type", `
    (import "audition" "first" (func $first (param i32 i32 f32 f32)))`);
    // The first stride cannot receive later overlap. Read the actual
    // accumulated samples and divisor before freeing the first window.
    before("                  local.get $l19\n                  i32.load offset=732\n                  local.tee $p0\n                  if $I683", `
      local.get $l84 i32.eqz local.get $l75 i32.const 257985 i32.ge_u i32.and if
        local.get $l19 i32.load offset=72 local.get $l40 local.get $l116 local.get $l115 call $first
      end`);
  }
  function binary(source = wat) {
    const patched = wabt.parseWat("demucs-windows.wat", source);
    patched.validate();
    const result = patched.toBinary({}).buffer;
    patched.destroy();
    return result;
  }
  if (matrix) {
    const { leader, helper } = matrixEngine(wat);
    return { leader: binary(leader), helper: binary(helper) };
  }
  if (!parallel) return binary();

  before("  (func $v (type", `
    (import "windows" "receive" (func $receive (type $t9)))
    (import "windows" "publish" (func $publish (type $t5)))`);
  // x runs whole-song normalization and shift, then traverses the original
  // windows in order. l84 = index, l75 = length, l19 = stack frame.
  // l77 is the shifted stereo input, l55 its length. l86 is a contiguous
  // [2, length] slice. Helpers reuse that slice, never the whole song.
  // receive returns 0 for native work, a positive pointer for imported
  // stems, or a negative frame count for a fresh helper input.
  wat = wat.replace(/^  \(func \$x [^\n]+\n/m, header => header + "    (local $remote i32)\n");
  before("                  block $B271\n", `
    loop $reuse
      local.get $l110 local.set $l114
      local.get $l84 local.get $l75
      local.get $l77 i32.load local.get $l55 local.get $l86 i32.load
      call $receive local.set $remote
      block $noFusion
      local.get $remote i32.const 0 i32.gt_s
      if
        ;; Borrow the leader's reusable [4 sources, 2 channels, frames] tensor.
        local.get $l19 local.get $remote i32.store offset=732
        local.get $l19 i32.const 4 i32.store offset=736
        local.get $l19 i32.const 2 i32.store offset=740
        local.get $l19 local.get $l75 i32.store offset=744
      else
        local.get $remote i32.const 0 i32.lt_s
        if
          local.get $l86 i32.const 0 local.get $remote i32.sub
          local.tee $l75 i32.store offset=8
        end`);
  before("                  block $B673\n", `
        local.get $remote i32.const 0 i32.lt_s
        if
          local.get $l84 local.get $l75 local.get $l19 i32.load offset=732 call $publish
          br $noFusion
        end
      end
      ;; The original overlap-add and normalization run on the leader.`);
  before("                  local.get $l19\n                  i32.load offset=732\n                  local.tee $p0\n                  if $I683", `
      end
      ;; Only free tensors allocated by this instance, never borrowed ones.
      local.get $remote i32.const 0 i32.le_s if`);
  before("                  local.get $l86\n                  i32.load\n                  local.tee $p0\n                  if $I684", `
      end
      local.get $remote i32.const 0 i32.lt_s br_if $reuse
    end`);
  return binary();
}
