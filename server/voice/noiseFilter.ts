import type { AudioSignalEvaluation, AudioSignalMetrics, VoiceErrorCode } from './types.ts';

const INAUDIBLE_TRANSCRIPT_PATTERNS = [
  /^\[?(inaudible|noise|background noise|static|silence|blank_audio|music)\]?$/i,
  /^(uh+|um+|hmm+|mm+|ah+|er+)$/i,
  /^[^a-zA-Z0-9\u0900-\u097F\u0C80-\u0CFF]+$/,
];

export interface ParsedWav {
  sampleRate: number;
  channels: number;
  bitsPerSample: number;
  samples: Float32Array;
  durationMs: number;
}

export function parseWavPcm(buffer: Buffer): ParsedWav | null {
  if (buffer.length < 44) return null;
  const riff = buffer.toString('ascii', 0, 4);
  const wave = buffer.toString('ascii', 8, 12);
  if (riff !== 'RIFF' || wave !== 'WAVE') return null;

  let offset = 12;
  let channels = 1;
  let sampleRate = 16000;
  let bitsPerSample = 16;
  let audioFormat = 1;
  let dataStart = -1;
  let dataSize = 0;

  while (offset + 8 <= buffer.length) {
    const chunkId = buffer.toString('ascii', offset, offset + 4);
    const chunkSize = buffer.readUInt32LE(offset + 4);
    const bodyStart = offset + 8;

    if (chunkId === 'fmt ' && bodyStart + 16 <= buffer.length) {
      audioFormat = buffer.readUInt16LE(bodyStart);
      channels = Math.max(1, buffer.readUInt16LE(bodyStart + 2));
      sampleRate = Math.max(8000, buffer.readUInt32LE(bodyStart + 4));
      bitsPerSample = buffer.readUInt16LE(bodyStart + 14);
    } else if (chunkId === 'data') {
      dataStart = bodyStart;
      dataSize = Math.min(chunkSize, Math.max(0, buffer.length - bodyStart));
      break;
    }

    offset = bodyStart + chunkSize + (chunkSize % 2);
  }

  if (audioFormat !== 1 || bitsPerSample !== 16 || dataStart < 0 || dataSize < 2) {
    return null;
  }

  const bytesPerFrame = channels * 2;
  const totalFrames = Math.floor(dataSize / bytesPerFrame);
  if (totalFrames <= 0) return null;

  const samples = new Float32Array(totalFrames);
  for (let i = 0; i < totalFrames; i += 1) {
    let mono = 0;
    for (let ch = 0; ch < channels; ch += 1) {
      const samplePos = dataStart + i * bytesPerFrame + ch * 2;
      if (samplePos + 2 <= buffer.length) {
        mono += buffer.readInt16LE(samplePos) / 32768;
      }
    }
    samples[i] = mono / channels;
  }

  return {
    sampleRate,
    channels,
    bitsPerSample,
    samples,
    durationMs: Math.round((totalFrames / sampleRate) * 1000),
  };
}

export function createWavFromPcmSamples(samples: Float32Array, sampleRate = 16000): Buffer {
  const dataSize = samples.length * 2;
  const buffer = Buffer.alloc(44 + dataSize);
  buffer.write('RIFF', 0, 'ascii');
  buffer.writeUInt32LE(36 + dataSize, 4);
  buffer.write('WAVE', 8, 'ascii');
  buffer.write('fmt ', 12, 'ascii');
  buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20);
  buffer.writeUInt16LE(1, 22);
  buffer.writeUInt32LE(sampleRate, 24);
  buffer.writeUInt32LE(sampleRate * 2, 28);
  buffer.writeUInt16LE(2, 32);
  buffer.writeUInt16LE(16, 34);
  buffer.write('data', 36, 'ascii');
  buffer.writeUInt32LE(dataSize, 40);

  for (let i = 0; i < samples.length; i += 1) {
    const clamped = Math.max(-1, Math.min(1, samples[i]));
    buffer.writeInt16LE(Math.round(clamped * 32767), 44 + i * 2);
  }
  return buffer;
}

