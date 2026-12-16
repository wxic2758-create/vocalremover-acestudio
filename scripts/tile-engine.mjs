// Pinned Demucs decoder. The original f117 materializes an im2col matrix
// of shape [4*(F+1)*T, 8*C]. Exactly two of the eight taps can contribute
// to any given row. Compute those products directly, in the same order.
export function tileDecoder(wat) {
  let sites = 0;
  const patched = wat.replace(/call \$f117\n([\s\S]*?)call \$f37\n/g, (_, setup) => {
    if (setup.includes("(func ") || !setup.includes("call $f38") || setup.includes("call $f117"))
      throw new Error("Decoder ABI mismatch");
    sites++;
    return "call $deferExpansion\n" + setup + "call $sparseProduct\n";
  });
  if (sites !== 8) throw new Error("Unexpected number of decoder products");
  let convolutions = 0;
  const bounded = patched.replace(/call \$f205\n([\s\S]*?)call \$f37\n/g, (_, setup) => {
    if (setup.includes("(func ") || !setup.includes("call $f38") || setup.includes("call $f205"))
      throw new Error("Convolution ABI mismatch");
    convolutions++;
    return "call $deferConv\n" + setup + "call $convProduct\n";
  });
  if (convolutions !== 4) throw new Error("Unexpected number of 3x3 convolutions");
  return bounded.replace("  (func $f117 (type", kernels + convolution + "\n  (func $f117 (type");
}

