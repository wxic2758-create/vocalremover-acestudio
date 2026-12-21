// Split only whole groups of four packed columns. Each engine calls the same
// pinned Eigen function with the original reduction tree and FP32 rounding.
export function matrixEngine(wat) {
  const start = wat.indexOf("  (func $f208 (type $t12)");
  const end = wat.indexOf("\n  (func ", start + 1);
  const imports = wat.indexOf("  (func $v (type");
  if (start < 0 || end <= start || imports < 0 || imports >= start)
    throw new Error("Matrix product ABI mismatch");
  const product = wat.slice(start, end);
  const helper = `(module
    (type $t12 (func (param i32 i32 i32 i32 i32 i32)))
    (memory (export "memory") 4 129)
    ${product}
    (export "product" (func $f208)))`;
  const host = `
    (import "matrix" "start" (func $matrixStart (param i32 i32 i32 i32 i32 i32) (result i32)))
    (import "matrix" "join" (func $matrixJoin (result i32)))
`;
  const wrapper = `
  (func $f208 (type $t12) (param $out i32) (param $a i32) (param $b i32)
      (param $rows i32) (param $depth i32) (param $columns i32)
    (local $split i32) (local $descriptor i32)
    local.get $out local.get $a local.get $b local.get $rows local.get $depth local.get $columns
    call $matrixStart local.tee $split i32.eqz if
      local.get $out local.get $a local.get $b local.get $rows local.get $depth local.get $columns
      call $matrixSerial
    else
      local.get $out local.get $a local.get $b local.get $rows local.get $depth local.get $split
      call $matrixSerial
      call $matrixJoin i32.eqz if
        ;; Recompute only the helper's columns after a lost or failed reply.
        global.get $g0 i32.const 16 i32.sub local.tee $descriptor global.set $g0
        local.get $descriptor local.get $out i32.load
        local.get $out i32.load offset=4 local.get $split i32.mul i32.const 2 i32.shl i32.add i32.store
        local.get $descriptor local.get $out i32.load offset=4 i32.store offset=4
        local.get $descriptor local.get $a
        local.get $b local.get $split local.get $depth i32.mul i32.const 2 i32.shl i32.add
        local.get $rows local.get $depth local.get $columns local.get $split i32.sub call $matrixSerial
        local.get $descriptor i32.const 16 i32.add global.set $g0
      end
    end)
`;
  const leader = wat.slice(0, imports) + host + wat.slice(imports, start) + wrapper +
    product.replace("(func $f208 ", "(func $matrixSerial ") + wat.slice(end);
  return { leader, helper };
}