export function createSyntheticToneWav(durationMs = 450, freqHz = 440, amplitude = 0.25, sampleRate = 16000): Buffer {
  const totalSamples = Math.max(160, Math.round((durationMs / 1000) * sampleRate));
  const samples = new Float32Array(totalSamples);
  for (let i = 0; i < totalSamples; i += 1) {
    const env = Math.min(1, i / 160, (totalSamples - i) / 160);
    samples[i] = Math.sin((2 * Math.PI * freqHz * i) / sampleRate) * amplitude * env;
  }
  return createWavFromPcmSamples(samples, sampleRate);
}

export function analyzeWavSignal(
  wav: ParsedWav,
  noiseSuppressionEnabled = true
): AudioSignalEvaluation {
  const { samples, durationMs, sampleRate } = wav;
  const total = samples.length;

  let sumSq = 0;
  let diffSumSq = 0;
  let peak = 0;
  let clippedCount = 0;

  for (let i = 0; i < total; i += 1) {
    const abs = Math.abs(samples[i]);
    sumSq += samples[i] * samples[i];
    if (i > 0) {
      const d = samples[i] - samples[i - 1];
      diffSumSq += d * d;
    }
    if (abs > peak) peak = abs;
    if (abs >= 0.985) clippedCount += 1;
  }

  const rms = Math.sqrt(sumSq / total);
  const diffRms = Math.sqrt(diffSumSq / Math.max(1, total - 1));
  const hfNoiseRatio = rms > 0.0001 ? diffRms / rms : 0;
  const clippedRatio = clippedCount / total;

  // Frame-level energy distribution to separate stationary noise from modulated speech
  const frameLen = Math.max(80, Math.round(sampleRate * 0.02));
  const frameRms: number[] = [];
  for (let start = 0; start < total; start += frameLen) {
    const end = Math.min(total, start + frameLen);
    let fSum = 0;
    for (let j = start; j < end; j += 1) {
      fSum += samples[j] * samples[j];
    }
    frameRms.push(Math.sqrt(fSum / Math.max(1, end - start)));
  }

  const sortedFrames = [...frameRms].sort((a, b) => a - b);
  const noiseFloor = sortedFrames[Math.max(0, Math.floor(sortedFrames.length * 0.2))] || 0.0001;
  const activeLevel = sortedFrames[Math.max(0, Math.floor(sortedFrames.length * 0.85))] || rms;
  const snrDb =
    noiseFloor > 0.00001 ? 20 * Math.log10(Math.max(activeLevel, 0.0001) / noiseFloor) : 40;

  const metrics: AudioSignalMetrics = {
    durationMs,
    rms: Number(rms.toFixed(4)),
    peak: Number(peak.toFixed(4)),
    snrDb: Number(snrDb.toFixed(2)),
    clippedRatio: Number(clippedRatio.toFixed(4)),
    sampleRate,
  };

  if (durationMs < 150 || rms < 0.008) {
    return {
      valid: false,
      isSilent: true,
      isNoisy: false,
      isClipped: false,
      metrics,
      reasonCode: 'no_speech',
      message: 'No clear speech was detected. Move closer to your microphone or type your message.',
    };
  }

  const isClipped = clippedRatio > 0.15;
  // Stationary broadband noise has a high steady floor, low active-to-floor contrast, and high HF roughness ratio
  const isNoisy =
    noiseSuppressionEnabled &&
    (isClipped || (noiseFloor > 0.06 && snrDb < 4.5 && hfNoiseRatio > 0.95));

  if (isNoisy) {
    return {
      valid: false,
      isSilent: false,
      isNoisy: true,
      isClipped,
      metrics,
      reasonCode: 'background_noise',
      message: isClipped
        ? 'Microphone input was distorted or too loud. Lower your mic gain and try again.'
        : 'Strong background noise masked your voice. Try moving to a quieter spot or typing instead.',
    };
  }

  return {
    valid: true,
    isSilent: false,
    isNoisy: false,
    isClipped: false,
    metrics,
  };
}

