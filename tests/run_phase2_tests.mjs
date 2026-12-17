import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { GeminiProvider } from '../server/llm/geminiProvider.ts';
import { LLMProviderRegistry } from '../server/llm/registry.ts';
import { PHASE2_SYSTEM_PROMPT } from '../server/llm/prompts.ts';
import { LLMProviderError } from '../server/llm/types.ts';

process.env.NODE_ENV = 'production';
const { createServer } = await import('../server.ts');

// Helper to parse SSE stream responses
async function readSseEvents(response) {
  const text = await response.text();
  const blocks = text.split('\n\n').filter((b) => b.trim());
  return blocks.map((block) => {
    let event = 'message';
    let dataRaw = '';
    for (const line of block.split('\n')) {
      if (line.startsWith('event:')) event = line.slice(6).trim();
      if (line.startsWith('data:')) dataRaw += line.slice(5).trim();
    }
    return { event, data: dataRaw ? JSON.parse(dataRaw) : null };
  });
}

// 1. Unit tests for GeminiProvider error classification (invalid key, quota, network, provider 5xx)
async function testGeminiErrorClassification() {
  const cases = [
    {
      name: 'Invalid API key (400 API_KEY_INVALID)',
      err: Object.assign(new Error('API_KEY_INVALID: API key not valid.'), { status: 400 }),
      expectedCode: 'invalid_api_key',
      expectedStatus: 401,
    },
    {
      name: 'Quota exceeded (429 RESOURCE_EXHAUSTED)',
      err: Object.assign(new Error('RESOURCE_EXHAUSTED: quota exceeded'), { status: 429 }),
      expectedCode: 'quota_exceeded',
      expectedStatus: 429,
    },
    {
      name: 'Network failure (fetch failed)',
      err: new Error('TypeError: fetch failed ECONNREFUSED'),
      expectedCode: 'network_error',
      expectedStatus: 503,
    },
    {
      name: 'Upstream provider failure (502)',
      err: Object.assign(new Error('Upstream internal failure'), { status: 502 }),
      expectedCode: 'provider_error',
      expectedStatus: 502,
    },
  ];

  for (const tc of cases) {
    const provider = new GeminiProvider({
      apiKey: 'fake-key-for-error-test',
      clientFactory: () => ({
        interactions: {
          create: async () => {
            throw tc.err;
          },
        },
      }),
    });

    let caught = null;
    try {
      for await (const _ of provider.streamChat({
        model: 'gemini-4-hydrogen',
        userMessage: 'Hello',
        history: [],
        systemInstruction: PHASE2_SYSTEM_PROMPT,
      })) {
        // should throw
      }
    } catch (e) {
      caught = e;
    }

    assert.ok(caught instanceof LLMProviderError, `${tc.name}: expected LLMProviderError`);
    assert.equal(caught.code, tc.expectedCode, `${tc.name}: code mismatch`);
    assert.equal(caught.statusCode, tc.expectedStatus, `${tc.name}: status mismatch`);
  }

  // Missing key check
  const missingProvider = new GeminiProvider({ apiKey: '' });
  let missingCaught = null;
  try {
    for await (const _ of missingProvider.streamChat({
      model: 'gemini-4-hydrogen',
      userMessage: 'Hello',
      history: [],
      systemInstruction: PHASE2_SYSTEM_PROMPT,
    })) {
      // should throw
    }
  } catch (e) {
    missingCaught = e;
  }
  assert.equal(missingCaught?.code, 'missing_api_key');

  console.log('GEMINI_ERROR_CLASSIFICATION_TESTS_PASSED (5/5)');
}

