import { GoogleGenAI } from '@google/genai';
import {
  createSyntheticToneWav,
  evaluateAudioPayload,
  evaluateTranscriptQuality,
  stripMarkdownForSpeech,
} from './noiseFilter.ts';
import {
  VoiceEngineError,
  type SttRequest,
  type SttResult,
  type TtsRequest,
  type TtsResult,
  type VoiceProviderId,
  type VoiceProviderInfo,
} from './types.ts';

// Dedicated module-scope client with v1beta for Gemini audio transcription & TTS models
let cachedAudioAiKey = '';
let cachedAudioAiClient: GoogleGenAI | null = null;

function getSharedAudioAi(): GoogleGenAI | null {
  const apiKey = (process.env.GEMINI_API_KEY ?? '').trim();
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') return null;
  if (!cachedAudioAiClient || cachedAudioAiKey !== apiKey) {
    cachedAudioAiKey = apiKey;
    cachedAudioAiClient = new GoogleGenAI({
      apiKey,
      apiVersion: 'v1beta',
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
  }
  return cachedAudioAiClient;
}

export interface VoiceEngineProvider {
  readonly info: VoiceProviderInfo;
  transcribe(request: SttRequest): Promise<SttResult>;
  synthesize(request: TtsRequest): Promise<TtsResult>;
}

function classifyGeminiAudioError(err: unknown): VoiceEngineError {
  if (err instanceof VoiceEngineError) return err;
  const rawMessage = err instanceof Error ? err.message : String(err);
  const lower = rawMessage.toLowerCase();
  const status =
    typeof (err as { status?: unknown })?.status === 'number'
      ? (err as { status: number }).status
      : undefined;

  if (
    status === 401 ||
    status === 403 ||
    lower.includes('api_key') ||
    lower.includes('permission_denied')
  ) {
    return new VoiceEngineError({
      code: 'invalid_api_key',
      message: 'Gemini API key was rejected for audio processing. Switch to Local Voice Engine or check GEMINI_API_KEY.',
      provider: 'gemini',
      statusCode: 401,
      retryable: false,
    });
  }
  if (status === 429 || lower.includes('quota') || lower.includes('resource_exhausted')) {
    return new VoiceEngineError({
      code: 'quota_exceeded',
      message: 'Gemini audio quota exceeded. Use the Local Voice Engine or wait a moment.',
      provider: 'gemini',
      statusCode: 429,
      retryable: true,
    });
  }
  if (lower.includes('timeout') || lower.includes('timed out')) {
    return new VoiceEngineError({
      code: 'recognition_timeout',
      message: 'Speech recognition timed out. Please try speaking again.',
      provider: 'gemini',
      statusCode: 504,
      retryable: true,
    });
  }
  return new VoiceEngineError({
    code: 'network_error',
    message: 'Cloud voice processing could not reach Gemini. Local voice mode remains available.',
    provider: 'gemini',
    statusCode: 503,
    retryable: true,
  });
}

export class LocalVoiceEngine implements VoiceProviderInfoImpl, VoiceEngineProvider {
  get info(): VoiceProviderInfo {
    return {
      id: 'local',
      displayName: 'Local Voice Engine (Web Speech / Windows SAPI)',
      description:
        'Runs speech recognition and text-to-speech locally in the desktop WebView/Windows audio stack whenever supported.',
      isLocal: true,
      supportsStt: true,
      supportsTts: true,
      configured: true,
      envVarName: null,
    };
  }

  async transcribe(request: SttRequest): Promise<SttResult> {
    const start = Date.now();
    const noiseSuppression = request.noiseSuppressionEnabled ?? true;

    let signalMetrics = null;
    if (request.audioBase64) {
      const sigEval = evaluateAudioPayload(
        request.audioBase64,
        request.mimeType || 'audio/wav',
        noiseSuppression
      );
      signalMetrics = sigEval.metrics;
      if (!sigEval.valid) {
        return {
          ok: false,
          transcript: '',
          confidence: 0,
          lowConfidence: true,
          noiseDetected: sigEval.isNoisy,
          engine: 'local-signal-gate',
          providerId: 'local',
          durationMs: Date.now() - start,
          signalMetrics,
          errorCode: sigEval.reasonCode || 'unclear_speech',
          message: sigEval.message || 'Could not detect clear speech.',
        };
      }
    }

    if (typeof request.clientTranscript === 'string') {
      const confidence = typeof request.confidence === 'number' ? request.confidence : 0.92;
      const quality = evaluateTranscriptQuality(
        request.clientTranscript,
        confidence,
        noiseSuppression
      );
      if (!quality.accepted) {
        return {
          ok: false,
          transcript: quality.cleanedTranscript,
          confidence,
          lowConfidence: true,
          noiseDetected: confidence < 0.42,
          engine: 'local-web-speech',
          providerId: 'local',
          durationMs: Date.now() - start,
          signalMetrics,
          errorCode: quality.errorCode || 'unclear_speech',
          message: quality.message,
        };
      }

      return {
        ok: true,
        transcript: quality.cleanedTranscript,
        confidence,
        lowConfidence: false,
        noiseDetected: false,
        engine: 'local-web-speech',
        providerId: 'local',
        durationMs: Date.now() - start,
        signalMetrics,
      };
    }

    // Audio uploaded without client Web Speech transcript & Gemini disabled
    return {
      ok: false,
      transcript: '',
      confidence: 0,
      lowConfidence: true,
      noiseDetected: false,
      engine: 'local-signal-gate',
      providerId: 'local',
      durationMs: Date.now() - start,
      signalMetrics,
      errorCode: 'unclear_speech',
      message:
        'Local browser speech recognition did not return words for this clip. Try speaking clearly or switch Voice Engine to Gemini Cloud Audio.',
    };
  }

  async synthesize(request: TtsRequest): Promise<TtsResult> {
    const cleanSpeech = stripMarkdownForSpeech(request.text);
    if (!cleanSpeech) {
      throw new VoiceEngineError({
        code: 'tts_unavailable',
        message: 'Nothing to speak.',
        provider: 'local',
        statusCode: 400,
        retryable: false,
      });
    }
    return {
      ok: true,
      text: request.text,
      speechText: cleanSpeech,
      audioBase64: null,
      mimeType: 'audio/wav',
      engine: 'local-speech-synthesis',
      providerId: 'local',
      useLocalTts: true,
    };
  }
}

interface VoiceProviderInfoImpl {
  readonly info: VoiceProviderInfo;
}

export class GeminiVoiceEngine implements VoiceEngineProvider {
  get info(): VoiceProviderInfo {
    const configured = Boolean(getSharedAudioAi());
    return {
      id: 'gemini',
      displayName: 'Gemini Cloud Audio',
      description:
        'Server-side transcription (gemini-3.5-transcribe) and neural speech synthesis (gemini-3.8-flash-lite-tts).',
      isLocal: false,
      supportsStt: true,
      supportsTts: true,
      configured,
      envVarName: 'GEMINI_API_KEY',
    };
  }

  async transcribe(request: SttRequest): Promise<SttResult> {
    const start = Date.now();
    const noiseSuppression = request.noiseSuppressionEnabled ?? true;

    const sigEval = evaluateAudioPayload(
      request.audioBase64,
      request.mimeType || 'audio/wav',
      noiseSuppression
    );
    if (!sigEval.valid && !request.clientTranscript) {
      return {
        ok: false,
        transcript: '',
        confidence: 0,
        lowConfidence: true,
        noiseDetected: sigEval.isNoisy,
        engine: 'gemini-3.5-transcribe',
        providerId: 'gemini',
        durationMs: Date.now() - start,
        signalMetrics: sigEval.metrics,
        errorCode: sigEval.reasonCode || 'unclear_speech',
        message: sigEval.message,
      };
    }

    const ai = getSharedAudioAi();
    if (!ai) {
      // If client Web Speech captured clean words while offline/no key, validate and return locally
      if (request.clientTranscript) {
        return new LocalVoiceEngine().transcribe(request);
      }
      throw new VoiceEngineError({
        code: 'missing_api_key',
        message:
          'GEMINI_API_KEY is not configured for cloud audio transcription. Switch to Local Voice Engine or configure GEMINI_API_KEY.',
        provider: 'gemini',
        statusCode: 503,
        retryable: false,
      });
    }

    if (!request.audioBase64) {
      return new LocalVoiceEngine().transcribe(request);
    }

    const rawBase64 = request.audioBase64.includes(',')
      ? request.audioBase64.split(',').pop() || ''
      : request.audioBase64;
    const mimeType = request.mimeType || 'audio/wav';

    try {
      const interaction = await ai.interactions.create({
        model: 'gemini-3.5-transcribe',
        input: [
          {
            type: 'audio',
            data: rawBase64.trim(),
            mime_type: mimeType,
          },
          {
            type: 'text',
            text: `Transcribe the spoken user instruction accurately in ${
              request.language || 'en-US'
            }. If the clip contains only silence or noise, reply with [INAUDIBLE].`,
          },
        ],
        store: false,
      });

      const rawText =
        (interaction as unknown as { output_text?: string }).output_text?.trim() || '';
      const quality = evaluateTranscriptQuality(rawText, 0.9, noiseSuppression);
      if (!quality.accepted) {
        return {
          ok: false,
          transcript: quality.cleanedTranscript,
          confidence: 0.25,
          lowConfidence: true,
          noiseDetected: true,
          engine: 'gemini-3.5-transcribe',
          providerId: 'gemini',
          durationMs: Date.now() - start,
          signalMetrics: sigEval.metrics,
          errorCode: quality.errorCode || 'unclear_speech',
          message: quality.message,
        };
      }

      return {
        ok: true,
        transcript: quality.cleanedTranscript,
        confidence: 0.95,
        lowConfidence: false,
        noiseDetected: false,
        engine: 'gemini-3.5-transcribe',
        providerId: 'gemini',
        durationMs: Date.now() - start,
        signalMetrics: sigEval.metrics,
      };
    } catch (err) {
      throw classifyGeminiAudioError(err);
    }
  }

  async synthesize(request: TtsRequest): Promise<TtsResult> {
    const cleanSpeech = stripMarkdownForSpeech(request.text);
    if (!cleanSpeech) {
      throw new VoiceEngineError({
        code: 'tts_unavailable',
        message: 'Nothing to speak.',
        provider: 'gemini',
        statusCode: 400,
        retryable: false,
      });
    }

    const ai = getSharedAudioAi();
    if (!ai) {
      // Graceful local SpeechSynthesis fallback
      return {
        ok: true,
        text: request.text,
        speechText: cleanSpeech,
        audioBase64: null,
        mimeType: 'audio/wav',
        engine: 'local-speech-synthesis-fallback',
        providerId: 'gemini',
        useLocalTts: true,
      };
    }

    try {
      const interaction = await ai.interactions.create({
        model: 'gemini-3.8-flash-lite-tts',
        input: [
          {
            type: 'text',
            text: cleanSpeech.slice(0, 1200),
            annotations: [
              {
                type: 'speech_metadata',
                style: 'Warm, clear, conversational desktop assistant',
              },
            ],
          },
        ],
        response_format: { type: 'audio' },
        generation_config: {
          speech_config: [
            {
              language: request.language || 'en-US',
              voice: (request.voice as 'Kore' | 'Puck' | 'Charon' | 'Fenrir' | 'Zephyr') || 'Kore',
            },
          ],
        },
        store: false,
      });

      const audio = (interaction as unknown as { output_audio?: { data?: string } }).output_audio;
      if (audio?.data) {
        return {
          ok: true,
          text: request.text,
          speechText: cleanSpeech,
          audioBase64: audio.data,
          mimeType: 'audio/wav',
          engine: 'gemini-3.8-flash-lite-tts',
          providerId: 'gemini',
          useLocalTts: false,
        };
      }

      return {
        ok: true,
        text: request.text,
        speechText: cleanSpeech,
        audioBase64: null,
        mimeType: 'audio/wav',
        engine: 'local-speech-synthesis-fallback',
        providerId: 'gemini',
        useLocalTts: true,
      };
    } catch (err) {
      throw classifyGeminiAudioError(err);
    }
  }
}

export class MockVoiceEngine implements VoiceEngineProvider {
  get info(): VoiceProviderInfo {
    return {
      id: 'mock',
      displayName: 'Offline Test Voice Engine',
      description: 'Deterministic offline STT and WAV TTS synthesizer for testing voice flows.',
      isLocal: true,
      supportsStt: true,
      supportsTts: true,
      configured: true,
      envVarName: null,
    };
  }

  async transcribe(request: SttRequest): Promise<SttResult> {
    const start = Date.now();
    const noiseSuppression = request.noiseSuppressionEnabled ?? true;

    if (request.simulatedScenario === 'timeout') {
      throw new VoiceEngineError({
        code: 'recognition_timeout',
        message: 'Speech recognition timed out waiting for speech.',
        provider: 'mock',
        statusCode: 504,
        retryable: true,
      });
    }

    if (request.simulatedScenario === 'background_noise') {
      return {
        ok: false,
        transcript: '',
        confidence: 0.22,
        lowConfidence: true,
        noiseDetected: true,
        engine: 'mock-stt',
        providerId: 'mock',
        durationMs: Date.now() - start,
        errorCode: 'background_noise',
        message: 'Strong background noise masked your voice. Try speaking closer or switch to typing.',
      };
    }

    if (request.simulatedScenario === 'unclear_speech') {
      return {
        ok: false,
        transcript: 'uh...',
        confidence: 0.28,
        lowConfidence: true,
        noiseDetected: false,
        engine: 'mock-stt',
        providerId: 'mock',
        durationMs: Date.now() - start,
        errorCode: 'unclear_speech',
        message: 'Your speech was unclear. Please repeat clearly or type your instruction.',
      };
    }

    let signalMetrics = null;
    if (request.audioBase64) {
      const sigEval = evaluateAudioPayload(
        request.audioBase64,
        request.mimeType || 'audio/wav',
        noiseSuppression
      );
      signalMetrics = sigEval.metrics;
      if (!sigEval.valid) {
        return {
          ok: false,
          transcript: '',
          confidence: 0,
          lowConfidence: true,
          noiseDetected: sigEval.isNoisy,
          engine: 'mock-stt',
          providerId: 'mock',
          durationMs: Date.now() - start,
          signalMetrics,
          errorCode: sigEval.reasonCode || 'unclear_speech',
          message: sigEval.message,
        };
      }
    }

    const candidate =
      typeof request.clientTranscript === 'string'
        ? request.clientTranscript
        : 'I want to apply for a student bus pass';
    const confidence = typeof request.confidence === 'number' ? request.confidence : 0.96;
    const quality = evaluateTranscriptQuality(candidate, confidence, noiseSuppression);

    if (!quality.accepted) {
      return {
        ok: false,
        transcript: quality.cleanedTranscript,
        confidence,
        lowConfidence: true,
        noiseDetected: confidence < 0.42,
        engine: 'mock-stt',
        providerId: 'mock',
        durationMs: Date.now() - start,
        signalMetrics,
        errorCode: quality.errorCode || 'unclear_speech',
        message: quality.message,
      };
    }

    return {
      ok: true,
      transcript: quality.cleanedTranscript,
      confidence,
      lowConfidence: false,
      noiseDetected: false,
      engine: 'mock-stt',
      providerId: 'mock',
      durationMs: Date.now() - start,
      signalMetrics,
    };
  }

  async synthesize(request: TtsRequest): Promise<TtsResult> {
    const cleanSpeech = stripMarkdownForSpeech(request.text);
    if (!cleanSpeech) {
      throw new VoiceEngineError({
        code: 'tts_unavailable',
        message: 'Text cannot be empty for speech synthesis.',
        provider: 'mock',
        statusCode: 400,
        retryable: false,
      });
    }
    const wavDuration = Math.min(1800, Math.max(250, cleanSpeech.length * 18));
    const wav = createSyntheticToneWav(wavDuration, 520, 0.2);
    return {
      ok: true,
      text: request.text,
      speechText: cleanSpeech,
      audioBase64: wav.toString('base64'),
      mimeType: 'audio/wav',
      engine: 'mock-wav-tts',
      providerId: 'mock',
      useLocalTts: false,
    };
  }
}

export class VoiceEngineRegistry {
  private readonly providers = new Map<VoiceProviderId, VoiceEngineProvider>();

  constructor() {
    this.register(new LocalVoiceEngine());
    this.register(new GeminiVoiceEngine());
    this.register(new MockVoiceEngine());
  }

  register(provider: VoiceEngineProvider): void {
    this.providers.set(provider.info.id, provider);
  }

  get(id: string): VoiceEngineProvider | undefined {
    return this.providers.get(id as VoiceProviderId);
  }

  listInfo(): VoiceProviderInfo[] {
    return Array.from(this.providers.values()).map((p) => p.info);
  }
}
