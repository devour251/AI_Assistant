import type { MicPermissionState } from '../types/assistant';

interface BrowserSpeechRecognitionAlternative {
  transcript: string;
  confidence: number;
}

interface BrowserSpeechRecognitionResult {
  isFinal: boolean;
  length: number;
  0: BrowserSpeechRecognitionAlternative;
}

interface BrowserSpeechRecognitionEvent {
  resultIndex: number;
  results: ArrayLike<BrowserSpeechRecognitionResult>;
}

interface BrowserSpeechRecognitionErrorEvent {
  error: string;
  message?: string;
}

interface BrowserSpeechRecognition extends EventTarget {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  maxAlternatives: number;
  onresult: ((ev: BrowserSpeechRecognitionEvent) => void) | null;
  onerror: ((ev: BrowserSpeechRecognitionErrorEvent) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}

type SpeechRecognitionCtor = new () => BrowserSpeechRecognition;

function getSpeechRecognitionCtor(): SpeechRecognitionCtor | null {
  if (typeof window === 'undefined') return null;
  const win = window as unknown as {
    SpeechRecognition?: SpeechRecognitionCtor;
    webkitSpeechRecognition?: SpeechRecognitionCtor;
  };
  return win.SpeechRecognition ?? win.webkitSpeechRecognition ?? null;
}

function encodeMonoWavBase64(chunks: Float32Array[], sampleRate: number): string {
  const totalLen = chunks.reduce((acc, c) => acc + c.length, 0);
  const buffer = new ArrayBuffer(44 + totalLen * 2);
  const view = new DataView(buffer);

  const writeStr = (offset: number, s: string) => {
    for (let i = 0; i < s.length; i += 1) {
      view.setUint8(offset + i, s.charCodeAt(i));
    }
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + totalLen * 2, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, totalLen * 2, true);

  let offset = 44;
  for (const chunk of chunks) {
    for (let i = 0; i < chunk.length; i += 1) {
      const clamped = Math.max(-1, Math.min(1, chunk[i]));
      view.setInt16(offset, Math.round(clamped * 32767), true);
      offset += 2;
    }
  }

  const bytes = new Uint8Array(buffer);
  let binary = '';
  const step = 0x8000;
  for (let i = 0; i < bytes.length; i += step) {
    binary += String.fromCharCode(...bytes.subarray(i, i + step));
  }
  return btoa(binary);
}

export async function queryMicrophonePermission(): Promise<MicPermissionState> {
  if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
    return 'unavailable';
  }
  try {
    const perms = navigator.permissions;
    if (perms?.query) {
      const status = await perms.query({ name: 'microphone' as PermissionName });
      if (status.state === 'granted' || status.state === 'denied' || status.state === 'prompt') {
        return status.state;
      }
    }
  } catch {
    // Some WebViews do not implement Permissions API for microphone
  }
  return 'prompt';
}

export async function requestMicrophoneAccess(): Promise<{
  state: MicPermissionState;
  errorMessage?: string;
}> {
  if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
    return {
      state: 'unavailable',
      errorMessage: 'Microphone capture is unavailable in this browser or audio device.',
    };
  }
  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
      },
    });
    stream.getTracks().forEach((t) => t.stop());
    return { state: 'granted' };
  } catch (err) {
    const name = err instanceof Error ? err.name : '';
    if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
      return {
        state: 'denied',
        errorMessage:
          'Microphone permission was denied. Allow microphone access in Windows or browser settings, or continue typing.',
      };
    }
    if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
      return {
        state: 'unavailable',
        errorMessage: 'No microphone was found on this device. Connect a mic or use text input.',
      };
    }
    return {
      state: 'denied',
      errorMessage:
        'Microphone is busy or unavailable in another app. Close other audio apps or continue typing.',
    };
  }
}

export interface CaptureSessionCallbacks {
  language: string;
  noiseSuppressionEnabled: boolean;
  onLevels: (levels: number[]) => void;
  onInterimTranscript: (text: string) => void;
}

export interface CapturedVoiceResult {
  audioBase64: string;
  mimeType: string;
  clientTranscript?: string;
  confidence?: number;
  recognitionError?: string;
}

