// Pure PCM16 WAV encoder (browser & Node compatible).
export function encodeWavPcm16(
  channels: readonly Float32Array[],
  sampleRate: number,
): Blob {
  if (!channels.length || !channels[0].length) {
    throw new Error("Empty audio");
  }
  const numChannels = Math.min(2, channels.length);
  const frames = channels[0].length;
  const blockAlign = numChannels * 2;
  const byteRate = sampleRate * blockAlign;
  const dataBytes = frames * blockAlign;

  const header = new ArrayBuffer(44);
  const view = new DataView(header);
  const writeAscii = (offset: number, text: string) => {
    for (let i = 0; i < text.length; i++) {
      view.setUint8(offset + i, text.charCodeAt(i));
    }
  };
  writeAscii(0, "RIFF");
  view.setUint32(4, 36 + dataBytes, true);
  writeAscii(8, "WAVEfmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, byteRate, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, 16, true);
  writeAscii(36, "data");
  view.setUint32(40, dataBytes, true);

  const parts: BlobPart[] = [header];
  const chunkFrames = Math.min(frames, 262_144);
  const scratch = new ArrayBuffer(chunkFrames * blockAlign);
  const pcm = new DataView(scratch);

  for (let offset = 0; offset < frames; offset += chunkFrames) {
    const count = Math.min(chunkFrames, frames - offset);
    for (let ch = 0; ch < numChannels; ch++) {
      const src = channels[ch];
      for (let i = 0; i < count; i++) {
        const s = Math.max(-1, Math.min(1, src[offset + i] ?? 0));
        pcm.setInt16(
          i * blockAlign + ch * 2,
          Math.round(s * (s < 0 ? 32768 : 32767)),
          true,
        );
      }
    }
    parts.push(new Blob([new Uint8Array(scratch, 0, count * blockAlign)]));
  }
  return new Blob(parts, { type: "audio/wav" });
}

export function audioBufferToChannels(buffer: AudioBuffer): Float32Array[] {
  const count = Math.min(2, buffer.numberOfChannels);
  const out: Float32Array[] = [];
  for (let ch = 0; ch < count; ch++) {
    out.push(new Float32Array(buffer.getChannelData(ch)));
  }
  return out;
}

export function channelsToAudioBuffer(
  channels: readonly Float32Array[],
  sampleRate: number,
): AudioBuffer {
  const length = channels[0]?.length ?? 1;
  const ctx = new OfflineAudioContext(channels.length, length, sampleRate);
  const buffer = ctx.createBuffer(channels.length, length, sampleRate);
  for (let ch = 0; ch < channels.length; ch++) {
    buffer.getChannelData(ch).set(channels[ch]);
  }
  return buffer;
}
