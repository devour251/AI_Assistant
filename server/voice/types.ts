export type VoiceProviderId = 'local' | 'gemini' | 'mock';

export type MicPermissionState = 'unknown' | 'prompt' | 'granted' | 'denied' | 'unavailable';

export type VoiceErrorCode =
  | 'mic_permission_required'
  | 'mic_denied'
  | 'no_speech'
  | 'background_noise'
  | 'unclear_speech'
  | 'recognition_timeout'
  | 'network_error'
  | 'missing_api_key'
  | 'invalid_api_key'
  | 'quota_exceeded'
  | 'tts_unavailable'
  | 'invalid_audio'
  | 'provider_error';

export interface VoiceProviderInfo {
  id: VoiceProviderId;
  displayName: string;
  description: string;
  isLocal: boolean;
  supportsStt: boolean;
  supportsTts: boolean;
  configured: boolean;
  envVarName: string | null;
}

export interface AudioSignalMetrics {
  durationMs: number;
  rms: number;
  peak: number;
  snrDb: number;
  clippedRatio: number;
  sampleRate: number;
}

export interface AudioSignalEvaluation {
  valid: boolean;
  isSilent: boolean;
  isNoisy: boolean;
  isClipped: boolean;
  metrics: AudioSignalMetrics | null;
  reasonCode?: VoiceErrorCode;
  message?: string;
}

export interface SttRequest {
  audioBase64?: string;
  mimeType?: string;
  clientTranscript?: string;
  confidence?: number;
  language?: string;
  noiseSuppressionEnabled?: boolean;
  simulatedScenario?: string;
}

export interface SttResult {
  ok: boolean;
  transcript: string;
  confidence: number;
  lowConfidence: boolean;
  noiseDetected: boolean;
  engine: string;
  providerId: VoiceProviderId;
  durationMs: number;
  signalMetrics?: AudioSignalMetrics | null;
  errorCode?: VoiceErrorCode;
  message?: string;
}

export interface TtsRequest {
  text: string;
  language?: string;
  speechRate?: number;
  voice?: string;
}

export interface TtsResult {
  ok: boolean;
  text: string;
  speechText: string;
  audioBase64: string | null;
  mimeType: string;
  engine: string;
  providerId: VoiceProviderId;
  useLocalTts: boolean;
  errorCode?: VoiceErrorCode;
  message?: string;
}

export interface WakeWordMatchResult {
  detected: boolean;
  phraseConfigured: string;
  commandText: string;
  exactWakeOnly: boolean;
}

export class VoiceEngineError extends Error {
  code: VoiceErrorCode;
  statusCode: number;
  retryable: boolean;
  provider: VoiceProviderId;

  constructor(params: {
    code: VoiceErrorCode;
    message: string;
    provider: VoiceProviderId;
    statusCode?: number;
    retryable?: boolean;
  }) {
    super(params.message);
    this.name = 'VoiceEngineError';
    this.code = params.code;
    this.provider = params.provider;
    this.statusCode = params.statusCode ?? 400;
    this.retryable = params.retryable ?? true;
  }
}