const four = emit => [0,1,2,3].map(emit).join("\n");
const kernels = `
  ;; Borrow the source descriptor until sparseProduct. f38 needs the original
  ;; dimensions to allocate the output, but never reads the expanded matrix.
  (func $deferExpansion (param $a i32) (param $src i32)
    local.get $a local.get $src i32.store
    local.get $a
    local.get $src i32.load offset=8 i32.const 1 i32.add i32.const 2 i32.shl
    local.get $src i32.load offset=12 i32.mul i32.store offset=4
    local.get $a local.get $src i32.load offset=4 i32.const 3 i32.shl i32.store offset=8)

  (func $sparseProduct (param $out i32) (param $pair i32)
    (local $a i32) (local $source i32) (local $w i32) (local $temp i32)
    (local $c i32) (local $f i32) (local $t i32) (local $n i32) (local $m i32)
    (local $depth i32) (local $kc i32) (local $packed i32) (local $zero i32)
    (local $r i32) (local $x i32) (local $y i32) (local $j i32) (local $b i32)
    (local $k i32) (local $end i32) (local $pos i32) (local $d i32)
    (local $v v128) (local $u v128) (local $scratch i32)
    ${four(i=>`(local $cur${i} i32) (local $prev${i} i32) (local $s${i} v128) (local $sum${i} v128)`)}
    local.get $pair i32.load local.tee $a i32.load local.set $source
    local.get $a i32.const 0 i32.store
    local.get $pair i32.load offset=4 local.set $w
    local.get $out i32.load offset=4 local.set $m
    local.get $out i32.load offset=8 local.set $n
    local.get $source i32.load offset=4 local.set $c
    local.get $source i32.load offset=8 local.set $f
    local.get $source i32.load offset=12 local.set $t
    local.get $c i32.const 3 i32.shl local.set $depth
    local.get $n i32.const 3 i32.and
    local.get $w i32.load offset=4 local.get $n i32.ne i32.or
    local.get $w i32.load offset=8 local.get $depth i32.ne i32.or
    local.get $t i32.const 1 i32.ne local.get $t i32.const 336 i32.ne i32.and i32.or
    if unreachable end
    global.get $g0 i32.const 32 i32.sub local.tee $temp global.set $g0
    ;; Replicate the Eigen reduction boundaries of the original 12-step tile.
    local.get $temp local.get $depth i32.store
    local.get $temp local.get $m local.get $t i32.const 1 i32.eq
      if (result i32) i32.const 1 else i32.const 28 end i32.div_u i32.store offset=4
    local.get $temp local.get $n i32.store offset=8
    local.get $temp local.get $temp i32.const 4 i32.add local.get $temp i32.const 8 i32.add call $f209
    local.get $temp i32.load i32.const 3 i32.shr_u local.set $kc
    ;; Pack weights as [4*N, 2*C] in panels of four output channels.
    local.get $depth local.get $n i32.mul i32.const 2 i32.shl
    local.tee $pos local.get $c i32.const 2 i32.shl i32.add
    local.get $n i32.const 6 i32.shl i32.add call $u local.tee $packed
    i32.eqz if unreachable end
    local.get $packed local.get $pos i32.add local.tee $zero i32.const 0
    local.get $c i32.const 2 i32.shl memory.fill
    local.get $zero local.get $c i32.const 2 i32.shl i32.add local.set $scratch
    local.get $temp local.get $w i32.load i32.store
    local.get $temp local.get $n i32.const 2 i32.shl i32.store offset=4
    local.get $packed local.get $temp local.get $c i32.const 1 i32.shl
    local.get $n i32.const 2 i32.shl call $f142
    loop $panel
      ;; For output row (4*f+j)*T+t only taps j and j+4 can contribute.
      ;; Thus both belong to the same (even/odd) accumulator in f208.
      ${four(i=>`
        local.get $r i32.const ${i} i32.add local.tee $pos
        local.get $t i32.div_u local.set $x
        local.get $pos local.get $t i32.rem_u local.get $f i32.mul local.get $x i32.add
        local.get $c i32.mul i32.const 2 i32.shl local.get $source i32.load i32.add local.set $y
        local.get $y local.get $zero local.get $x local.get $f i32.lt_u select local.set $cur${i}
        local.get $y local.get $c i32.const 2 i32.shl i32.sub local.get $zero
        local.get $x i32.const 1 i32.sub local.get $f i32.lt_u select local.set $prev${i}
      `)}
      local.get $packed local.set $b
      local.get $scratch local.set $d
      i32.const 0 local.set $j
      loop $columns
        i32.const 0 local.set $k
        ${four(i=>`v128.const i32x4 0 0 0 0 local.set $sum${i}`)}
        loop $block
          local.get $k local.get $kc i32.add local.tee $end local.get $c i32.gt_u if
            local.get $c local.set $end
          end
          ${four(i=>`v128.const i32x4 0 0 0 0 local.set $s${i}`)}
          loop $channels
            local.get $b v128.load local.set $v
            local.get $b v128.load offset=16 local.set $u
            local.get $k i32.const 2 i32.shl local.set $pos
            ${four(i=>`
              local.get $s${i}
              local.get $cur${i} local.get $pos i32.add v128.load32_splat local.get $v f32x4.mul f32x4.add
              local.get $prev${i} local.get $pos i32.add v128.load32_splat local.get $u f32x4.mul f32x4.add
              local.set $s${i}`)}
            local.get $b i32.const 32 i32.add local.set $b
            local.get $k i32.const 1 i32.add local.tee $k local.get $end i32.lt_u br_if $channels
          end
          ${four(i=>`local.get $sum${i} local.get $s${i} f32x4.add local.set $sum${i}`)}
          local.get $k local.get $c i32.lt_u br_if $block
        end
        ${four(i=>`local.get $d local.get $sum${i} v128.store offset=${16*i}`)}
        local.get $d i32.const 64 i32.add local.set $d
        local.get $j i32.const 1 i32.add local.tee $j local.get $n i32.lt_u br_if $columns
      end
      ;; Scatter this 4 x (4*N) panel to the original column-major output.
      i32.const 0 local.set $x
      loop $spatial
        local.get $r local.get $x i32.add local.tee $pos local.get $m i32.const 2 i32.shr_u i32.lt_u if
          local.get $pos local.get $t i32.div_u i32.const 2 i32.shl local.get $t i32.mul
          local.get $pos local.get $t i32.rem_u i32.add local.set $y
          local.get $scratch local.get $x i32.const 4 i32.shl i32.add local.set $b
          i32.const 4 local.set $j
          loop $tap
            local.get $out i32.load local.get $y i32.const 2 i32.shl i32.add local.set $d
            i32.const 0 local.set $k
            loop $store
              ${four(i=>`local.get $d local.get $b f32.load offset=${4*i} f32.store
                local.get $d local.get $m i32.const 2 i32.shl i32.add local.set $d`)}
              local.get $b i32.const 64 i32.add local.set $b
              local.get $k i32.const 4 i32.add local.tee $k local.get $n i32.lt_u br_if $store
            end
            local.get $y local.get $t i32.add local.set $y
            local.get $j i32.const 1 i32.sub local.tee $j br_if $tap
          end
        end
        local.get $x i32.const 1 i32.add local.tee $x i32.const 4 i32.lt_u br_if $spatial
      end
      local.get $r i32.const 4 i32.add local.tee $r local.get $m i32.const 2 i32.shr_u i32.lt_u br_if $panel
    end
    local.get $packed call $v
    local.get $temp i32.const 32 i32.add global.set $g0)
`;

