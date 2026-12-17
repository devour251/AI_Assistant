import type { WakeWordMatchResult } from './types.ts';

function normalizeSpeechText(input: string): string {
  return input
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function isValidWakeWordPhrase(phrase: string): boolean {
  const cleaned = normalizeSpeechText(phrase);
  return cleaned.length >= 3 && cleaned.length <= 40;
}

export function extractWakeWordCommand(
  transcript: string,
  configuredPhrase = 'hey assistant'
): WakeWordMatchResult {
  const normalizedPhrase = normalizeSpeechText(configuredPhrase || 'hey assistant');
  const normalizedTranscript = normalizeSpeechText(transcript);

  if (!normalizedPhrase || !normalizedTranscript) {
    return {
      detected: false,
      phraseConfigured: normalizedPhrase || 'hey assistant',
      commandText: '',
      exactWakeOnly: false,
    };
  }

  // Build tolerant word-boundary matcher (handles common STT phonetic hiccups for "hey")
  const phraseTokens = normalizedPhrase.split(' ');
  const patternParts = phraseTokens.map((tok, idx) => {
    const escaped = tok.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    if (idx === 0 && tok === 'hey') {
      return '(?:hey|hay)';
    }
    return `${escaped}s?`;
  });
  const regex = new RegExp(`(?:^|\\s)${patternParts.join('\\s+')}(?:\\s+(.*))?$`, 'i');
  const match = normalizedTranscript.match(regex);

  if (!match) {
    return {
      detected: false,
      phraseConfigured: normalizedPhrase,
      commandText: '',
      exactWakeOnly: false,
    };
  }

  const trailingCommand = (match[1] ?? '').trim();
  return {
    detected: true,
    phraseConfigured: normalizedPhrase,
    commandText: trailingCommand,
    exactWakeOnly: trailingCommand.length === 0,
  };
}
