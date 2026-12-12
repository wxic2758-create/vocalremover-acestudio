// Build an optional JSPI variant of the pinned MIT runtime. Leave the serial
// module intact. Re-audit these insertion points before updating either WABT
// or the upstream binary. No changes to any model ops, weights or precision.
import { createHash } from "node:crypto";
import wabtFactory from "wabt";

export async function windowEngine(bytes) {
  const pinned = "7a273398b3c3804d9ffaa10ec8c3baefe724afeb1d21aba44f2b887c3d7829e6";
  if (createHash("sha256").update(bytes).digest("hex") !== pinned)
    throw new Error("Unrecognized Demucs build. Review the window ABI.");
  const wabt = await wabtFactory();
  const original = wabt.readWasm(bytes, { readDebugNames: false });
  original.generateNames();
  original.applyNames();
  let wat = original.toText({ foldExprs: false, inlineExport: false });
  original.destroy();
  function before(anchor, code) {
    anchor = "\n" + anchor;
    code = "\n" + code;
    const index = wat.indexOf(anchor);
    if (index < 0 || index !== wat.lastIndexOf(anchor)) throw new Error("Window ABI mismatch at " + anchor);
    wat = wat.slice(0, index) + code + "\n" + wat.slice(index);
  }
  before("  (func $v (type", `
    (import "windows" "receive" (func $receive (type $t2)))
    (import "windows" "publish" (func $publish (type $t5)))`);
  // x runs whole-song normalization and shift, then traverses the original
  // windows in order. l84 = index, l75 = length, l19 = stack frame.
  wat = wat.replace(/^  \(func \$x [^\n]+\n/m, header => header + "    (local $remote i32)\n");
  before("                  block $B271\n", `
    local.get $l110 local.set $l114
    block $skip
      local.get $l84 local.get $l75 call $receive local.tee $remote
      i32.const -1 i32.eq br_if $skip
      local.get $remote
      if
        ;; Borrow the leader's reusable [4 sources, 2 channels, frames] tensor.
        local.get $l19 local.get $remote i32.store offset=732
        local.get $l19 i32.const 4 i32.store offset=736
        local.get $l19 i32.const 2 i32.store offset=740
        local.get $l19 local.get $l75 i32.store offset=744
      else`);
  before("                  block $B673\n", `
        local.get $l84 local.get $l75 local.get $l19 i32.load offset=732 call $publish
      end
      ;; The original overlap-add and normalization run on the leader.`);
  before("                  local.get $l19\n                  i32.load offset=732\n                  local.tee $p0\n                  if $I683", `
      local.get $remote br_if $skip`);
  before("                  local.get $l86\n                  i32.load\n                  local.tee $p0\n                  if $I684", "    end");
  const patched = wabt.parseWat("demucs-windows.wat", wat);
  patched.validate();
  const result = patched.toBinary({}).buffer;
  patched.destroy();
  return result;
}