const convolution = `
  (func $deferConv (param $a i32) (param $src i32)
    local.get $a local.get $src i32.store
    local.get $a local.get $src i32.load offset=8 local.get $src i32.load offset=12
    i32.mul i32.store offset=4
    local.get $a local.get $src i32.load offset=4 i32.const 9 i32.mul i32.store offset=8)

  ;; Populate one of the three neighboring frequency rows. At each channel
  ;; take the center time series once and shift by one to form the two sides.
  (func $populate (param $a i32) (param $source i32) (param $freq i32)
    (local $stride i32) (local $p i32) (local $q i32) (local $i i32) (local $c i32)
    local.get $source i32.load offset=4 local.set $c
    local.get $source i32.load offset=8 local.get $c i32.mul i32.const 2 i32.shl local.set $stride
    local.get $source i32.load local.get $freq local.get $c i32.mul i32.const 2 i32.shl i32.add local.set $p
    loop $channel
      local.get $freq local.get $source i32.load offset=8 i32.lt_u if
        local.get $p local.set $q
        i32.const 0 local.set $i
        loop $time
          ${four(i=>`local.get $a local.get $i i32.add local.get $q f32.load f32.store offset=${1344+4*i}
            local.get $q local.get $stride i32.add local.set $q`)}
          local.get $i i32.const 16 i32.add local.tee $i i32.const 1344 i32.lt_u br_if $time
        end
        local.get $a i32.const 0 i32.store
        local.get $a i32.const 4 i32.add local.get $a i32.const 1344 i32.add i32.const 1340 memory.copy
        local.get $a i32.const 2688 i32.add local.get $a i32.const 1348 i32.add i32.const 1340 memory.copy
        local.get $a i32.const 0 i32.store offset=4028
      else
        local.get $a i32.const 0 i32.const 4032 memory.fill
      end
      local.get $p i32.const 4 i32.add local.set $p
      local.get $a i32.const 12096 i32.add local.set $a
      local.get $c i32.const 1 i32.sub local.tee $c br_if $channel
    end)

  ;; f205 would allocate 9*C*F*336 floats and read the same inputs up
  ;; to nine times. Slide a [9*C, 336] tile along F instead. Preserve the
  ;; original Eigen block depth and destination stride, including at edges.
  (func $convProduct (param $out i32) (param $pair i32)
    (local $a i32) (local $source i32) (local $w i32) (local $tile i32)
    (local $n i32) (local $m i32) (local $k i32) (local $f i32)
    (local $c i32) (local $p i32) (local $d i32) (local $sizes i32)
    local.get $pair i32.load local.tee $a i32.load local.set $source
    local.get $a i32.const 0 i32.store
    local.get $pair i32.load offset=4 local.set $w
    local.get $out i32.load offset=4 local.set $m
    local.get $out i32.load offset=8 local.set $n
    local.get $a i32.load offset=8 local.set $k
    local.get $source i32.load offset=12 i32.const 336 i32.ne
    local.get $w i32.load offset=8 local.get $k i32.ne i32.or
    local.get $w i32.load offset=4 local.get $n i32.ne i32.or
    if unreachable end
    local.get $k i32.const 1344 i32.mul call $u local.tee $tile i32.eqz if unreachable end
    global.get $g0 i32.const 32 i32.sub local.tee $sizes global.set $g0
    local.get $sizes i64.const 0 i64.store
    local.get $sizes local.get $m i32.store offset=8
    local.get $sizes local.get $n i32.store offset=12
    local.get $sizes local.get $k i32.store offset=16
    local.get $sizes i32.const 16 i32.add local.get $sizes i32.const 8 i32.add
    local.get $sizes i32.const 12 i32.add call $f209
    local.get $out i32.load local.tee $d i32.const 0 local.get $m local.get $n i32.mul i32.const 2 i32.shl memory.fill
    local.get $tile local.get $source i32.const -1 call $populate
    local.get $tile i32.const 4032 i32.add local.get $source i32.const 0 call $populate
    loop $row
      local.get $tile i32.const 8064 i32.add local.get $source
      local.get $f i32.const 1 i32.add local.tee $f call $populate
      i32.const 336 local.get $n local.get $k local.get $tile i32.const 336
      local.get $w i32.load local.get $n local.get $d local.get $m local.get $sizes call $f263
      local.get $f local.get $source i32.load offset=8 i32.lt_u if
        local.get $tile local.set $p
        local.get $source i32.load offset=4 local.set $c
        loop $slide
          local.get $p local.get $p i32.const 4032 i32.add i32.const 8064 memory.copy
          local.get $p i32.const 12096 i32.add local.set $p
          local.get $c i32.const 1 i32.sub local.tee $c br_if $slide
        end
        local.get $d i32.const 1344 i32.add local.set $d
        br $row
      end
    end
    local.get $tile call $v
    local.get $sizes i32.const 32 i32.add global.set $g0)
`;
