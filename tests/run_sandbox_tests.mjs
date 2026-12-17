import assert from 'node:assert/strict';
import http from 'node:http';
import { WebSocket } from 'ws';

// Set production mode so createServer does not spawn Vite watcher during test
process.env.NODE_ENV = 'production';
const { createServer } = await import('../server.ts');

const { server } = await createServer();
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const addr = server.address();
const port = typeof addr === 'object' && addr ? addr.port : 0;
const baseUrl = `http://127.0.0.1:${port}`;

try {
  // 1. Obtain session token
  const sessionRes = await fetch(`${baseUrl}/api/session`);
  assert.equal(sessionRes.status, 200);
  const session = await sessionRes.json();
  assert.ok(session.token && session.token.length >= 32);

  // 2. Security: /health rejects missing token (401)
  const unauthRes = await fetch(`${baseUrl}/health`);
  assert.equal(unauthRes.status, 401);

  // 3. Security: /health rejects wrong token (401)
  const badTokenRes = await fetch(`${baseUrl}/health`, {
    headers: { Authorization: 'Bearer wrong-token' },
  });
  assert.equal(badTokenRes.status, 401);

  // 4. Security: /health rejects unknown Origin (403)
  const badOriginRes = await fetch(`${baseUrl}/health`, {
    headers: {
      Authorization: `Bearer ${session.token}`,
      Origin: 'https://malicious.example.com',
    },
  });
  assert.equal(badOriginRes.status, 403);

  // 5. Authorized /health check passes
  const okHealth = await fetch(`${baseUrl}/health`, {
    headers: { Authorization: `Bearer ${session.token}` },
  });
  assert.equal(okHealth.status, 200);
  const healthJson = await okHealth.json();
  assert.equal(healthJson.status, 'ok');

  // 6. Chat history POST + GET + DELETE persistence (using offline mock provider)
  const authHeaders = {
    Authorization: `Bearer ${session.token}`,
    'Content-Type': 'application/json',
  };
  await fetch(`${baseUrl}/api/settings`, {
    method: 'PATCH',
    headers: authHeaders,
    body: JSON.stringify({ aiProvider: 'mock', cloudAiConsentAccepted: true }),
  });

  const clearBefore = await fetch(`${baseUrl}/api/chat/messages`, {
    method: 'DELETE',
    headers: authHeaders,
  });
  assert.equal(clearBefore.status, 200);

  const postChat = await fetch(`${baseUrl}/api/chat/messages`, {
    method: 'POST',
    headers: authHeaders,
    body: JSON.stringify({ content: 'Phase 1 test message' }),
  });
  assert.equal(postChat.status, 200);
  const postJson = await postChat.json();
  assert.equal(postJson.userMessage.content, 'Phase 1 test message');
  assert.equal(postJson.assistantMessage.role, 'assistant');

  const getChat = await fetch(`${baseUrl}/api/chat/messages`, { headers: authHeaders });
  assert.equal(getChat.status, 200);
  const chatJson = await getChat.json();
  assert.equal(chatJson.messages.length, 2);

  // Clean up test messages
  await fetch(`${baseUrl}/api/chat/messages`, { method: 'DELETE', headers: authHeaders });
  await fetch(`${baseUrl}/api/usage/reset`, { method: 'POST', headers: authHeaders });

  // 7. Settings PATCH + GET
  const patchSettings = await fetch(`${baseUrl}/api/settings`, {
    method: 'PATCH',
    headers: authHeaders,
    body: JSON.stringify({ shortcut: 'Ctrl+Alt+A', backgroundPaused: true }),
  });
  assert.equal(patchSettings.status, 200);
  const settingsJson = await patchSettings.json();
  assert.equal(settingsJson.settings.shortcut, 'Ctrl+Alt+A');
  assert.equal(settingsJson.settings.backgroundPaused, true);

  // Restore defaults
  await fetch(`${baseUrl}/api/settings`, {
    method: 'PATCH',
    headers: authHeaders,
    body: JSON.stringify({
      shortcut: 'CommandOrControl+Shift+Space',
      backgroundPaused: false,
      autostart: false,
      alwaysOnTop: true,
      theme: 'light',
      aiProvider: 'gemini',
      aiModel: 'gemini-4-hydrogen',
      cloudAiConsentAccepted: false,
    }),
  });

  // 8. WebSocket rejects missing token
  await new Promise((resolve) => {
    const badWs = new WebSocket(`ws://127.0.0.1:${port}/ws`);
    badWs.on('unexpected-response', (_req, res) => {
      assert.equal(res.statusCode, 401);
      resolve();
    });
    badWs.on('error', () => resolve());
  });

  // 9. WebSocket accepts valid token and responds to ping
  await new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws?token=${session.token}`);
    let gotState = false;
    ws.on('message', (data) => {
      const msg = JSON.parse(data.toString());
      if (msg.type === 'task.state') {
        gotState = true;
        ws.send(JSON.stringify({ type: 'ping', payload: 'test-ping' }));
      } else if (msg.type === 'pong') {
        assert.ok(gotState);
        assert.equal(msg.payload.echo, 'test-ping');
        ws.close();
        resolve();
      }
    });
    ws.on('error', reject);
  });

  console.log('ALL_PREVIEW_SERVER_TESTS_PASSED (9/9)');
} finally {
  server.close();
}