export function evaluateAudioPayload(
  audioBase64?: string,
  mimeType = 'audio/wav',
  noiseSuppressionEnabled = true
): AudioSignalEvaluation {
  if (!audioBase64 || !audioBase64.trim()) {
    return {
      valid: false,
      isSilent: true,
      isNoisy: false,
      isClipped: false,
      metrics: null,
      reasonCode: 'invalid_audio',
      message: 'Audio recording was empty. Hold the mic button and speak clearly.',
    };
  }

  const cleaned = audioBase64.includes(',') ? audioBase64.split(',').pop() || '' : audioBase64;
  let buffer: Buffer;
  try {
    buffer = Buffer.from(cleaned.trim(), 'base64');
  } catch {
    return {
      valid: false,
      isSilent: false,
      isNoisy: false,
      isClipped: false,
      metrics: null,
      reasonCode: 'invalid_audio',
      message: 'Audio clip could not be decoded.',
    };
  }

  if (buffer.length < 64) {
    return {
      valid: false,
      isSilent: true,
      isNoisy: false,
      isClipped: false,
      metrics: null,
      reasonCode: 'no_speech',
      message: 'Recording was too short to hear. Hold Speak a little longer.',
    };
  }

  if (mimeType.includes('wav') || (buffer.length >= 12 && buffer.toString('ascii', 0, 4) === 'RIFF')) {
    const wav = parseWavPcm(buffer);
    if (!wav) {
      return {
        valid: false,
        isSilent: false,
        isNoisy: false,
        isClipped: false,
        metrics: null,
        reasonCode: 'invalid_audio',
        message: 'WAV audio header was invalid or unsupported (expected 16-bit PCM).',
      };
    }
    return analyzeWavSignal(wav, noiseSuppressionEnabled);
  }

  // Non-WAV compressed audio (e.g., audio/webm) — pass basic non-empty check
  return {
    valid: true,
    isSilent: false,
    isNoisy: false,
    isClipped: false,
    metrics: null,
  };
}

export function evaluateTranscriptQuality(
  rawTranscript: string,
  confidence = 0.9,
  noiseSuppressionEnabled = true
): {
  accepted: boolean;
  cleanedTranscript: string;
  lowConfidence: boolean;
  errorCode?: VoiceErrorCode;
  message?: string;
} {
  const cleaned = rawTranscript.replace(/\s+/g, ' ').trim();
  if (!cleaned) {
    return {
      accepted: false,
      cleanedTranscript: '',
      lowConfidence: true,
      errorCode: 'no_speech',
      message: 'I could not catch what you said. Please try speaking again or type your message.',
    };
  }

  const strippedForPattern = cleaned.replace(/^[.,!?\s]+|[.,!?\s]+$/g, '');
  for (const pattern of INAUDIBLE_TRANSCRIPT_PATTERNS) {
    if (pattern.test(cleaned) || pattern.test(strippedForPattern)) {
      return {
        accepted: false,
        cleanedTranscript: cleaned,
        lowConfidence: true,
        errorCode: 'unclear_speech',
        message: 'Your speech was unclear or sounded like background noise. Please try again.',
      };
    }
  }

  const threshold = noiseSuppressionEnabled ? 0.42 : 0.3;
  if (Number.isFinite(confidence) && confidence < threshold) {
    return {
      accepted: false,
      cleanedTranscript: cleaned,
      lowConfidence: true,
      errorCode: 'unclear_speech',
      message: 'Background noise made your voice hard to understand. Please repeat clearly or switch to typing.',
    };
  }

  return {
    accepted: true,
    cleanedTranscript: cleaned,
    lowConfidence: false,
  };
}

export function stripMarkdownForSpeech(text: string): string {
  return text
    .replace(/```[\s\S]*?```/g, ' Code snippet omitted. ')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/[*_~>#]+/g, '')
    .replace(/\s+([!?,.;:])/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
}