// 2. End-to-end server streaming, context retention, follow-up, consent & provider-switch tests
async function testServerPhase2Flows() {
  const { server } = await createServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  const port = typeof addr === 'object' && addr ? addr.port : 0;
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    const session = await (await fetch(`${baseUrl}/api/session`)).json();
    const headers = {
      Authorization: `Bearer ${session.token}`,
      'Content-Type': 'application/json',
    };

    // Clear prior messages & reset usage
    await fetch(`${baseUrl}/api/chat/messages`, { method: 'DELETE', headers });
    await fetch(`${baseUrl}/api/usage/reset`, { method: 'POST', headers });

    // Check providers endpoint never leaks keys
    const provRes = await fetch(`${baseUrl}/api/providers`, { headers });
    assert.equal(provRes.status, 200);
    const provText = await provRes.text();
    assert.ok(!provText.includes('AIza'), 'Providers response must never contain API keys');
    const provJson = JSON.parse(provText);
    assert.ok(provJson.providers.some((p) => p.id === 'gemini'));
    assert.ok(provJson.providers.some((p) => p.id === 'openai'));
    assert.ok(provJson.providers.some((p) => p.id === 'anthropic'));
    assert.ok(provJson.providers.some((p) => p.id === 'mock'));

    // Cloud AI consent gate enforced when cloud provider selected & consent=false
    await fetch(`${baseUrl}/api/settings`, {
      method: 'PATCH',
      headers,
      body: JSON.stringify({ aiProvider: 'gemini', cloudAiConsentAccepted: false }),
    });
    const consentBlocked = await fetch(`${baseUrl}/api/chat/stream`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ content: 'Hello' }),
    });
    assert.equal(consentBlocked.status, 403);

    // Switch to deterministic MockProvider for offline multi-turn + error tests
    await fetch(`${baseUrl}/api/settings`, {
      method: 'PATCH',
      headers,
      body: JSON.stringify({ aiProvider: 'mock', cloudAiConsentAccepted: true }),
    });

    // Normal streaming conversation + context retention Turn 1
    const turn1Res = await fetch(`${baseUrl}/api/chat/stream`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ content: 'Hi, my name is Maya.' }),
    });
    assert.equal(turn1Res.status, 200);
    const turn1Events = await readSseEvents(turn1Res);
    const turn1Deltas = turn1Events.filter((e) => e.event === 'delta').map((e) => e.data.text).join('');
    const turn1Done = turn1Events.find((e) => e.event === 'done');
    assert.ok(turn1Deltas.includes('Maya'), 'Expected streaming response to greet Maya');
    assert.ok(turn1Done?.data?.assistantMessage?.content.includes('Maya'));

    // Context retention Turn 2
    const turn2Res = await fetch(`${baseUrl}/api/chat/stream`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ content: 'What is my name?' }),
    });
    const turn2Events = await readSseEvents(turn2Res);
    const turn2Done = turn2Events.find((e) => e.event === 'done');
    assert.ok(
      turn2Done?.data?.assistantMessage?.content.includes('Maya'),
      'Expected assistant to retain Maya across turns'
    );

    // Follow-up question & simple explanation
    const busRes = await fetch(`${baseUrl}/api/chat/stream`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ content: 'I want to apply for a student bus pass' }),
    });
    const busDone = (await readSseEvents(busRes)).find((e) => e.event === 'done');
    assert.ok(busDone?.data?.assistantMessage?.content.includes('college'));

    // Error propagation via SSE (invalid key, quota, network, provider failure)
    for (const [marker, code] of [
      ['__test_invalid_key__', 'invalid_api_key'],
      ['__test_quota__', 'quota_exceeded'],
      ['__test_network__', 'network_error'],
      ['__test_provider_error__', 'provider_error'],
    ]) {
      const errRes = await fetch(`${baseUrl}/api/chat/stream`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ content: marker }),
      });
      const errEv = (await readSseEvents(errRes)).find((e) => e.event === 'error');
      assert.equal(errEv?.data?.code, code, `Expected SSE error code ${code}`);
    }

    // Optional live Gemini smoke test if GEMINI_API_KEY is available in environment
    const liveKey = (process.env.GEMINI_API_KEY || '').trim();
    if (liveKey && liveKey !== 'MY_GEMINI_API_KEY') {
      await fetch(`${baseUrl}/api/chat/messages`, { method: 'DELETE', headers });
      await fetch(`${baseUrl}/api/settings`, {
        method: 'PATCH',
        headers,
        body: JSON.stringify({
          aiProvider: 'gemini',
          aiModel: 'gemini-4-hydrogen',
          cloudAiConsentAccepted: true,
        }),
      });
      const live1 = await fetch(`${baseUrl}/api/chat/stream`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ content: 'My name is Pavan. Reply in one short sentence.' }),
      });
      const live1Done = (await readSseEvents(live1)).find((e) => e.event === 'done');
      assert.ok(live1Done?.data?.assistantMessage?.content, 'Live Gemini Turn 1 succeeded');

      const live2 = await fetch(`${baseUrl}/api/chat/stream`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ content: 'What is my name? Reply in five words or fewer.' }),
      });
      const live2Done = (await readSseEvents(live2)).find((e) => e.event === 'done');
      assert.ok(
        live2Done?.data?.assistantMessage?.content.toLowerCase().includes('pavan'),
        'Live Gemini Turn 2 retained user name'
      );
      console.log('LIVE_GEMINI_SMOKE_TEST_PASSED');
    } else {
      console.log('LIVE_GEMINI_SMOKE_SKIPPED (GEMINI_API_KEY not injected in test shell)');
    }

    // Clean up test state
    await fetch(`${baseUrl}/api/chat/messages`, { method: 'DELETE', headers });
    await fetch(`${baseUrl}/api/usage/reset`, { method: 'POST', headers });
    await fetch(`${baseUrl}/api/settings`, {
      method: 'PATCH',
      headers,
      body: JSON.stringify({
        aiProvider: 'gemini',
        aiModel: 'gemini-4-hydrogen',
        cloudAiConsentAccepted: false,
      }),
    });

    // Verify no @google/genai import or GEMINI_API_KEY reference exists in frontend source
    const frontendDir = path.resolve(process.cwd(), 'apps/desktop/src');
    const walk = (dir) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) walk(full);
        else {
          const text = fs.readFileSync(full, 'utf-8');
          assert.ok(!text.includes('@google/genai'), `Client file must not import @google/genai: ${full}`);
          assert.ok(!text.includes('GEMINI_API_KEY'), `Client file must not reference GEMINI_API_KEY: ${full}`);
        }
      }
    };
    walk(frontendDir);

    console.log('ALL_PHASE2_SERVER_TESTS_PASSED');
  } finally {
    server.close();
  }
}

await testGeminiErrorClassification();
await testServerPhase2Flows();
