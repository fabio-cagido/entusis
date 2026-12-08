"use client";

export const AUDIO_COMPRESS_THRESHOLD_BYTES = 15 * 1024 * 1024; // 15 MB
const TARGET_SAMPLE_RATE = 22050;
const TARGET_KBPS = 64;
const ENCODE_CHUNK_SAMPLES = 1152 * 20; // 23.040 samples (~1s a 22.05 kHz) por ciclo
const AUDIO_EXT_RE = /\.(wav|m4a|ogg|webm|mp3|aac|flac|opus)$/i;

type Mp3EncoderCtor = new (
  channels: number,
  samplerate: number,
  kbps: number
) => {
  encodeBuffer(left: Int16Array, right?: Int16Array): Int8Array;
  flush(): Int8Array;
};

let cachedMp3Encoder: Mp3EncoderCtor | null = null;

async function getMp3Encoder(): Promise<Mp3EncoderCtor> {
  if (cachedMp3Encoder) return cachedMp3Encoder;

  // lamejs@1.2.1 possui módulos CommonJS que esperam MPEGMode, Lame e BitStream no escopo global em bundlers ESM/Turbopack
  const g = globalThis as Record<string, unknown>;
  if (!g.MPEGMode) {
    const mod = await import("lamejs/src/js/MPEGMode.js");
    g.MPEGMode = mod.default ?? mod;
  }
  if (!g.Lame) {
    const mod = await import("lamejs/src/js/Lame.js");
    g.Lame = mod.default ?? mod;
  }
  if (!g.BitStream) {
    const mod = await import("lamejs/src/js/BitStream.js");
    g.BitStream = mod.default ?? mod;
  }

  const lameMod = await import("lamejs");
  const lameNs = (lameMod as unknown as { default?: { Mp3Encoder?: Mp3EncoderCtor }; Mp3Encoder?: Mp3EncoderCtor });
  const Ctor = lameNs.Mp3Encoder ?? lameNs.default?.Mp3Encoder;
  if (!Ctor) {
    throw new Error("Não foi possível carregar o codificador MP3 (lamejs).");
  }
  cachedMp3Encoder = Ctor;
  return Ctor;
}

export function isAudioFile(file: Pick<File, "type" | "name">): boolean {
  const mime = (file.type || "").toLowerCase();
  if (mime.startsWith("audio/")) return true;
  return AUDIO_EXT_RE.test(file.name || "");
}

function yieldToMain(): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, 0);
  });
}

function floatToInt16Pcm(floatSamples: Float32Array): Int16Array {
  const pcm = new Int16Array(floatSamples.length);
  for (let i = 0; i < floatSamples.length; i++) {
    const s = Math.max(-1, Math.min(1, floatSamples[i]));
    pcm[i] = s < 0 ? Math.round(s * 32768) : Math.round(s * 32767);
  }
  return pcm;
}

function copyToUint8Array(buf: Int8Array): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(buf.length);
  for (let i = 0; i < buf.length; i++) {
    out[i] = buf[i] & 0xff;
  }
  return out;
}

/**
 * Comprime automaticamente arquivos de áudio maiores que 15 MB no navegador:
 * - Decodifica via AudioContext.decodeAudioData
 * - Converte para Mono (1 canal) e reamostra para 22.050 Hz via OfflineAudioContext
 * - Codifica em blocos MP3 a 64 kbps via lamejs sem travar a interface
 * Retorna o novo File .mp3 apenas se ficar menor que o original.
 */
export async function compressAudioIfNeeded(
  file: File,
  onProgress?: (pct: number) => void
): Promise<File> {
  if (typeof window === "undefined") return file;
  if (!isAudioFile(file) || file.size <= AUDIO_COMPRESS_THRESHOLD_BYTES) {
    return file;
  }

  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx || typeof OfflineAudioContext === "undefined") {
    return file;
  }

  let audioCtx: AudioContext | null = null;
  try {
    onProgress?.(5);
    const arrayBuffer = await file.arrayBuffer();

    audioCtx = new AudioCtx();
    const decodedBuffer = await audioCtx.decodeAudioData(arrayBuffer);
    onProgress?.(15);

    const targetLength = Math.max(1, Math.ceil(decodedBuffer.duration * TARGET_SAMPLE_RATE));
    const offlineCtx = new OfflineAudioContext(1, targetLength, TARGET_SAMPLE_RATE);
    const source = offlineCtx.createBufferSource();
    source.buffer = decodedBuffer;
    source.connect(offlineCtx.destination);
    source.start(0);

    const renderedBuffer = await offlineCtx.startRendering();
    onProgress?.(25);

    const monoFloat = renderedBuffer.getChannelData(0);
    const pcm = floatToInt16Pcm(monoFloat);
    const Mp3Encoder = await getMp3Encoder();
    const encoder = new Mp3Encoder(1, TARGET_SAMPLE_RATE, TARGET_KBPS);

    const mp3Chunks: Uint8Array<ArrayBuffer>[] = [];
    const totalSamples = pcm.length;

    for (let offset = 0; offset < totalSamples; offset += ENCODE_CHUNK_SAMPLES) {
      const end = Math.min(offset + ENCODE_CHUNK_SAMPLES, totalSamples);
      const chunk = pcm.subarray(offset, end);
      const encoded = encoder.encodeBuffer(chunk);
      if (encoded.length > 0) {
        mp3Chunks.push(copyToUint8Array(encoded));
      }

      const pct = Math.min(99, 25 + Math.round((end / totalSamples) * 74));
      onProgress?.(pct);
      await yieldToMain();
    }

    const flushed = encoder.flush();
    if (flushed.length > 0) {
      mp3Chunks.push(copyToUint8Array(flushed));
    }

    onProgress?.(100);

    const mp3Blob = new Blob(mp3Chunks, { type: "audio/mpeg" });
    if (mp3Blob.size === 0 || mp3Blob.size >= file.size) {
      return file;
    }

    const baseName = file.name.replace(/\.[^.]+$/, "") || "audio";
    return new File([mp3Blob], `${baseName}.mp3`, {
      type: "audio/mpeg",
      lastModified: file.lastModified,
    });
  } catch (err) {
    console.warn("[ayolia] Falha na compressão automática de áudio; mantendo arquivo original:", err);
    return file;
  } finally {
    if (audioCtx) {
      void audioCtx.close().catch(() => {});
    }
  }
}
