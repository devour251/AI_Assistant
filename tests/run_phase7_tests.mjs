import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { BrowserManager } from '../server/browser/manager.ts';
import {
  createSyntheticToneWav,
  createWavFromPcmSamples,
  evaluateAudioPayload,
  evaluateTranscriptQuality,
  stripMarkdownForSpeech,
} from '../server/voice/noiseFilter.ts';
import { VoiceEngineRegistry } from '../server/voice/providers.ts';
import { extractWakeWordCommand, isValidWakeWordPhrase } from '../server/voice/wakeWord.ts';

process.env.NODE_ENV = 'production';
const { createServer } = await import('../server.ts');

const DATA_DIR = path.resolve(process.cwd(), '.assistant_preview_data');

function cleanDataDir() {
  if (fs.existsSync(DATA_DIR)) {
    fs.rmSync(DATA_DIR, { recursive: true, force: true });
  }
}

async function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitForTask(baseUrl, headers, predicate, timeoutMs = 20000) {
  const started = Date.now();
  let lastTask = null;
  while (Date.now() - started < timeoutMs) {
    const res = await fetch(`${baseUrl}/api/tasks/current`, { headers });
    assert.equal(res.status, 200);
    const body = await res.json();
    lastTask = body.task;
    if (lastTask && predicate(lastTask)) {
      return lastTask;
    }
    await sleep(40);
  }
  throw new Error(
    `Timed out waiting for task. Last phase=${lastTask?.phase}, status=${lastTask?.statusMessage}`
  );
}

function makeNoisyWavBase64() {
  // Constant high-floor unmodulated broadband noise (high noise floor, low SNR)
  const samples = new Float32Array(16000 * 0.5);
  let seed = 1337;
  for (let i = 0; i < samples.length; i += 1) {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    const rand = (seed / 0x7fffffff) * 2 - 1;
    samples[i] = rand * 0.25;
  }
  return createWavFromPcmSamples(samples, 16000).toString('base64');
}

function makeClippedWavBase64() {
  const samples = new Float32Array(16000 * 0.4);
  for (let i = 0; i < samples.length; i += 1) {
    samples[i] = i % 20 < 10 ? 0.995 : -0.995;
  }
  return createWavFromPcmSamples(samples, 16000).toString('base64');
}

function runPhase7UnitTests() {
  // 1. Signal quality & background noise checks
  const silentWav = createSyntheticToneWav(450, 440, 0.0).toString('base64');
  const silentEval = evaluateAudioPayload(silentWav, 'audio/wav', true);
  assert.equal(silentEval.valid, false);
  assert.equal(silentEval.isSilent, true);
  assert.equal(silentEval.reasonCode, 'no_speech');

  const noisyEval = evaluateAudioPayload(makeNoisyWavBase64(), 'audio/wav', true);
  assert.equal(noisyEval.valid, false);
  assert.equal(noisyEval.isNoisy, true);
  assert.equal(noisyEval.reasonCode, 'background_noise');

  const clippedEval = evaluateAudioPayload(makeClippedWavBase64(), 'audio/wav', true);
  assert.equal(clippedEval.valid, false);
  assert.equal(clippedEval.isClipped, true);
  assert.equal(clippedEval.reasonCode, 'background_noise');

  const cleanWav = createSyntheticToneWav(500, 440, 0.28).toString('base64');
  const cleanEval = evaluateAudioPayload(cleanWav, 'audio/wav', true);
  assert.equal(cleanEval.valid, true);
  assert.ok(cleanEval.metrics && cleanEval.metrics.durationMs >= 450);

  // 2. Unclear speech / low confidence quality evaluation
  const fillerEval = evaluateTranscriptQuality('uh...', 0.9, true);
  assert.equal(fillerEval.accepted, false);
  assert.equal(fillerEval.errorCode, 'unclear_speech');

  const lowConfEval = evaluateTranscriptQuality('apply bus pass', 0.25, true);
  assert.equal(lowConfEval.accepted, false);
  assert.equal(lowConfEval.errorCode, 'unclear_speech');

  const goodTextEval = evaluateTranscriptQuality('  I want to   apply for a student bus pass  ', 0.93, true);
  assert.equal(goodTextEval.accepted, true);
  assert.equal(goodTextEval.cleanedTranscript, 'I want to apply for a student bus pass');

  // 3. Markdown stripping for natural TTS
  const spoken = stripMarkdownForSpeech('**Important:** Click [Submit](http://example.com) and run `ok`.');
  assert.equal(spoken, 'Important: Click Submit and run ok.');

  // 4. Configurable wake-word matching & splitting
  assert.equal(isValidWakeWordPhrase('hey assistant'), true);
  assert.equal(isValidWakeWordPhrase('hi'), false);

  const exactWake = extractWakeWordCommand('Hey, assistant!', 'hey assistant');
  assert.equal(exactWake.detected, true);
  assert.equal(exactWake.exactWakeOnly, true);
  assert.equal(exactWake.commandText, '');

  const inlineWake = extractWakeWordCommand('Hey assistant apply for a student bus pass', 'hey assistant');
  assert.equal(inlineWake.detected, true);
  assert.equal(inlineWake.exactWakeOnly, false);
  assert.equal(inlineWake.commandText, 'apply for a student bus pass');

  const customWake = extractWakeWordCommand('Computer what is a bonafide certificate', 'computer');
  assert.equal(customWake.detected, true);
  assert.equal(customWake.commandText, 'what is a bonafide certificate');

  const unrelated = extractWakeWordCommand('Open my browser and inspect this page', 'hey assistant');
  assert.equal(unrelated.detected, false);

  // 5. Modular voice engine registry sanity check
  const voiceReg = new VoiceEngineRegistry();
  assert.ok(voiceReg.get('local'));
  assert.ok(voiceReg.get('gemini'));
  assert.ok(voiceReg.get('mock'));

  console.log('PHASE7_UNIT_TESTS_PASSED');
}

