// Only the pinned self-/cross-attention function. Preserve Eigen's FP32
// polynomial and row reduction trees, including order of operations.
export function attentionEngine(wat) {
  const start = wat.indexOf("  (func $f92 (type $t43)");
  const end = wat.indexOf("\n  (func ", start + 1);
  if (start < 0 || end < 0) throw new Error("Attention ABI mismatch");
  let body = wat.slice(start, end);
  function splice(first, last, replacement) {
    const i = body.indexOf(first);
    const j = body.indexOf(last, i);
    if (i < 0 || j <= i || i !== body.lastIndexOf(first)) throw new Error("Attention ABI mismatch at " + first);
    body = body.slice(0, i) + replacement + "\n" + body.slice(j);
  }

  // Both broadcasts repeat one contiguous vector. The generated scalar
  // loops take the remainder by the vector length for every index < length.
  for (const [loop, block, input] of [[238,239,32],[322,323,25]]) {
    splice("block $B" + block + "\n", "br_if $L" + loop + "\n", `
      local.get $p2 local.get $l${input} local.get $p1 i32.const 2 i32.shl memory.copy
      local.get $l22 i32.const 1 i32.add local.tee $l22 local.get $l24 i32.ne`);
  }
  // Softmax exp: the exponent has already been floored and clamped
  // to [-278,278]. Convert four at once, retaining the scalar NaN sentinel.
  const prefix = body.indexOf("loop $L256\n");
  const lower = body.indexOf("f32x4.abs", prefix);
  const dest = body.indexOf("local.get $p4", lower);
  if (prefix < 0 || lower <= prefix || dest <= lower || !body.slice(lower, dest).includes("block $B257"))
    throw new Error("Exponent ABI mismatch");
  body = body.slice(0, lower) + "drop\n" + body.slice(dest);
  splice("block $B261 (result i32)", "i32.const 2\n          i32x4.shr_s", `
      local.get $l114 i32x4.trunc_sat_f32x4_s
      v128.const i32x4 0x80000000 0x80000000 0x80000000 0x80000000
      local.get $l114 local.get $l114 f32x4.eq v128.bitselect local.tee $l115`);
  for (const [loop,name,out,src,rows,cols] of [
    [206, "rowMax", "l32", "l29", "p20", "l26"],
    [291, "rowSum", "l25", "l36", "l26", "l29"],
  ]) {
    const from = body.indexOf("loop $L" + loop + "\n");
    const to = body.indexOf("end", body.indexOf("br_if $L" + loop + "\n", from)) + 3;
    if (from < 0 || to <= from) throw new Error("Reduction ABI mismatch");
    body = body.slice(0, from) + `
      local.get $${rows} i32.const 15 i32.and local.get $${cols} i32.const 3 i32.and i32.or i32.eqz
      local.get $${cols} i32.const 8 i32.ge_s i32.and if
        local.get $${out} local.get $${src} local.get $${rows} local.get $${cols} call $${name}
      else
        ${body.slice(from, to)}
      end` + body.slice(to);
  }
  return wat.slice(0, start) + reduction("rowMax", "f32x4.pmax") + reduction("rowSum", "f32x4.add") + body + wat.slice(end);
}

// Reduce 16 adjacent rows in one pass through the columns, so a full
// cache line is used on each strided read. Match f92's reduction tree:
// column 0, then groups of (a+b)+(c+d), then the three remaining columns.
function reduction(name, op) {
  const each = f => [0,1,2,3].map(f).join("\n");
  return `
  (func $${name} (param $out i32) (param $src i32) (param $rows i32) (param $cols i32)
    (local $x i32) (local $y i32) (local $p i32) (local $q i32)
    (local $s i32) (local $t i32) (local $u i32)
    ${each(i=>`(local $r${i} v128)`)}
    local.get $rows i32.const 2 i32.shl local.set $s
    local.get $s i32.const 1 i32.shl local.set $t
    local.get $t local.get $s i32.add local.set $u
    loop $strip
      local.get $src local.get $x i32.add local.set $p
      ${each(i=>`local.get $p v128.load offset=${16*i} local.set $r${i}`)}
      local.get $p local.get $s i32.add local.set $p
      local.get $cols i32.const 2 i32.shr_u i32.const 1 i32.sub local.set $y
      loop $group
        ${each(i=>`local.get $r${i}
          local.get $p v128.load offset=${16*i}
          local.get $p local.get $s i32.add v128.load offset=${16*i} ${op}
          local.get $p local.get $t i32.add v128.load offset=${16*i}
          local.get $p local.get $u i32.add v128.load offset=${16*i} ${op}
          ${op} ${op} local.set $r${i}`)}
        local.get $p local.get $t i32.const 1 i32.shl i32.add local.set $p
        local.get $y i32.const 1 i32.sub local.tee $y br_if $group
      end
      local.get $out local.get $x i32.add local.set $q
      ${each(i=>`local.get $q local.get $r${i}
        local.get $p v128.load offset=${16*i} ${op}
        local.get $p local.get $s i32.add v128.load offset=${16*i} ${op}
        local.get $p local.get $t i32.add v128.load offset=${16*i} ${op} v128.store offset=${16*i}`)}
      local.get $x i32.const 64 i32.add local.tee $x local.get $s i32.lt_u br_if $strip
    end)
  `;
}