class DesktopVoiceController {
  private mediaStream: MediaStream | null = null;
  private audioCtx: AudioContext | null = null;
  private analyser: AnalyserNode | null = null;
  private processorNode: ScriptProcessorNode | null = null;
  private sourceNode: MediaStreamAudioSourceNode | null = null;
  private levelRafId: number | null = null;
  private recognition: BrowserSpeechRecognition | null = null;
  private pcmChunks: Float32Array[] = [];
  private sampleRate = 16000;
  private finalTranscript = '';
  private bestConfidence = 0.9;
  private recognitionError: string | undefined;
  private captureCallbacks: CaptureSessionCallbacks | null = null;
  private activeAudioElement: HTMLAudioElement | null = null;
  private speechCancelled = false;
  private wakeRecognition: BrowserSpeechRecognition | null = null;
  private wakeMonitorActive = false;
  private lastWakeTriggeredAt = 0;

  isCapturing(): boolean {
    return Boolean(this.mediaStream);
  }

  async startCapture(callbacks: CaptureSessionCallbacks): Promise<void> {
    this.stopWakeWordMonitor();
    await this.abortCapture();
    this.interruptSpeech();

    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      throw new Error('Microphone capture is not supported on this device.');
    }

    this.pcmChunks = [];
    this.finalTranscript = '';
    this.bestConfidence = 0.9;
    this.recognitionError = undefined;
    this.captureCallbacks = callbacks;

    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: callbacks.noiseSuppressionEnabled,
          autoGainControl: true,
        },
      });
    } catch (err) {
      const name = err instanceof Error ? err.name : '';
      if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
        throw new Error('Microphone permission denied. Allow microphone access or switch to text.');
      }
      if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
        throw new Error('No microphone detected. Plug in a microphone or switch to text.');
      }
      throw new Error('Could not open microphone stream. Check if another app is using it.');
    }

    this.mediaStream = stream;

    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    const ctx = new AudioCtx();
    this.audioCtx = ctx;
    this.sampleRate = ctx.sampleRate || 16000;

    const source = ctx.createMediaStreamSource(stream);
    this.sourceNode = source;

    const analyser = ctx.createAnalyser();
    analyser.fftSize = 64;
    analyser.smoothingTimeConstant = 0.65;
    this.analyser = analyser;

    // Capture raw PCM mono samples cleanly for local noise gate & fallback transcription
    const processor = ctx.createScriptProcessor(4096, 1, 1);
    this.processorNode = processor;
    processor.onaudioprocess = (ev) => {
      const data = ev.inputBuffer.getChannelData(0);
      this.pcmChunks.push(new Float32Array(data));
    };

    source.connect(analyser);
    analyser.connect(processor);
    processor.connect(ctx.destination);

    // Emit live frequency bar levels for real listening visual feedback
    const bins = new Uint8Array(analyser.frequencyBinCount);
    const updateMeter = () => {
      if (!this.analyser || !this.mediaStream) return;
      this.analyser.getByteFrequencyData(bins);
      const barCount = 8;
      const stride = Math.max(1, Math.floor(bins.length / barCount));
      const levels: number[] = [];
      for (let i = 0; i < barCount; i += 1) {
        let sum = 0;
        for (let j = 0; j < stride; j += 1) {
          sum += bins[i * stride + j] ?? 0;
        }
        levels.push(Math.min(1, Math.max(0.08, sum / (stride * 180))));
      }
      this.captureCallbacks?.onLevels(levels);
      this.levelRafId = window.requestAnimationFrame(updateMeter);
    };
    this.levelRafId = window.requestAnimationFrame(updateMeter);

    // Start local Web Speech Recognition alongside audio recording when supported
    const Ctor = getSpeechRecognitionCtor();
    if (Ctor) {
      try {
        const rec = new Ctor();
        rec.continuous = true;
        rec.interimResults = true;
        rec.lang = callbacks.language || 'en-US';
        rec.maxAlternatives = 1;
        rec.onresult = (event) => {
          let interim = '';
          let finalized = '';
          for (let i = 0; i < event.results.length; i += 1) {
            const res = event.results[i];
            const alt = res[0];
            if (!alt) continue;
            if (res.isFinal) {
              finalized += `${alt.transcript} `;
              if (typeof alt.confidence === 'number' && alt.confidence > 0) {
                this.bestConfidence = alt.confidence;
              }
            } else {
              interim += `${alt.transcript} `;
            }
          }
          if (finalized.trim()) {
            this.finalTranscript = finalized.trim();
          }
          const combined = `${this.finalTranscript} ${interim}`.trim();
          this.captureCallbacks?.onInterimTranscript(combined);
        };
        rec.onerror = (ev) => {
          if (ev.error === 'not-allowed') {
            this.recognitionError = 'mic_denied';
          } else if (ev.error === 'no-speech') {
            this.recognitionError = 'no_speech';
          } else if (ev.error === 'audio-capture') {
            this.recognitionError = 'audio_capture';
          } else if (ev.error === 'network') {
            this.recognitionError = 'network_error';
          }
        };
        rec.start();
        this.recognition = rec;
      } catch {
        this.recognition = null;
      }
    }
  }

  async stopCapture(): Promise<CapturedVoiceResult> {
    if (this.recognition) {
      try {
        this.recognition.stop();
      } catch {
        // Ignore stop errors
      }
      await new Promise((r) => setTimeout(r, 180));
    }

    const audioBase64 =
      this.pcmChunks.length > 0 ? encodeMonoWavBase64(this.pcmChunks, this.sampleRate) : '';
    const transcript = this.finalTranscript.trim() || undefined;
    const confidence = transcript ? this.bestConfidence : undefined;
    const recognitionError = this.recognitionError;

    await this.cleanupAudioGraph();

    return {
      audioBase64,
      mimeType: 'audio/wav',
      clientTranscript: transcript,
      confidence,
      recognitionError,
    };
  }

  async abortCapture(): Promise<void> {
    if (this.recognition) {
      try {
        this.recognition.abort();
      } catch {
        // Ignore
      }
      this.recognition = null;
    }
    await this.cleanupAudioGraph();
  }

  private async cleanupAudioGraph(): Promise<void> {
    if (this.levelRafId !== null) {
      window.cancelAnimationFrame(this.levelRafId);
      this.levelRafId = null;
    }
    if (this.processorNode) {
      try {
        this.processorNode.disconnect();
      } catch {
        // Ignore
      }
      this.processorNode.onaudioprocess = null;
      this.processorNode = null;
    }
    if (this.analyser) {
      try {
        this.analyser.disconnect();
      } catch {
        // Ignore
      }
      this.analyser = null;
    }
    if (this.sourceNode) {
      try {
        this.sourceNode.disconnect();
      } catch {
        // Ignore
      }
      this.sourceNode = null;
    }
    if (this.mediaStream) {
      this.mediaStream.getTracks().forEach((t) => t.stop());
      this.mediaStream = null;
    }
    if (this.audioCtx) {
      try {
        await this.audioCtx.close();
      } catch {
        // Ignore
      }
      this.audioCtx = null;
    }
    this.recognition = null;
    this.captureCallbacks?.onLevels([]);
    this.captureCallbacks = null;
  }

  async playSpeech(params: {
    speechText: string;
    audioBase64: string | null;
    mimeType: string;
    speechRate: number;
    language: string;
    onStart?: () => void;
    onEnd?: () => void;
  }): Promise<void> {
    this.interruptSpeech();
    this.speechCancelled = false;

    if (params.audioBase64) {
      await new Promise<void>((resolve) => {
        const audio = new Audio(`data:${params.mimeType};base64,${params.audioBase64}`);
        audio.playbackRate = Math.max(0.5, Math.min(2.0, params.speechRate || 1.0));
        this.activeAudioElement = audio;
        params.onStart?.();

        const finish = () => {
          if (this.activeAudioElement === audio) {
            this.activeAudioElement = null;
          }
          params.onEnd?.();
          resolve();
        };

        audio.onended = finish;
        audio.onerror = finish;
        audio.play().catch(finish);
      });
      return;
    }

    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      await new Promise<void>((resolve) => {
        try {
          window.speechSynthesis.cancel();
          const utterance = new SpeechSynthesisUtterance(params.speechText);
          utterance.lang = params.language || 'en-US';
          utterance.rate = Math.max(0.5, Math.min(2.0, params.speechRate || 1.0));
          let done = false;
          const finish = () => {
            if (done) return;
            done = true;
            params.onEnd?.();
            resolve();
          };
          utterance.onstart = () => {
            if (this.speechCancelled) {
              window.speechSynthesis.cancel();
              finish();
            } else {
              params.onStart?.();
            }
          };
          utterance.onend = finish;
          utterance.onerror = finish;
          params.onStart?.();
          window.speechSynthesis.speak(utterance);
        } catch {
          params.onEnd?.();
          resolve();
        }
      });
      return;
    }

    params.onEnd?.();
  }

  interruptSpeech(): void {
    this.speechCancelled = true;
    if (this.activeAudioElement) {
      try {
        this.activeAudioElement.pause();
        this.activeAudioElement.currentTime = 0;
      } catch {
        // Ignore
      }
      this.activeAudioElement = null;
    }
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // Ignore
      }
    }
  }

  startWakeWordMonitor(params: {
    phrase: string;
    language: string;
    onWakeDetected: (commandText: string, exactWakeOnly: boolean) => void;
    onError?: (reason: string) => void;
  }): boolean {
    this.stopWakeWordMonitor();
    const Ctor = getSpeechRecognitionCtor();
    if (!Ctor) return false;

    const cleanPhrase = (params.phrase || 'hey assistant')
      .toLowerCase()
      .replace(/[^\p{L}\p{N}\s]/gu, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (cleanPhrase.length < 3) return false;

    const tokens = cleanPhrase.split(' ');
    const pattern = new RegExp(
      `(?:^|\\s)${tokens
        .map((t, idx) =>
          idx === 0 && t === 'hey' ? '(?:hey|hay)' : `${t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}s?`
        )
        .join('\\s+')}(?:\\s+(.*))?$`,
      'i'
    );

    this.wakeMonitorActive = true;
    const launch = () => {
      if (!this.wakeMonitorActive || this.isCapturing()) return;
      try {
        const rec = new Ctor();
        rec.continuous = true;
        rec.interimResults = true;
        rec.lang = params.language || 'en-US';
        rec.maxAlternatives = 1;
        rec.onresult = (event) => {
          const now = Date.now();
          if (now - this.lastWakeTriggeredAt < 1500) return;
          for (let i = event.resultIndex; i < event.results.length; i += 1) {
            const res = event.results[i];
            const raw = res[0]?.transcript || '';
            const norm = raw
              .toLowerCase()
              .replace(/[^\p{L}\p{N}\s]/gu, ' ')
              .replace(/\s+/g, ' ')
              .trim();
            const match = norm.match(pattern);
            if (match && (res.isFinal || (match[1] ?? '').trim().length === 0)) {
              this.lastWakeTriggeredAt = now;
              const trailing = (match[1] ?? '').trim();
              this.stopWakeWordMonitor();
              params.onWakeDetected(trailing, trailing.length === 0);
              return;
            }
          }
        };
        rec.onerror = (ev) => {
          if (ev.error === 'not-allowed') {
            this.stopWakeWordMonitor();
            params.onError?.('Microphone permission denied for wake-word listener.');
          }
        };
        rec.onend = () => {
          if (this.wakeMonitorActive && !this.isCapturing()) {
            setTimeout(() => launch(), 350);
          }
        };
        rec.start();
        this.wakeRecognition = rec;
      } catch {
        this.wakeMonitorActive = false;
      }
    };

    launch();
    return true;
  }

  stopWakeWordMonitor(): void {
    this.wakeMonitorActive = false;
    if (this.wakeRecognition) {
      try {
        this.wakeRecognition.onend = null;
        this.wakeRecognition.abort();
      } catch {
        // Ignore
      }
      this.wakeRecognition = null;
    }
  }
}

export const desktopVoiceController = new DesktopVoiceController();