async function runPhase7E2eAndApiTests() {
  cleanDataDir();
  const browserManager = new BrowserManager();
  const { server } = await createServer({ browserManager });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  try {
    const sessRes = await fetch(`${baseUrl}/api/session`);
    assert.equal(sessRes.status, 200);
    const { token } = await sessRes.json();
    const headers = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    };

    // 1. Default settings: voice starts in text mode, mic off, wake-word off
    const initSettingsRes = await fetch(`${baseUrl}/api/settings`, { headers });
    assert.equal(initSettingsRes.status, 200);
    const { settings: initSettings } = await initSettingsRes.json();
    assert.equal(initSettings.inputMode, 'text');
    assert.equal(initSettings.micPermissionGranted, false);
    assert.equal(initSettings.wakeWordEnabled, false);

    // 2. Transcribe MUST fail with 403 until mic permission is granted
    const blockedMicRes = await fetch(`${baseUrl}/api/voice/transcribe`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ clientTranscript: 'hello' }),
    });
    assert.equal(blockedMicRes.status, 403);
    const blockedErr = await blockedMicRes.json();
    assert.equal(blockedErr.error.code, 'mic_permission_required');

    // Wake word evaluate also blocked while off / mic off
    const blockedWakeRes = await fetch(`${baseUrl}/api/voice/wake-word/evaluate`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ transcript: 'hey assistant hello' }),
    });
    assert.equal(blockedWakeRes.status, 403);

    // 3. List voice providers & switch to mock AI + mock Voice engine + voice mode + grant mic permission
    const vpRes = await fetch(`${baseUrl}/api/voice/providers`, { headers });
    assert.equal(vpRes.status, 200);
    const vpBody = await vpRes.json();
    assert.ok(vpBody.providers.some((p) => p.id === 'local'));
    assert.ok(vpBody.providers.some((p) => p.id === 'gemini'));

    const enableRes = await fetch(`${baseUrl}/api/settings`, {
      method: 'PATCH',
      headers,
      body: JSON.stringify({
        aiProvider: 'mock',
        voiceProvider: 'mock',
        inputMode: 'voice',
        voiceOutputEnabled: true,
        micPermissionGranted: true,
        sttLanguage: 'en-US',
        speechRate: 1.15,
        noiseSuppressionEnabled: true,
      }),
    });
    assert.equal(enableRes.status, 200);
    const { settings: enabledSettings } = await enableRes.json();
    assert.equal(enabledSettings.inputMode, 'voice');
    assert.equal(enabledSettings.micPermissionGranted, true);

    // 4. Test failure cases: silent WAV, noisy WAV, unclear low confidence, recognition timeout
    const noiseRes = await fetch(`${baseUrl}/api/voice/transcribe`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        audioBase64: makeNoisyWavBase64(),
        mimeType: 'audio/wav',
      }),
    });
    assert.equal(noiseRes.status, 200);
    const noiseBody = await noiseRes.json();
    assert.equal(noiseBody.result.ok, false);
    assert.equal(noiseBody.result.errorCode, 'background_noise');

    const unclearRes = await fetch(`${baseUrl}/api/voice/transcribe`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        clientTranscript: 'apply',
        confidence: 0.25,
      }),
    });
    assert.equal(unclearRes.status, 200);
    const unclearBody = await unclearRes.json();
    assert.equal(unclearBody.result.ok, false);
    assert.equal(unclearBody.result.errorCode, 'unclear_speech');

    const timeoutRes = await fetch(`${baseUrl}/api/voice/transcribe`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ simulatedScenario: 'timeout' }),
    });
    assert.equal(timeoutRes.status, 504);
    const timeoutErr = await timeoutRes.json();
    assert.equal(timeoutErr.error.code, 'recognition_timeout');

    // 5. Successful Voice STT -> Chat instruction + TTS audio synthesis
    const sttRes = await fetch(`${baseUrl}/api/voice/transcribe`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        audioBase64: createSyntheticToneWav(450, 440, 0.25).toString('base64'),
        mimeType: 'audio/wav',
        clientTranscript: 'Remember my favorite color is cobalt blue.',
        confidence: 0.96,
      }),
    });
    assert.equal(sttRes.status, 200);
    const sttBody = await sttRes.json();
    assert.equal(sttBody.result.ok, true);
    assert.equal(sttBody.result.transcript, 'Remember my favorite color is cobalt blue.');

    const chatRes = await fetch(`${baseUrl}/api/chat/messages`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ content: sttBody.result.transcript }),
    });
    assert.equal(chatRes.status, 200);
    const chatBody = await chatRes.json();
    assert.ok(chatBody.assistantMessage.content.length > 0);

    const ttsRes = await fetch(`${baseUrl}/api/voice/speak`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ text: chatBody.assistantMessage.content }),
    });
    assert.equal(ttsRes.status, 200);
    const ttsBody = await ttsRes.json();
    assert.equal(ttsBody.result.ok, true);
    assert.ok(ttsBody.result.audioBase64);
    const decodedWav = Buffer.from(ttsBody.result.audioBase64, 'base64');
    assert.equal(decodedWav.toString('ascii', 0, 4), 'RIFF');

    // Also test local TTS descriptor mode
    const localTtsRes = await fetch(`${baseUrl}/api/voice/speak`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ text: '**Hello!** Ready to help.', providerId: 'local' }),
    });
    assert.equal(localTtsRes.status, 200);
    const localTts = await localTtsRes.json();
    assert.equal(localTts.result.useLocalTts, true);
    assert.equal(localTts.result.speechText, 'Hello! Ready to help.');

    // 6. Voice-driven guided bus pass task + spoken follow-up answer -> stops cleanly at review
    const voiceCmdRes = await fetch(`${baseUrl}/api/voice/transcribe`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        clientTranscript: 'I want to apply for a student bus pass',
        confidence: 0.95,
      }),
    });
    const voiceCmd = await voiceCmdRes.json();
    assert.equal(voiceCmd.result.ok, true);

    const runRes = await fetch(`${baseUrl}/api/tasks/run`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        instruction: voiceCmd.result.transcript,
        stepDelayMs: 5,
      }),
    });
    assert.equal(runRes.status, 200);

    const perm1 = await waitForTask(baseUrl, headers, (t) => t.phase === 'AWAITING_PERMISSION');
    await fetch(`${baseUrl}/api/tasks/${perm1.id}/approve`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ stepId: perm1.pendingPermission.stepId, approved: true }),
    });

    const handledKeys = new Set();
    let voiceAnsweredCount = 0;

    for (let guard = 0; guard < 25; guard += 1) {
      const next = await waitForTask(
        baseUrl,
        headers,
        (t) =>
          (t.phase === 'WAITING_FOR_USER' &&
            t.pendingQuestion &&
            !handledKeys.has(`q:${t.pendingQuestion.stepId}`)) ||
          (t.phase === 'AWAITING_PERMISSION' &&
            t.pendingPermission &&
            !handledKeys.has(`p:${t.pendingPermission.stepId}`)) ||
          t.phase === 'AWAITING_SUBMISSION_APPROVAL' ||
          t.phase === 'FAILED'
      );

      assert.notEqual(next.phase, 'FAILED', `Task failed unexpectedly: ${next.statusMessage}`);

      if (next.phase === 'AWAITING_SUBMISSION_APPROVAL') {
        assert.ok(next.applicationReview);
        assert.ok(voiceAnsweredCount >= 1, 'Expected at least 1 voice-answered form question');
        await fetch(`${baseUrl}/api/tasks/${next.id}/submit`, {
          method: 'POST',
          headers,
          body: JSON.stringify({ approved: false }),
        });
        break;
      }

      if (next.phase === 'AWAITING_PERMISSION' && next.pendingPermission) {
        handledKeys.add(`p:${next.pendingPermission.stepId}`);
        await fetch(`${baseUrl}/api/tasks/${next.id}/approve`, {
          method: 'POST',
          headers,
          body: JSON.stringify({ stepId: next.pendingPermission.stepId, approved: true }),
        });
      } else if (next.phase === 'WAITING_FOR_USER' && next.pendingQuestion) {
        handledKeys.add(`q:${next.pendingQuestion.stepId}`);
        const fieldName = String(next.pendingQuestion.fieldName || '');
        const opts = Array.isArray(next.pendingQuestion.options)
          ? next.pendingQuestion.options.filter((o) => o && !/select|choose/i.test(o))
          : [];
        let spokenAnswer = 'Rohan Desai';
        if (fieldName.startsWith('confirm_')) {
          spokenAnswer = 'Yes';
        } else if (fieldName === 'collegeName') {
          spokenAnswer = 'ABC College';
        } else if (fieldName === 'courseName') {
          spokenAnswer = 'B.Sc Computer Science';
        } else if (fieldName === 'fullName') {
          spokenAnswer = 'Rohan Desai';
        } else if (fieldName === 'dob') {
          spokenAnswer = '2004-06-15';
        } else if (fieldName === 'email') {
          spokenAnswer = 'rohan@college.edu';
        } else if (fieldName === 'busRoute') {
          spokenAnswer = opts[0] || 'Route 204 - Central Station';
        } else if (fieldName === 'passDuration') {
          spokenAnswer = opts[0] || '3 Months';
        } else if (fieldName === 'boardingZone') {
          spokenAnswer = opts[0] || 'Zone B - East Hostel';
        } else if (fieldName === 'phone') {
          spokenAnswer = '9876543210';
        } else if (fieldName === 'address') {
          spokenAnswer = 'Hostel 4, East Campus Road';
        } else if (opts.length > 0) {
          spokenAnswer = opts[0];
        }

        const ansVoiceRes = await fetch(`${baseUrl}/api/voice/transcribe`, {
          method: 'POST',
          headers,
          body: JSON.stringify({
            clientTranscript: spokenAnswer,
            confidence: 0.96,
          }),
        });
        assert.equal(ansVoiceRes.status, 200);
        const ansVoice = await ansVoiceRes.json();
        assert.equal(ansVoice.result.ok, true);
        voiceAnsweredCount += 1;

        const resp = await fetch(`${baseUrl}/api/tasks/${next.id}/respond`, {
          method: 'POST',
          headers,
          body: JSON.stringify({
            stepId: next.pendingQuestion.stepId,
            answer: ansVoice.result.transcript,
          }),
        });
        assert.equal(resp.status, 200);
      }
    }

    // 7. Configurable wake-word activation tests (opt-in + custom phrase + safety interlock)
    const wakeCfgRes = await fetch(`${baseUrl}/api/settings`, {
      method: 'PATCH',
      headers,
      body: JSON.stringify({
        wakeWordEnabled: true,
        wakeWordPhrase: 'Computer',
      }),
    });
    assert.equal(wakeCfgRes.status, 200);
    const { settings: wakeSettings } = await wakeCfgRes.json();
    assert.equal(wakeSettings.wakeWordEnabled, true);
    assert.equal(wakeSettings.wakeWordPhrase, 'computer');

    const wakeEvalRes = await fetch(`${baseUrl}/api/voice/wake-word/evaluate`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ transcript: 'Computer open city library membership' }),
    });
    assert.equal(wakeEvalRes.status, 200);
    const wakeEval = await wakeEvalRes.json();
    assert.equal(wakeEval.result.detected, true);
    assert.equal(wakeEval.result.commandText, 'open city library membership');

    // Background paused must suspend wake word & voice transcription
    await fetch(`${baseUrl}/api/settings`, {
      method: 'PATCH',
      headers,
      body: JSON.stringify({ backgroundPaused: true }),
    });
    const pausedWakeRes = await fetch(`${baseUrl}/api/voice/wake-word/evaluate`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ transcript: 'Computer hello' }),
    });
    assert.equal(pausedWakeRes.status, 409);

    // Revoking mic permission must automatically disable wakeWordEnabled
    await fetch(`${baseUrl}/api/settings`, {
      method: 'PATCH',
      headers,
      body: JSON.stringify({ backgroundPaused: false, micPermissionGranted: false }),
    });
    const revokedSettingsRes = await fetch(`${baseUrl}/api/settings`, { headers });
    const { settings: revokedSettings } = await revokedSettingsRes.json();
    assert.equal(revokedSettings.micPermissionGranted, false);
    assert.equal(revokedSettings.wakeWordEnabled, false);

    // Switching back to text mode works seamlessly
    const textSwitchRes = await fetch(`${baseUrl}/api/settings`, {
      method: 'PATCH',
      headers,
      body: JSON.stringify({ inputMode: 'text', voiceOutputEnabled: false }),
    });
    assert.equal(textSwitchRes.status, 200);
    const { settings: finalSettings } = await textSwitchRes.json();
    assert.equal(finalSettings.inputMode, 'text');
    assert.equal(finalSettings.voiceOutputEnabled, false);

    console.log('PHASE7_E2E_AND_API_TESTS_PASSED');
  } finally {
    await browserManager.closeBrowser();
    await new Promise((resolve) => server.close(resolve));
    cleanDataDir();
  }
}

runPhase7UnitTests();
await runPhase7E2eAndApiTests();
