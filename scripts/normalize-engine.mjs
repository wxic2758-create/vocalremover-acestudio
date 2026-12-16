// Specialize Eigen's rank-3 normalization for the model's [F,C,T] tensors.
// Reuse its original output allocation and recursive variance reduction.
export function normalizeEngine(wat) {
  const anchor = /  \(func \$f262 \(type \$t6\)[\s\S]*?call \$f21\n/;
  if (!anchor.test(wat)) throw new Error("Normalization ABI mismatch");
  return wat.replace(anchor, header => normalize + header + `
    local.get $l26 i32.const 1 i32.eq
    local.get $l26 i32.const 512 i32.le_u local.get $l26 i32.const 3 i32.and i32.eqz i32.and i32.or
    local.get $l26 i32.const 0 i32.gt_s i32.and
    local.get $l10 i32.const 3 i32.and i32.eqz i32.and
    local.get $l10 local.get $l16 i32.mul i32.const 1 i32.gt_s i32.and if
      local.get $p0 i32.load local.get $p1 i32.load local.get $p2 i32.load local.get $p3 i32.load
      local.get $l26 local.get $l10 local.get $l16 call $normalize
      local.get $l4 i32.const 256 i32.add global.set $g0 return
    end
  `);
}

const four = emit => [0,1,2,3].map(emit).join("\n");
const normalize = `
  ;; For F>1, make a contiguous view of each frequency for the reductions.
  ;; Read in 4x4 tiles and borrow the as yet unwritten output as scratch.
  (func $transposeNorm (param $out i32) (param $src i32) (param $stride i32) (param $len i32)
    (local $x i32) (local $p i32) (local $q i32) (local $j i32)
    ${four(i => `(local $v${i} v128) (local $u${i} v128)`)}
    loop $rows
      local.get $src local.get $x i32.add local.set $p
      i32.const 0 local.set $j
      loop $columns
        ${four(i => `
          local.get $p v128.load local.set $v${i}
          local.get $p local.get $stride i32.add local.set $p`)}
        ${[0,2].map(i=>`
          local.get $v${i} local.get $v${i+1}
          i8x16.shuffle 0 1 2 3 16 17 18 19 4 5 6 7 20 21 22 23 local.set $u${i}
          local.get $v${i} local.get $v${i+1}
          i8x16.shuffle 8 9 10 11 24 25 26 27 12 13 14 15 28 29 30 31 local.set $u${i+1}
        `).join("\n")}
        local.get $out local.get $j i32.add local.set $q
        ${four(i => `
          local.get $q local.get $u${i>>1} local.get $u${(i>>1)+2}
          i8x16.shuffle ${i%2?"8 9 10 11 12 13 14 15 24 25 26 27 28 29 30 31":"0 1 2 3 4 5 6 7 16 17 18 19 20 21 22 23"}
          v128.store local.get $q local.get $len i32.add local.set $q`)}
        local.get $j i32.const 16 i32.add local.tee $j local.get $len i32.lt_u br_if $columns
      end
      local.get $out local.get $len i32.const 2 i32.shl i32.add local.set $out
      local.get $x i32.const 16 i32.add local.tee $x local.get $stride i32.lt_u br_if $rows
    end)

  (func $normalize (param $dst i32) (param $src i32) (param $gain i32) (param $bias i32)
      (param $f i32) (param $c i32) (param $t i32)
    (local $stats i32) (local $x i32) (local $stride i32) (local $row i32)
    (local $len i32) (local $n i32) (local $j i32) (local $i i32)
    (local $sum v128) (local $mean f32) (local $inverse f32)
    (local $a v128) (local $b v128)
    global.get $g0 i32.const 4176 i32.sub local.tee $stats global.set $g0
    local.get $f i32.const 2 i32.shl local.set $stride
    local.get $c local.get $t i32.mul local.tee $n i32.const 2 i32.shl local.set $len
    local.get $f i32.const 1 i32.eq if
      local.get $src local.set $row
    else
      local.get $dst local.get $src local.get $stride local.get $len call $transposeNorm
      local.get $dst local.set $row
    end
    loop $frequency
      v128.const i32x4 0 0 0 0 local.set $sum
      i32.const 0 local.set $j
      loop $reduce
        local.get $sum local.get $row local.get $j i32.add v128.load f32x4.add local.set $sum
        local.get $j i32.const 16 i32.add local.tee $j local.get $len i32.lt_u br_if $reduce
      end
      local.get $sum local.get $sum local.get $sum
      i8x16.shuffle 8 9 10 11 12 13 14 15 8 9 10 11 12 13 14 15
      f32x4.add local.tee $sum local.get $sum local.get $sum
      i8x16.shuffle 4 5 6 7 0 1 2 3 0 1 2 3 0 1 2 3
      f32x4.add f32x4.extract_lane 0 local.get $n f32.convert_i32_u f32.div local.set $mean
      local.get $stats local.get $mean f32.store offset=68
      local.get $stats local.get $row i32.store offset=72
      f32.const 1 local.get $stats i32.const 0 local.get $n call $f202
      f32.const 1 local.get $n i32.const 1 i32.sub f32.convert_i32_s f32.div f32.mul
      f32.const 0x1.4f8b58p-17 f32.add f32.sqrt f32.div local.set $inverse
      local.get $stats local.get $x i32.add local.get $mean f32.store offset=80
      local.get $stats local.get $x i32.add local.get $inverse f32.store offset=2128
      local.get $row local.get $len i32.add local.set $row
      local.get $x i32.const 4 i32.add local.tee $x local.get $stride i32.lt_u br_if $frequency
    end
    local.get $c i32.const 2 i32.shl local.set $c
    local.get $f i32.const 1 i32.eq if
      local.get $mean f32x4.splat local.set $a
      local.get $inverse f32x4.splat local.set $b
      loop $sequence
        i32.const 0 local.set $j
        loop $channels
          local.get $dst local.get $src v128.load local.get $a f32x4.sub local.get $b f32x4.mul
          local.get $gain local.get $j i32.add v128.load f32x4.mul
          local.get $bias local.get $j i32.add v128.load f32x4.add v128.store
          local.get $src i32.const 16 i32.add local.set $src
          local.get $dst i32.const 16 i32.add local.set $dst
          local.get $j i32.const 16 i32.add local.tee $j local.get $c i32.lt_u br_if $channels
        end
        local.get $t i32.const 1 i32.sub local.tee $t br_if $sequence
      end
    else
      loop $sequence2
        i32.const 0 local.set $j
        loop $channels2
          local.get $gain local.get $j i32.add v128.load32_splat local.set $a
          local.get $bias local.get $j i32.add v128.load32_splat local.set $b
          i32.const 0 local.set $i
          loop $bins
            local.get $dst local.get $src v128.load
            local.get $stats local.get $i i32.add v128.load offset=80 f32x4.sub
            local.get $stats local.get $i i32.add v128.load offset=2128 f32x4.mul
            local.get $a f32x4.mul local.get $b f32x4.add v128.store
            local.get $src i32.const 16 i32.add local.set $src
            local.get $dst i32.const 16 i32.add local.set $dst
            local.get $i i32.const 16 i32.add local.tee $i local.get $stride i32.lt_u br_if $bins
          end
          local.get $j i32.const 4 i32.add local.tee $j local.get $c i32.lt_u br_if $channels2
        end
        local.get $t i32.const 1 i32.sub local.tee $t br_if $sequence2
      end
    end
    local.get $stats i32.const 4176 i32.add global.set $g0)
`;
