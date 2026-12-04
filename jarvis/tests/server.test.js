import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createBridge } from '../bridge/server.js';
import { tmpVault, testConfig, fakeLLM } from './helpers.js';

let bridge; let base;
const token = 'secret-token';
before(async () => {
  const vault = tmpVault();
  const cfg = testConfig(vault, { token });
  bridge = createBridge({ cfg, llm: fakeLLM() });
  const addr = await bridge.listen(0, '127.0.0.1');
  base = `http://127.0.0.1:${addr.port}`;
});
after(() => bridge.close());

const H = { 'content-type': 'application/json', 'x-jarvis-token': token };

test('serves the HUD without a token', async () => {
  const res = await fetch(`${base}/`);
  assert.equal(res.status, 200);
  assert.match(await res.text(), /<title>Jarvis HUD<\/title>/);
});

test('API needs the token when one is set', async () => {
  assert.equal((await fetch(`${base}/api/status`)).status, 401);
  assert.equal((await fetch(`${base}/api/status`, { headers: H })).status, 200);
});

test('foreign Host headers are refused (DNS rebinding)', async () => {
  const status = await new Promise((resolve) => {
    http.get(`${base}/api/status`, { headers: { host: 'evil.example', 'x-jarvis-token': token } }, (res) => { res.resume(); resolve(res.statusCode); });
  });
  assert.equal(status, 403);
});

test('only the HUD\'s own origin gets CORS; other sites are refused', async () => {
  const ok = await fetch(`${base}/api/status`, { headers: { ...H, origin: 'http://127.0.0.1:7777' } });
  assert.equal(ok.headers.get('access-control-allow-origin'), 'http://127.0.0.1:7777');
  for (const origin of ['https://evil.example', 'app://obsidian.md']) {
    assert.equal((await fetch(`${base}/api/status`, { headers: { ...H, origin } })).status, 403);
  }
});

test('POST /api/ask runs the full pipeline and SSE broadcasts it', async () => {
  const ctl = new AbortController();
  const sse = await fetch(`${base}/api/events?token=${token}`, { signal: ctl.signal });
  const reader = sse.body.getReader();
  let seen = '';
  const reading = (async () => { for (;;) { const { value, done } = await reader.read(); if (done) break; seen += new TextDecoder().decode(value); if (seen.includes('event: reply')) break; } })();
  const res = await fetch(`${base}/api/ask`, { method: 'POST', headers: H, body: JSON.stringify({ text: 'add task: write tests', source: 'notion' }) });
  const j = await res.json();
  assert.equal(j.tier, 1);
  await reading; ctl.abort();
  for (const ev of ['hello', 'heard', 'route', 'reply', 'changed']) assert.match(seen, new RegExp(`event: ${ev}`));
  const dash = await (await fetch(`${base}/api/dashboard`, { headers: H })).json();
  assert.ok(dash.tasks.some((t) => t.text === 'write tests'));
});

test('vault file endpoint: markdown only, inside the vault only', async () => {
  assert.equal((await fetch(`${base}/api/vault/file?path=Memory/Profile.md`, { headers: H })).status, 200);
  assert.equal((await fetch(`${base}/api/vault/file?path=../../etc/passwd`, { headers: H })).status, 400);
  assert.equal((await fetch(`${base}/api/vault/file?path=${encodeURIComponent('../outside.md')}`, { headers: H })).status, 404);
});

test('bad input gets clear errors', async () => {
  assert.equal((await fetch(`${base}/api/ask`, { method: 'POST', headers: H, body: 'not json' })).status, 400);
  assert.equal((await fetch(`${base}/api/ask`, { method: 'POST', headers: H, body: '{}' })).status, 400);
  assert.equal((await fetch(`${base}/api/engine`, { method: 'POST', headers: H, body: '{"engine":"gpt"}' })).status, 400);
  assert.equal((await fetch(`${base}/api/skills/run`, { method: 'POST', headers: H, body: '{"skill":"nope"}' })).status, 404);
});
